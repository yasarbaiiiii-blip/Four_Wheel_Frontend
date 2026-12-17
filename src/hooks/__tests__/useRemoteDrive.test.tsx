import React from "react";
import TestRenderer, { act } from "react-test-renderer";

import {
  REMOTE_DRIVE_INTERVAL_MS,
  normalizeRemoteVector,
  useRemoteDrive,
  type RemoteSocketLike,
  type UseRemoteDriveOptions,
  type UseRemoteDriveResult,
} from "../useRemoteDrive";
import * as missionApi from "../../services/missionApi";

jest.mock("react-native", () => ({
  AppState: {
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

jest.mock("../../services/missionApi", () => {
  const actual = jest.requireActual("../../services/missionApi");
  return {
    ...actual,
    setRemoteEnabled: jest.fn(),
  };
});

const env = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
};

beforeAll(() => {
  env.IS_REACT_ACT_ENVIRONMENT = true;
});

function createSocketStub(): RemoteSocketLike & {
  emit: jest.Mock;
  on: jest.Mock;
  off: jest.Mock;
} {
  return {
    connected: true,
    emit: jest.fn(),
    on: jest.fn(),
    off: jest.fn(),
  };
}

function mountHook(initialOptions: UseRemoteDriveOptions) {
  let latest!: UseRemoteDriveResult;

  function Harness(props: UseRemoteDriveOptions) {
    latest = useRemoteDrive(props);
    return null;
  }

  let renderer!: ReturnType<typeof TestRenderer.create>;
  act(() => {
    renderer = TestRenderer.create(<Harness {...initialOptions} />);
  });

  return {
    get current() {
      return latest;
    },
    update(nextOptions: UseRemoteDriveOptions) {
      act(() => {
        renderer.update(<Harness {...nextOptions} />);
      });
    },
    unmount() {
      act(() => {
        renderer.unmount();
      });
    },
  };
}

describe("normalizeRemoteVector", () => {
  it("clamps inputs and applies center deadband", () => {
    expect(normalizeRemoteVector(1.5, -2.0)).toEqual({ forward: 1, turn: -1 });
    expect(normalizeRemoteVector(0.01, -0.02)).toEqual({ forward: 0, turn: 0 });
    expect(normalizeRemoteVector(Number.NaN, 0.5)).toEqual({
      forward: 0,
      turn: 0.5,
    });
  });
});

describe("useRemoteDrive", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("streams remote_drive every 80 ms while touched and sends zero once on release", () => {
    const socket = createSocketStub();
    const hook = mountHook({
      socket,
      socketConnected: true,
      remoteState: "ON",
      remoteAvailable: true,
      missionState: "READY",
      stopLatched: false,
    });

    act(() => {
      hook.current.updateStickCommand(0.6, -0.25);
    });

    expect(socket.emit).toHaveBeenCalledTimes(1);
    expect(socket.emit).toHaveBeenLastCalledWith("remote_drive", {
      forward: 0.6,
      turn: -0.25,
    });

    act(() => {
      jest.advanceTimersByTime(REMOTE_DRIVE_INTERVAL_MS * 3);
    });
    // Repeat sends even when values have not changed
    expect(socket.emit).toHaveBeenCalledTimes(4);

    act(() => {
      hook.current.releaseStick();
    });
    expect(socket.emit).toHaveBeenCalledTimes(5);
    expect(socket.emit).toHaveBeenLastCalledWith("remote_drive", {
      forward: 0,
      turn: 0,
    });

    // Advancing time after release emits nothing more
    act(() => {
      jest.advanceTimersByTime(REMOTE_DRIVE_INTERVAL_MS * 5);
    });
    expect(socket.emit).toHaveBeenCalledTimes(5);

    hook.unmount();
  });

  it("stops timer and emits zero once when E-STOP latches mid-drive", () => {
    const socket = createSocketStub();
    const base: UseRemoteDriveOptions = {
      socket,
      socketConnected: true,
      remoteState: "ON",
      remoteAvailable: true,
      missionState: "READY",
      stopLatched: false,
    };
    const hook = mountHook(base);

    act(() => {
      hook.current.updateStickCommand(0.8, 0.1);
    });
    expect(socket.emit).toHaveBeenCalledTimes(1);

    hook.update({ ...base, stopLatched: true });
    expect(socket.emit).toHaveBeenCalledTimes(2);
    expect(socket.emit).toHaveBeenLastCalledWith("remote_drive", {
      forward: 0,
      turn: 0,
    });

    act(() => {
      jest.advanceTimersByTime(REMOTE_DRIVE_INTERVAL_MS * 4);
    });
    expect(socket.emit).toHaveBeenCalledTimes(2);
    hook.unmount();
  });

  it("calls POST /api/remote when idle and blocks when mission is active", async () => {
    const socket = createSocketStub();
    const onError = jest.fn();
    const onMissionUpdate = jest.fn();
    const mockedSetRemote = missionApi.setRemoteEnabled as jest.Mock;
    mockedSetRemote.mockResolvedValue({
      success: true,
      operation: "remote",
      mission: { state: "READY", remote_state: "ARMING" },
    });

    const hook = mountHook({
      socket,
      socketConnected: true,
      remoteState: "OFF",
      remoteAvailable: true,
      missionState: "RUNNING",
      stopLatched: false,
      onError,
      onMissionUpdate,
    });

    await act(async () => {
      const ok = await hook.current.enableRemote();
      expect(ok).toBe(false);
    });
    expect(mockedSetRemote).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      "Remote Unavailable",
      "Stop the mission to use the remote",
    );

    hook.update({
      socket,
      socketConnected: true,
      remoteState: "OFF",
      remoteAvailable: true,
      missionState: "STOPPED",
      stopLatched: false,
      onError,
      onMissionUpdate,
    });

    await act(async () => {
      const ok = await hook.current.enableRemote();
      expect(ok).toBe(true);
    });
    expect(mockedSetRemote).toHaveBeenCalledWith(true);
    expect(onMissionUpdate).toHaveBeenCalledWith({
      state: "READY",
      remote_state: "ARMING",
    });
    hook.unmount();
  });

  it("supports offline UI preview without sending network or socket events", async () => {
    const socket = createSocketStub();
    const mockedSetRemote = missionApi.setRemoteEnabled as jest.Mock;
    const hook = mountHook({
      socket,
      socketConnected: false,
      remoteState: "OFF",
      remoteAvailable: false,
      missionState: "EMPTY",
      stopLatched: false,
      offlinePreview: true,
    });

    expect(hook.current.isRemoteVisible).toBe(true);
    expect(hook.current.isRemoteOn).toBe(false);

    await act(async () => {
      const ok = await hook.current.enableRemote();
      expect(ok).toBe(true);
    });
    expect(hook.current.isRemoteOn).toBe(true);
    expect(mockedSetRemote).not.toHaveBeenCalled();

    act(() => {
      hook.current.updateStickCommand(0.5, 0.25);
    });
    expect(hook.current.activeCommand).toEqual({ forward: 0.5, turn: 0.25 });
    expect(socket.emit).not.toHaveBeenCalled();

    hook.unmount();
  });

  it("allows remote while PAUSED after PAUSE RC, and blocks while askingFailDecision is true", async () => {
    const socket = createSocketStub();
    const onError = jest.fn();
    const mockedSetRemote = missionApi.setRemoteEnabled as jest.Mock;
    mockedSetRemote.mockResolvedValue({
      success: true,
      operation: "remote",
      mission: { state: "PAUSED", remote_state: "ARMING" },
    });

    const hook = mountHook({
      socket,
      socketConnected: true,
      remoteState: "OFF",
      remoteAvailable: true,
      missionState: "PAUSED",
      askingFailDecision: true,
      stopLatched: false,
      onError,
    });

    expect(hook.current.canEnableRemote).toBe(false);
    expect(hook.current.blockedReason).toBe("Choose PAUSE RC first to use the remote");
    await act(async () => {
      const ok = await hook.current.enableRemote();
      expect(ok).toBe(false);
    });
    expect(mockedSetRemote).not.toHaveBeenCalled();

    hook.update({
      socket,
      socketConnected: true,
      remoteState: "OFF",
      remoteAvailable: true,
      missionState: "PAUSED",
      askingFailDecision: false,
      stopLatched: false,
      onError,
    });

    expect(hook.current.canEnableRemote).toBe(true);
    expect(hook.current.blockedReason).toBeNull();
    await act(async () => {
      const ok = await hook.current.enableRemote();
      expect(ok).toBe(true);
    });
    expect(mockedSetRemote).toHaveBeenCalledWith(true);

    hook.unmount();
  });

  it("waits for minimum drawn line distance, follows only along drawn polyline while held, stops on release, and yields to joystick", () => {
    const socket = createSocketStub();
    let roverPos = { latitude: 13.0720612, longitude: 80.2619641 };
    const hook = mountHook({
      socket,
      socketConnected: true,
      remoteState: "ON",
      remoteAvailable: true,
      missionState: "PAUSED",
      stopLatched: false,
      getRoverPosition: () => roverPos,
    });

    const p1 = { latitude: 13.0720612, longitude: 80.2619641 };
    const pShort = { latitude: 13.07207, longitude: 80.2619641 }; // ~1.0 m (< 2.0 m)
    const pLong = { latitude: 13.07209, longitude: 80.2619641 };  // ~3.2 m (>= 2.0 m)

    act(() => {
      hook.current.startIconFollow(p1);
    });
    expect(hook.current.isFollowingIcon).toBe(true);
    expect(hook.current.isFollowThresholdMet).toBe(false);
    expect(socket.emit).not.toHaveBeenCalled();

    // Still below 2.0 m: emits nothing; releasing below threshold sends no movement
    act(() => {
      hook.current.updateIconFollow(pShort);
      jest.advanceTimersByTime(160);
    });
    expect(hook.current.isFollowThresholdMet).toBe(false);
    expect(socket.emit).not.toHaveBeenCalled();

    act(() => {
      hook.current.endIconFollow();
    });
    expect(hook.current.isFollowingIcon).toBe(false);
    expect(socket.emit).not.toHaveBeenCalled();

    // Now draw >= 2.0 m while holding
    act(() => {
      hook.current.startIconFollow(p1);
      hook.current.updateIconFollow(pShort);
      hook.current.updateIconFollow(pLong);
    });
    expect(hook.current.isFollowThresholdMet).toBe(true);
    expect(socket.emit).toHaveBeenCalledTimes(1);
    const firstEmit = socket.emit.mock.calls[0];
    expect(firstEmit[0]).toBe("remote_follow");
    expect(firstEmit[1].sequence).toBe(1);
    expect(firstEmit[1].lat).toBeGreaterThan(p1.latitude);
    expect(firstEmit[1].lat).toBeLessThan(pLong.latitude);

    // Rover advances along the line -> lookahead steps further along the line
    roverPos = { latitude: 13.07208, longitude: 80.2619641 };
    act(() => {
      jest.advanceTimersByTime(80);
    });
    expect(socket.emit).toHaveBeenCalledTimes(2);
    expect(socket.emit.mock.calls[1][1].sequence).toBe(2);
    expect(socket.emit.mock.calls[1][1].lat).toBeGreaterThan(firstEmit[1].lat);

    // Finger lifted: stops timer immediately and sends remote_drive {0, 0} once
    act(() => {
      hook.current.endIconFollow();
    });
    expect(hook.current.isFollowingIcon).toBe(false);
    expect(socket.emit).toHaveBeenLastCalledWith("remote_drive", {
      forward: 0,
      turn: 0,
    });

    // Draw past threshold again, then touch joystick: drag cancels immediately and joystick takes over
    act(() => {
      roverPos = p1;
      hook.current.startIconFollow(p1);
      hook.current.updateIconFollow(pLong);
      hook.current.updateStickCommand(0.5, 0);
    });
    expect(hook.current.isFollowingIcon).toBe(false);
    expect(socket.emit).toHaveBeenLastCalledWith("remote_drive", {
      forward: 0.5,
      turn: 0,
    });

    hook.unmount();
  });
});
