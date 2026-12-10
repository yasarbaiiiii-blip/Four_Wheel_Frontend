/**
 * Fail-closed rover teleoperation hook for backend `/api/remote` + `remote_drive`.
 *
 * Contract:
 * - Activation / deactivation uses REST `POST /api/remote` with `{ enabled }`.
 * - While `remote_state === "ON"` and the operator holds the stick, emits
 *   `socket.emit("remote_drive", { forward, turn })` every 80 ms (12.5 Hz) even
 *   if values have not changed (`forward`: -1..+1 up=+, `turn`: -1..+1 right=+).
 * - On release, screen leave, AppState backgrounding, socket disconnect,
 *   E-STOP, or `remote_state !== "ON"`, stops the repeat timer immediately and
 *   sends `{ forward: 0, turn: 0 }` once.
 * - Supports `offlinePreview` when `JOYSTICK_OFFLINE_UI_PREVIEW_BYPASS` is on.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

import { PX4_SOCKET_EVENTS } from "../config/px4Endpoints";
import { ApiError } from "../services/apiError";
import {
  setRemoteEnabled,
  type MissionRuntimeState,
  type RemoteState,
} from "../services/missionApi";
import { canEnableRemoteInMissionState } from "../utils/rppControlModeLabel";

export const REMOTE_DRIVE_INTERVAL_MS = 80; // 12.5 Hz (within required 50-100 ms)
const STICK_DEADBAND = 0.04;

export interface RemoteDriveVector {
  forward: number;
  turn: number;
}

export interface RemoteSocketLike {
  connected?: boolean;
  emit: (event: string, payload: unknown) => unknown;
  on?: (event: string, handler: (...args: unknown[]) => void) => unknown;
  off?: (event: string, handler: (...args: unknown[]) => void) => unknown;
}

export interface UseRemoteDriveOptions {
  socket: RemoteSocketLike | null | undefined;
  socketConnected: boolean;
  remoteState: string | null | undefined;
  remoteAvailable: boolean;
  missionState: string | null | undefined;
  askingFailDecision?: boolean;
  stopLatched: boolean;
  offlinePreview?: boolean;
  onMissionUpdate?: (mission: MissionRuntimeState) => void;
  onError?: (title: string, message: string) => void;
}

export interface UseRemoteDriveResult {
  effectiveRemoteState: RemoteState;
  isRemoteVisible: boolean;
  isRemoteOn: boolean;
  isTransitioning: boolean;
  isRequestPending: boolean;
  canEnableRemote: boolean;
  blockedReason: string | null;
  activeCommand: RemoteDriveVector;
  enableRemote: () => Promise<boolean>;
  disableRemote: () => Promise<boolean>;
  toggleRemote: (enabled: boolean) => Promise<boolean>;
  updateStickCommand: (forward: number, turn: number) => void;
  releaseStick: () => void;
}

function clampUnit(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value > 1) return 1;
  if (value < -1) return -1;
  return value;
}

export function normalizeRemoteVector(
  forwardRaw: number,
  turnRaw: number,
): RemoteDriveVector {
  const forward = clampUnit(forwardRaw);
  const turn = clampUnit(turnRaw);
  const magnitude = Math.hypot(forward, turn);
  if (magnitude < STICK_DEADBAND) {
    return { forward: 0, turn: 0 };
  }
  return {
    forward: Number(forward.toFixed(4)),
    turn: Number(turn.toFixed(4)),
  };
}

function normalizeRemoteState(raw: string | null | undefined): RemoteState {
  const upper = typeof raw === "string" ? raw.trim().toUpperCase() : "OFF";
  if (upper === "ARMING" || upper === "ON" || upper === "DISARMING") {
    return upper;
  }
  return "OFF";
}

function isMissionRuntimeStatePayload(
  value: unknown,
): value is MissionRuntimeState {
  return (
    typeof value === "object" &&
    value !== null &&
    "state" in value &&
    typeof (value as { state?: unknown }).state === "string"
  );
}

export function useRemoteDrive({
  socket,
  socketConnected,
  remoteState,
  remoteAvailable,
  missionState,
  askingFailDecision = false,
  stopLatched,
  offlinePreview = false,
  onMissionUpdate,
  onError,
}: UseRemoteDriveOptions): UseRemoteDriveResult {
  const [offlineEnabled, setOfflineEnabled] = useState(false);
  const [isRequestPending, setIsRequestPending] = useState(false);
  const [activeCommand, setActiveCommand] = useState<RemoteDriveVector>({
    forward: 0,
    turn: 0,
  });

  const latestCommandRef = useRef<RemoteDriveVector>({ forward: 0, turn: 0 });
  const isTouchingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  const pendingToggleRef = useRef(false);

  const socketRef = useRef(socket);
  socketRef.current = socket;

  const liveRemoteState = normalizeRemoteState(remoteState);
  const effectiveRemoteState: RemoteState = offlinePreview
    ? offlineEnabled
      ? "ON"
      : "OFF"
    : liveRemoteState;

  const isRemoteOn = effectiveRemoteState === "ON";
  const isTransitioning =
    effectiveRemoteState === "ARMING" || effectiveRemoteState === "DISARMING";
  const isRemoteVisible = offlinePreview || remoteAvailable;
  const isStateAllowed = canEnableRemoteInMissionState(
    missionState,
    askingFailDecision,
  );

  const canEnableRemote =
    offlinePreview ||
    (remoteAvailable && isStateAllowed && !stopLatched && socketConnected);

  const blockedReason = useMemo(() => {
    if (offlinePreview) return null;
    if (!remoteAvailable) return "Remote drive is unavailable on this rover";
    if (stopLatched) return "Release E-STOP to use the remote";
    if (askingFailDecision) return "Choose PAUSE RC first to use the remote";
    if (!isStateAllowed) return "Stop the mission to use the remote";
    if (!socketConnected) return "Connect to rover telemetry to use the remote";
    return null;
  }, [
    askingFailDecision,
    isStateAllowed,
    offlinePreview,
    remoteAvailable,
    socketConnected,
    stopLatched,
  ]);

  const stopStreamTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const emitDrivePacket = useCallback(
    (vector: RemoteDriveVector) => {
      if (offlinePreview) return;
      const currentSocket = socketRef.current;
      if (!currentSocket || !socketConnected) return;
      try {
        currentSocket.emit(PX4_SOCKET_EVENTS.REMOTE_DRIVE, {
          forward: vector.forward,
          turn: vector.turn,
        });
      } catch {
        // Ignore transport errors during teardown; stop timer still clears cleanly.
      }
    },
    [offlinePreview, socketConnected],
  );

  const releaseStick = useCallback(() => {
    const wasTouching = isTouchingRef.current || timerRef.current !== null;
    isTouchingRef.current = false;
    stopStreamTimer();
    latestCommandRef.current = { forward: 0, turn: 0 };
    if (mountedRef.current) {
      setActiveCommand((prev) =>
        prev.forward === 0 && prev.turn === 0 ? prev : { forward: 0, turn: 0 },
      );
    }
    if (wasTouching && !offlinePreview) {
      emitDrivePacket({ forward: 0, turn: 0 });
    }
  }, [emitDrivePacket, offlinePreview, stopStreamTimer]);

  const updateStickCommand = useCallback(
    (forwardRaw: number, turnRaw: number) => {
      if (!isRemoteOn || (!offlinePreview && (!socketConnected || stopLatched))) {
        releaseStick();
        return;
      }

      const normalized = normalizeRemoteVector(forwardRaw, turnRaw);
      latestCommandRef.current = normalized;
      setActiveCommand(normalized);

      if (offlinePreview) {
        isTouchingRef.current = true;
        return;
      }

      if (!isTouchingRef.current) {
        isTouchingRef.current = true;
        emitDrivePacket(normalized);
      }

      if (timerRef.current === null) {
        timerRef.current = setInterval(() => {
          emitDrivePacket(latestCommandRef.current);
        }, REMOTE_DRIVE_INTERVAL_MS);
      }
    },
    [
      emitDrivePacket,
      isRemoteOn,
      offlinePreview,
      releaseStick,
      socketConnected,
      stopLatched,
    ],
  );

  // Close offline preview automatically if E-STOP is latched
  useEffect(() => {
    if (stopLatched && offlineEnabled) {
      setOfflineEnabled(false);
    }
  }, [offlineEnabled, stopLatched]);

  // Fail closed whenever remote leaves ON, socket disconnects, or E-STOP triggers
  useEffect(() => {
    if (!isRemoteOn || (!offlinePreview && (!socketConnected || stopLatched))) {
      releaseStick();
    }
  }, [isRemoteOn, offlinePreview, releaseStick, socketConnected, stopLatched]);

  // Listen for socket disconnect directly to guarantee zero dangling timer
  useEffect(() => {
    if (offlinePreview || !socket?.on || !socket?.off) return;
    const handleDisconnect = () => {
      isTouchingRef.current = false;
      stopStreamTimer();
      latestCommandRef.current = { forward: 0, turn: 0 };
      if (mountedRef.current) {
        setActiveCommand({ forward: 0, turn: 0 });
      }
    };
    socket.on("disconnect", handleDisconnect);
    return () => {
      socket.off?.("disconnect", handleDisconnect);
    };
  }, [offlinePreview, socket, stopStreamTimer]);

  // App backgrounding / screen lock -> immediately send zero once & stop stream
  useEffect(() => {
    const subscription = AppState.addEventListener(
      "change",
      (nextState: AppStateStatus) => {
        if (nextState !== "active") {
          releaseStick();
        }
      },
    );
    return () => {
      subscription.remove();
    };
  }, [releaseStick]);

  // Component unmount cleanup
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const wasActive = isTouchingRef.current || timerRef.current !== null;
      isTouchingRef.current = false;
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (wasActive && !offlinePreview) {
        try {
          socketRef.current?.emit(PX4_SOCKET_EVENTS.REMOTE_DRIVE, {
            forward: 0,
            turn: 0,
          });
        } catch {
          // Ignore unmount transport failure
        }
      }
    };
  }, [offlinePreview]);

  const toggleRemote = useCallback(
    async (enabled: boolean): Promise<boolean> => {
      if (offlinePreview) {
        if (!enabled) {
          releaseStick();
        }
        setOfflineEnabled(enabled);
        return true;
      }

      if (pendingToggleRef.current) return false;

      if (enabled && blockedReason) {
        onError?.("Remote Unavailable", blockedReason);
        return false;
      }

      if (!enabled) {
        releaseStick();
      }

      pendingToggleRef.current = true;
      if (mountedRef.current) {
        setIsRequestPending(true);
      }

      try {
        const response = await setRemoteEnabled(enabled);
        if (response?.mission) {
          onMissionUpdate?.(response.mission);
        }
        if (!response.success) {
          onError?.(
            enabled ? "Remote Not Enabled" : "Remote Disable Failed",
            response.message || "The rover rejected the remote mode change.",
          );
          return false;
        }
        return true;
      } catch (error) {
        if (error instanceof ApiError && isMissionRuntimeStatePayload(error.mission)) {
          onMissionUpdate?.(error.mission);
        }
        const message =
          error instanceof Error
            ? error.message
            : "Could not change rover remote mode.";
        onError?.(enabled ? "Remote Blocked" : "Remote Error", message);
        return false;
      } finally {
        pendingToggleRef.current = false;
        if (mountedRef.current) {
          setIsRequestPending(false);
        }
      }
    },
    [blockedReason, offlinePreview, onError, onMissionUpdate, releaseStick],
  );

  const enableRemote = useCallback(() => toggleRemote(true), [toggleRemote]);
  const disableRemote = useCallback(() => toggleRemote(false), [toggleRemote]);

  return {
    effectiveRemoteState,
    isRemoteVisible,
    isRemoteOn,
    isTransitioning,
    isRequestPending,
    canEnableRemote,
    blockedReason,
    activeCommand,
    enableRemote,
    disableRemote,
    toggleRemote,
    updateStickCommand,
    releaseStick,
  };
}
