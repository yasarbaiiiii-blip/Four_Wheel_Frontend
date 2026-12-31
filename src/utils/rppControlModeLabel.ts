/**
 * Human-readable status labels for RPP retry states reported in telemetry.
 */

export const RPP_RETRY_LABELS: Readonly<Record<string, string>> = {
  RETRY_DECIDE: "Checking accuracy…",
  RETRY_REVERSE: "Reversing to retry the point…",
  RETRY_PIVOT: "Aligning…",
  RETRY_DRIVE: "Re-marking the point…",
  ARM_RETREAT_REVERSE: "Retrying",
  ARM_RETURN_FORWARD: "Retrying",
  ARM_FORWARD_ALIGN: "Retrying",
  ARM_FORWARD: "Retrying",
  ARM_PIVOT: "Retrying",
  ARM_REVERSE: "Retrying",
  ARM_DONE: "Retrying",
};

export const IDLE_MISSION_STATES: ReadonlySet<string> = new Set([
  "EMPTY",
  "READY",
  "COMPLETED",
  "STOPPED",
]);

/**
 * Returns the operator-facing label when the rover is executing an accuracy
 * retry step, or `null` for non-retry control modes.
 */
export function getRppRetryStatusLabel(
  controlMode: string | null | undefined,
): string | null {
  if (typeof controlMode !== "string") return null;
  const normalized = controlMode.trim().toUpperCase();
  if (!normalized) return null;
  if (normalized.startsWith("ARM_")) return "Retrying";
  return RPP_RETRY_LABELS[normalized] ?? null;
}

/**
 * True when mission state is idle so remote control or mission speed changes
 * are allowed by the backend.
 */
export function isMissionIdleState(state: string | null | undefined): boolean {
  const normalized =
    typeof state === "string" && state.trim().length > 0
      ? state.trim().toUpperCase()
      : "EMPTY";
  return IDLE_MISSION_STATES.has(normalized);
}

/**
 * True when rover mission state allows enabling remote drive control:
 * either idle, or PAUSED once no failed-point dialog is waiting (PAUSE RC).
 */
export function canEnableRemoteInMissionState(
  state: string | null | undefined,
  askingFailDecision = false,
): boolean {
  if (askingFailDecision) return false;
  const normalized =
    typeof state === "string" && state.trim().length > 0
      ? state.trim().toUpperCase()
      : "EMPTY";
  return IDLE_MISSION_STATES.has(normalized) || normalized === "PAUSED";
}
