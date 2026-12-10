import { PX4_LASER, PX4_SPRAY } from "../config/px4Endpoints";
import { apiGet, apiPost } from "./apiClient";
import { ApiError } from "./apiError";

/** The rover accepts manual/test spray durations in the range (0, 3.0] seconds. */
export const SPRAY_DURATION_MIN_EXCLUSIVE_SEC = 0;
export const SPRAY_DURATION_MAX_SEC = 3.0;

export function sprayDurationError(value: number, maximumS = SPRAY_DURATION_MAX_SEC): string | null {
  if (!Number.isFinite(value) || value <= SPRAY_DURATION_MIN_EXCLUSIVE_SEC) {
    return "Spray time must be greater than 0 seconds.";
  }
  if (value > maximumS) {
    return `Spray time must be at most ${maximumS.toFixed(1)} seconds.`;
  }
  return null;
}

function assertValidSprayDuration(value: number, maximumS = SPRAY_DURATION_MAX_SEC): void {
  const error = sprayDurationError(value, maximumS);
  if (error) throw new Error(error);
}

export interface SprayConfig {
  available: boolean;
  status_age_sec?: number | null;
  /** Backend-confirmed controller enable state; never derive this locally. */
  enabled?: boolean;
  press_pwm_us: number | null;
  release_pwm_us: number | null;
  press_value?: number | null;
  release_value?: number | null;
  spray_duration_sec?: number | null;
  controller_state?: string | null;
  ready?: boolean;
  fault_latched?: boolean;
  fault_reason?: string | null;
  config_request_id?: string | null;
  config_result?: string | null;
  config_reason?: string | null;
  pwm_min_us?: number;
  pwm_max_us?: number;
  /** Spray PWM in use: "saved" = kept for every start; "unsaved" = applied for a test, lost on restart; "launch" = rover default. */
  spray_value_source?: "saved" | "unsaved" | "launch" | null;
  /** "saved" = operator value from POST /duration; "launch" = launch file. */
  spray_duration_source?: "saved" | "launch" | null;
  /** Upper bound for hold time / test duration. */
  manual_override_timeout_sec?: number | null;
  spraying?: boolean;
  manual_active?: boolean;
  manual_requested?: boolean;
  manual_deadline_remaining_sec?: number | null;
  press_may_be_active?: boolean;
  release_confirmed?: boolean;
  marking_tool?: "LASER" | "SPRAY" | null;
  laser_on?: boolean;
  laser_manual_on?: boolean;
  laser_blinking?: boolean;
  laser_on_point_id?: string | null;
  laser_on_pwm_us?: number | null;
  laser_off_pwm_us?: number | null;
  laser_value_source?: "saved" | "launch" | null;
  laser_pwm_min_us?: number;
  laser_pwm_max_us?: number;
}

export interface SprayConfigResponse {
  success: boolean;
  message?: string;
  config: SprayConfig;
}

export interface SprayBasicResponse {
  success: boolean;
  message?: string;
  /** Present on /duration and /enable|/disable responses. */
  config?: SprayConfig;
  /** /test only: the duration actually used, and whether it was capped. */
  duration_s?: number;
  duration_capped?: boolean;
  /** /test and /on: acceptance is not physical confirmation (GET /status). */
  physical_state_confirmed?: boolean;
  /** A rejected request is safe for the client to repeat. */
  retry_safe?: boolean;
}

export async function getSprayConfig(): Promise<SprayConfigResponse> {
  return apiGet<SprayConfigResponse>(PX4_SPRAY.CONFIG);
}

export async function enableSpray(): Promise<SprayBasicResponse> {
  return apiPost<SprayBasicResponse>(PX4_SPRAY.ENABLE, {});
}

export async function disableSpray(): Promise<SprayBasicResponse> {
  return apiPost<SprayBasicResponse>(PX4_SPRAY.DISABLE, {});
}

/** Save the mission spray hold time on the rover (persists across restarts). */
export async function setSprayDuration(spray_duration_sec: number): Promise<SprayBasicResponse> {
  assertValidSprayDuration(spray_duration_sec);
  return apiPost<SprayBasicResponse>("/api/spray/duration", { spray_duration_sec });
}

/**
 * One server-timed test spray: ON, hold duration_s, OFF.
 *
 * The backend contract is { on: boolean, duration_s?: number }; it refuses
 * while a mission is active and needs PX4 armed. Success means the
 * controller accepted the request, not that the servo physically moved.
 */
export async function testSpray(spray_duration_sec: number): Promise<SprayBasicResponse> {
  assertValidSprayDuration(spray_duration_sec);
  return apiPost<SprayBasicResponse>(PX4_SPRAY.TEST, {
    on: true,
    duration_s: spray_duration_sec,
  });
}

/** Cancel a running test and release the servo (safe to repeat). */
export async function cancelSprayTest(): Promise<SprayBasicResponse> {
  return apiPost<SprayBasicResponse>(PX4_SPRAY.TEST, { on: false });
}

export interface LaserCommandResponse {
  success: boolean;
  operation?: "laser_on" | "laser_off" | string;
  message?: string;
  physical_state_confirmed?: boolean;
  auto_off_s?: number | null;
  detail?: string;
  retry_safe?: boolean;
}

export const LASER_PWM_MIN_US = 1000;
export const LASER_PWM_MAX_US = 2000;

export function laserPwmError(on_pwm_us: number, off_pwm_us: number): string | null {
  if (
    !Number.isInteger(on_pwm_us) ||
    !Number.isInteger(off_pwm_us) ||
    on_pwm_us < LASER_PWM_MIN_US ||
    on_pwm_us > LASER_PWM_MAX_US ||
    off_pwm_us < LASER_PWM_MIN_US ||
    off_pwm_us > LASER_PWM_MAX_US ||
    on_pwm_us === off_pwm_us
  ) {
    return "Laser ON and OFF PWM must be different whole numbers between 1000 and 2000 µs.";
  }
  return null;
}

export async function setLaserConfig(on_pwm_us: number, off_pwm_us: number): Promise<SprayConfigResponse> {
  const err = laserPwmError(on_pwm_us, off_pwm_us);
  if (err) {
    throw new Error(err);
  }
  return apiPost<SprayConfigResponse>(PX4_SPRAY.LASER_CONFIG, { on_pwm_us, off_pwm_us });
}

export async function turnLaserOn(): Promise<LaserCommandResponse> {
  return apiPost<LaserCommandResponse>(PX4_LASER.ON);
}

export async function turnLaserOff(): Promise<LaserCommandResponse> {
  return apiPost<LaserCommandResponse>(PX4_LASER.OFF);
}

/** Map backend 409/504 laser error codes (`docs/TABLET_LASER.md`) to operator text. */
export function formatLaserErrorMessage(error: unknown, fallback = "Laser command failed."): string {
  const raw =
    error instanceof ApiError
      ? error.message
      : error instanceof Error
        ? error.message
        : String(error ?? "");
  const code = raw.trim();
  const upper = code.toUpperCase();
  if (upper.startsWith("MISSION_ACTIVE")) return "Stop the mission to use the laser";
  if (upper === "PX4_NOT_ARMED") return "Arm the rover first";
  if (upper === "MARKING_NOT_IDLE") return "Marking tool busy";
  if (upper === "MARKING_DISABLED") return "Marking is disabled";
  if (upper === "MANUAL_LASER_DISABLED") return "Laser button disabled on the rover";
  if (upper === "LASER_IN_MISSION") return "Laser is on for a mission point. Use NEXT or STOP to turn it off.";
  if (upper === "SPRAY_CONTROLLER_UNAVAILABLE") return "Marking controller did not answer. Try again.";
  return code || fallback;
}

/** Spray servo PWM range on the rover (PX4 PWM_AUX_MINn / MAXn of the spray output must be 1200 / 2000). */
export const SPRAY_PWM_MIN_US = 1200;
export const SPRAY_PWM_MAX_US = 2000;

export function sprayPwmError(press_pwm_us: number, release_pwm_us: number): string | null {
  const ok = (v: number) => Number.isInteger(v) && v >= SPRAY_PWM_MIN_US && v <= SPRAY_PWM_MAX_US;
  if (!ok(press_pwm_us) || !ok(release_pwm_us)) {
    return `Spray PWM must be whole numbers between ${SPRAY_PWM_MIN_US} and ${SPRAY_PWM_MAX_US} µs.`;
  }
  if (press_pwm_us === release_pwm_us) return "Spray PRESS and RELEASE PWM must be different.";
  return null;
}

/**
 * Spray servo PWM. save=false applies the values at once so they can be tested (lost on restart);
 * save=true applies AND keeps them on the rover for every start.
 */
export async function setSprayPwm(press_pwm_us: number, release_pwm_us: number, save = false): Promise<SprayConfigResponse> {
  const error = sprayPwmError(press_pwm_us, release_pwm_us);
  if (error) throw new Error(error);
  return apiPost<SprayConfigResponse>(PX4_SPRAY.CONFIG, { press_pwm_us, release_pwm_us, save });
}

/** Keep the spray PWM currently in use (the tested values) for every start. */
export async function saveSprayPwm(): Promise<SprayConfigResponse> {
  return apiPost<SprayConfigResponse>(`${PX4_SPRAY.CONFIG}/save`, {});
}

export async function turnSprayOn(): Promise<SprayBasicResponse> {
  return apiPost<SprayBasicResponse>(PX4_SPRAY.ON);
}

export async function turnSprayOff(): Promise<SprayBasicResponse> {
  return apiPost<SprayBasicResponse>(PX4_SPRAY.OFF);
}

export default {
  getSprayConfig,
  enableSpray,
  disableSpray,
  setSprayDuration,
  testSpray,
  cancelSprayTest,
  setLaserConfig,
  turnLaserOn,
  turnLaserOff,
  setSprayPwm,
  saveSprayPwm,
  turnSprayOn,
  turnSprayOff,
};
