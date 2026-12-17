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
import {
  REMOTE_FOLLOW_INTERVAL_MS,
  REMOTE_FOLLOW_MIN_DRAW_DISTANCE_M,
  appendPolylineSample,
  isValidGeoCoord,
  nextLineFollowTarget,
  polylineLengthMeters,
  type GeoCoord,
} from "../utils/remoteFollow";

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
  roverPosition?: GeoCoord | null;
  getRoverPosition?: () => GeoCoord | null;
  minFollowDrawDistanceM?: number;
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
  isFollowingIcon: boolean;
  followTarget: GeoCoord | null;
  followPath: GeoCoord[];
  followDrawnMeters: number;
  followMinDrawMeters: number;
  isFollowThresholdMet: boolean;
  enableRemote: () => Promise<boolean>;
  disableRemote: () => Promise<boolean>;
  toggleRemote: (enabled: boolean) => Promise<boolean>;
  updateStickCommand: (forward: number, turn: number) => void;
  releaseStick: () => void;
  startIconFollow: (coord: GeoCoord) => void;
  updateIconFollow: (coord: GeoCoord) => void;
  endIconFollow: () => void;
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
  roverPosition = null,
  getRoverPosition,
  minFollowDrawDistanceM = REMOTE_FOLLOW_MIN_DRAW_DISTANCE_M,
  onMissionUpdate,
  onError,
}: UseRemoteDriveOptions): UseRemoteDriveResult {
  const followMinDrawMeters =
    typeof minFollowDrawDistanceM === "number" &&
    Number.isFinite(minFollowDrawDistanceM) &&
    minFollowDrawDistanceM > 0
      ? minFollowDrawDistanceM
      : REMOTE_FOLLOW_MIN_DRAW_DISTANCE_M;

  const [offlineEnabled, setOfflineEnabled] = useState(false);
  const [isRequestPending, setIsRequestPending] = useState(false);
  const [activeCommand, setActiveCommand] = useState<RemoteDriveVector>({
    forward: 0,
    turn: 0,
  });
  const [isFollowingIcon, setIsFollowingIcon] = useState(false);
  const [followTarget, setFollowTarget] = useState<GeoCoord | null>(null);
  const [followPath, setFollowPath] = useState<GeoCoord[]>([]);
  const [followDrawnMeters, setFollowDrawnMeters] = useState(0);
  const [isFollowThresholdMet, setIsFollowThresholdMet] = useState(false);

  const latestCommandRef = useRef<RemoteDriveVector>({ forward: 0, turn: 0 });
  const isTouchingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const followTargetRef = useRef<GeoCoord | null>(null);
  const followPathRef = useRef<GeoCoord[]>([]);
  const followProgressRef = useRef(0);
  const followThresholdMetRef = useRef(false);
  const followTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const roverPositionRef = useRef<GeoCoord | null>(roverPosition);
  roverPositionRef.current = roverPosition ?? null;
  const getRoverPositionRef = useRef(getRoverPosition);
  getRoverPositionRef.current = getRoverPosition;
  const readLiveRoverPosition = useCallback(
    () => getRoverPositionRef.current?.() ?? roverPositionRef.current,
    [],
  );
  // The rover-side follow controller ignores targets older than the latest
  // sequence number. Keep this monotonic across drag gestures so a new drag
  // cannot be mistaken for a late packet from the previous one.
  const followSequenceRef = useRef(0);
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

  const stopFollowTimer = useCallback(() => {
    if (followTimerRef.current !== null) {
      clearInterval(followTimerRef.current);
      followTimerRef.current = null;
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

  const emitFollowPacket = useCallback(
    (coord: GeoCoord) => {
      if (offlinePreview) return;
      const currentSocket = socketRef.current;
      if (!currentSocket || !socketConnected) return;
      try {
        followSequenceRef.current =
          followSequenceRef.current >= 4_000_000_000
            ? 1
            : followSequenceRef.current + 1;
        currentSocket.emit(PX4_SOCKET_EVENTS.REMOTE_FOLLOW, {
          lat: coord.latitude,
          lon: coord.longitude,
          sequence: followSequenceRef.current,
        });
      } catch {
        // Ignore transport errors during teardown.
      }
    },
    [offlinePreview, socketConnected],
  );

  const resetFollowRefsAndState = useCallback(() => {
    stopFollowTimer();
    followTargetRef.current = null;
    followPathRef.current = [];
    followProgressRef.current = 0;
    followThresholdMetRef.current = false;
    if (mountedRef.current) {
      setIsFollowingIcon(false);
      setFollowTarget(null);
      setFollowPath([]);
      setFollowDrawnMeters(0);
      setIsFollowThresholdMet(false);
    }
  }, [stopFollowTimer]);

  const endIconFollow = useCallback(() => {
    const hadEmittedFollow =
      followTimerRef.current !== null || followThresholdMetRef.current;
    resetFollowRefsAndState();
    if (hadEmittedFollow && !offlinePreview) {
      emitDrivePacket({ forward: 0, turn: 0 });
    }
  }, [emitDrivePacket, offlinePreview, resetFollowRefsAndState]);

  const cancelFollowWithoutStop = useCallback(() => {
    resetFollowRefsAndState();
  }, [resetFollowRefsAndState]);

  const startIconFollow = useCallback(
    (coord: GeoCoord) => {
      if (
        !isRemoteOn ||
        !isValidGeoCoord(coord) ||
        (!offlinePreview && (!socketConnected || stopLatched))
      ) {
        return;
      }
      // Joystick and drag must never run simultaneously.
      if (isTouchingRef.current || timerRef.current !== null) {
        isTouchingRef.current = false;
        stopStreamTimer();
        latestCommandRef.current = { forward: 0, turn: 0 };
        if (mountedRef.current) {
          setActiveCommand({ forward: 0, turn: 0 });
        }
      }
      // Begin drawing the line locally; do NOT emit remote_follow until
      // the drawn distance reaches `followMinDrawMeters`.
      stopFollowTimer();
      followPathRef.current = [coord];
      followProgressRef.current = 0;
      followThresholdMetRef.current = false;
      followTargetRef.current = null;
      if (mountedRef.current) {
        setIsFollowingIcon(true);
        setFollowTarget(coord);
        setFollowPath([coord]);
        setFollowDrawnMeters(0);
        setIsFollowThresholdMet(false);
      }
    },
    [
      isRemoteOn,
      offlinePreview,
      socketConnected,
      stopFollowTimer,
      stopLatched,
      stopStreamTimer,
    ],
  );

  const updateIconFollow = useCallback(
    (coord: GeoCoord) => {
      if (followPathRef.current.length === 0 || !isValidGeoCoord(coord)) return;
      const nextPath = appendPolylineSample(followPathRef.current, coord);
      if (nextPath !== followPathRef.current) {
        followPathRef.current = nextPath;
        if (mountedRef.current) {
          setFollowPath(nextPath);
        }
      }

      const drawnM = polylineLengthMeters(followPathRef.current);
      if (mountedRef.current) {
        setFollowDrawnMeters(drawnM);
      }

      if (drawnM < followMinDrawMeters) {
        return;
      }

      const step = nextLineFollowTarget(
        followPathRef.current,
        readLiveRoverPosition(),
        followProgressRef.current,
      );
      if (!step) return;

      followThresholdMetRef.current = true;
      followProgressRef.current = step.progressM;
      followTargetRef.current = step.target;
      if (mountedRef.current) {
        setIsFollowThresholdMet(true);
        setFollowTarget(step.target);
      }

      if (offlinePreview) return;

      if (followTimerRef.current === null) {
        emitFollowPacket(step.target);
        followTimerRef.current = setInterval(() => {
          if (!followThresholdMetRef.current || followPathRef.current.length < 2) {
            return;
          }
          const nextStep = nextLineFollowTarget(
            followPathRef.current,
            readLiveRoverPosition(),
            followProgressRef.current,
          );
          if (!nextStep) return;
          followProgressRef.current = nextStep.progressM;
          followTargetRef.current = nextStep.target;
          emitFollowPacket(nextStep.target);
        }, REMOTE_FOLLOW_INTERVAL_MS);
      }
    },
    [emitFollowPacket, followMinDrawMeters, offlinePreview, readLiveRoverPosition],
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

      // Priority rule: touching the joystick stops any active icon drag timer immediately.
      if (
        followTimerRef.current !== null ||
        followTargetRef.current !== null ||
        followPathRef.current.length > 0
      ) {
        cancelFollowWithoutStop();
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
      cancelFollowWithoutStop,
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
      endIconFollow();
    }
  }, [endIconFollow, isRemoteOn, offlinePreview, releaseStick, socketConnected, stopLatched]);

  // Listen for socket disconnect directly to guarantee zero dangling timer
  useEffect(() => {
    if (offlinePreview || !socket?.on || !socket?.off) return;
    const handleDisconnect = () => {
      isTouchingRef.current = false;
      stopStreamTimer();
      stopFollowTimer();
      followTargetRef.current = null;
      followPathRef.current = [];
      followProgressRef.current = 0;
      followThresholdMetRef.current = false;
      latestCommandRef.current = { forward: 0, turn: 0 };
      if (mountedRef.current) {
        setActiveCommand({ forward: 0, turn: 0 });
        setIsFollowingIcon(false);
        setFollowTarget(null);
        setFollowPath([]);
        setFollowDrawnMeters(0);
        setIsFollowThresholdMet(false);
      }
    };
    socket.on("disconnect", handleDisconnect);
    return () => {
      socket.off?.("disconnect", handleDisconnect);
    };
  }, [offlinePreview, socket, stopFollowTimer, stopStreamTimer]);

  // App backgrounding / screen lock -> immediately send zero once & stop stream
  useEffect(() => {
    const subscription = AppState.addEventListener(
      "change",
      (nextState: AppStateStatus) => {
        if (nextState !== "active") {
          releaseStick();
          endIconFollow();
        }
      },
    );
    return () => {
      subscription.remove();
    };
  }, [endIconFollow, releaseStick]);

  // Component unmount cleanup
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const wasActive =
        isTouchingRef.current ||
        timerRef.current !== null ||
        followTimerRef.current !== null ||
        followThresholdMetRef.current;
      isTouchingRef.current = false;
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (followTimerRef.current !== null) {
        clearInterval(followTimerRef.current);
        followTimerRef.current = null;
      }
      followTargetRef.current = null;
      followPathRef.current = [];
      followProgressRef.current = 0;
      followThresholdMetRef.current = false;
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
          endIconFollow();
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
        endIconFollow();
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
    [blockedReason, endIconFollow, offlinePreview, onError, onMissionUpdate, releaseStick],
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
    isFollowingIcon,
    followTarget,
    followPath,
    followDrawnMeters,
    followMinDrawMeters,
    isFollowThresholdMet,
    enableRemote,
    disableRemote,
    toggleRemote,
    updateStickCommand,
    releaseStick,
    startIconFollow,
    updateIconFollow,
    endIconFollow,
  };
}
