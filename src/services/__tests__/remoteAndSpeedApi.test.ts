import {
  sendFailDecision,
  setMissionAlongTilt,
  setMissionLaserTime,
  setMissionRetry,
  setMissionSlopeTilt,
  setMissionSpeeds,
  setRemoteEnabled,
  type MissionRuntimeState,
} from "../missionApi";
import { apiPost } from "../apiClient";
import { isSameMissionRuntimeLifecycle } from "../../utils/missionLifecycleState";

jest.mock("../apiClient", () => ({
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiPostMultipart: jest.fn(),
  apiPut: jest.fn(),
}));

describe("remote and mission speed API helpers", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("posts POST /api/remote with { enabled }", async () => {
    const mockedPost = apiPost as jest.Mock;
    mockedPost.mockResolvedValue({ success: true, operation: "remote", mission: {} });

    await setRemoteEnabled(true);
    expect(mockedPost).toHaveBeenCalledWith(
      "/api/remote",
      { enabled: true },
      { timeoutMs: 20_000 },
    );

    await setRemoteEnabled(false);
    expect(mockedPost).toHaveBeenCalledWith(
      "/api/remote",
      { enabled: false },
      { timeoutMs: 20_000 },
    );
  });

  it("posts POST /api/mission/speeds with provided rounded fields", async () => {
    const mockedPost = apiPost as jest.Mock;
    mockedPost.mockResolvedValue({ success: true, operation: "speeds", mission: {} });

    await setMissionSpeeds({ cruise_mps: 0.6500001 });
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/speeds", {
      cruise_mps: 0.65,
    });

    await setMissionSpeeds({ cruise_mps: 0.8, reverse_speed_mps: 0.25 });
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/speeds", {
      cruise_mps: 0.8,
      reverse_speed_mps: 0.25,
    });

    await expect(setMissionSpeeds({})).rejects.toThrow(/At least one speed parameter/);
  });

  it("still posts POST /api/mission/retry with { enabled }", async () => {
    const mockedPost = apiPost as jest.Mock;
    mockedPost.mockResolvedValue({ success: true, operation: "retry", mission: {} });

    await setMissionRetry(false);
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/retry", { enabled: false });
  });

  it("posts POST /api/mission/slope-tilt and /api/mission/along-tilt with { enabled }", async () => {
    const mockedPost = apiPost as jest.Mock;
    mockedPost.mockResolvedValue({ success: true, operation: "slope_tilt", mission: {} });

    await setMissionSlopeTilt(true);
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/slope-tilt", { enabled: true });

    await setMissionAlongTilt(false);
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/along-tilt", { enabled: false });
  });

  it("treats remote_* and speed fields as lifecycle changes in isSameMissionRuntimeLifecycle", () => {
    const base: MissionRuntimeState = {
      state: "READY",
      remote_state: "OFF",
      remote_available: true,
      remote_max_speed_mps: 0.5,
      cruise_mps: 0.6,
      reverse_speed_mps: 0.2,
      retry_enabled: true,
      slope_tilt_enabled: true,
      along_tilt_enabled: false,
    };

    expect(isSameMissionRuntimeLifecycle(base, { ...base })).toBe(true);
    expect(
      isSameMissionRuntimeLifecycle(base, { ...base, remote_state: "ARMING" }),
    ).toBe(false);
    expect(
      isSameMissionRuntimeLifecycle(base, { ...base, cruise_mps: 0.75 }),
    ).toBe(false);
    expect(
      isSameMissionRuntimeLifecycle(base, { ...base, reverse_speed_mps: 0.15 }),
    ).toBe(false);
    expect(
      isSameMissionRuntimeLifecycle(base, { ...base, retry_enabled: false }),
    ).toBe(false);
    expect(
      isSameMissionRuntimeLifecycle(base, {
        ...base,
        slope_tilt_enabled: false,
        along_tilt_enabled: true,
      }),
    ).toBe(false);
    expect(
      isSameMissionRuntimeLifecycle(base, {
        ...base,
        next_label: "STOP",
        next_finishes_mission: true,
      }),
    ).toBe(false);
    expect(
      isSameMissionRuntimeLifecycle(base, {
        ...base,
        auto_laser_on_s: 5,
      }),
    ).toBe(false);
    expect(
      isSameMissionRuntimeLifecycle(base, {
        ...base,
        asking_fail_decision: true,
        fail_decision: { point_id: "P0002", reason: "GNSS_FAIL", measured: true, radial_error_mm: 46.8 },
      }),
    ).toBe(false);
    expect(
      isSameMissionRuntimeLifecycle(base, {
        ...base,
        fail_redo_on_resume: true,
      }),
    ).toBe(false);
  });

  it("posts POST /api/mission/laser-time and validates range 1..60", async () => {
    const mockedPost = apiPost as jest.Mock;
    mockedPost.mockResolvedValue({ success: true, operation: "laser_time", mission: {} });

    await setMissionLaserTime(4.5);
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/laser-time", { seconds: 4.5 });

    await expect(setMissionLaserTime(0.5)).rejects.toThrow(/1 to 60/);
    await expect(setMissionLaserTime(61)).rejects.toThrow(/1 to 60/);
    await expect(setMissionLaserTime(Number.NaN)).rejects.toThrow(/1 to 60/);
  });

  it("posts POST /api/mission/fail-decision with retry, pause_rc, or skip", async () => {
    const mockedPost = apiPost as jest.Mock;
    mockedPost.mockResolvedValue({ success: true, operation: "fail_retry", mission: {} });

    await sendFailDecision("retry");
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/fail-decision", { action: "retry" });

    await sendFailDecision("pause_rc");
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/fail-decision", { action: "pause_rc" });

    await sendFailDecision("skip");
    expect(mockedPost).toHaveBeenCalledWith("/api/mission/fail-decision", { action: "skip" });

    await expect(sendFailDecision("invalid" as any)).rejects.toThrow(/retry, pause_rc, or skip/);
  });
});
