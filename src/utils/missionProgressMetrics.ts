/**
 * missionProgressMetrics — pure, backend-truthful numbers for the progress
 * deck. Nothing here invents a value: when the input is unknown the result is
 * null (or "—" for the formatters) so the UI never shows a made-up figure.
 */

import {
  isTerminalWaypointStatus,
  type WaypointUiStatus,
} from "../types/missionWaypointStatus";

export interface PointStatusEntry {
  status?: string;
  position_error_cm?: number;
}

export type PointStatusMap = Record<number, PointStatusEntry | undefined>;

export interface MissionProgress {
  total: number;
  /** Points the rover will not revisit (completed, skipped, failed, ...). */
  done: number;
  /** 0-100, from done/total. */
  pct: number;
  /** First point that is not terminal, or null when all are (or none exist). */
  activeIndex: number | null;
}

function isTerminal(entry: PointStatusEntry | undefined): boolean {
  return isTerminalWaypointStatus(
    (entry?.status ?? "").toLowerCase() as WaypointUiStatus,
  );
}

export function computeMissionProgress(
  waypoints: ReadonlyArray<{ sn: number }>,
  statusMap: PointStatusMap,
): MissionProgress {
  const total = waypoints.length;
  let done = 0;
  let activeIndex: number | null = null;

  waypoints.forEach((waypoint, index) => {
    if (isTerminal(statusMap[waypoint.sn])) {
      done += 1;
    } else if (activeIndex === null) {
      activeIndex = index;
    }
  });

  return {
    total,
    done,
    pct: total > 0 ? Math.round((done / total) * 100) : 0,
    activeIndex,
  };
}

/** Recorded per-point accuracy in millimetres, or null when none exists. */
export function pointAccuracyMm(
  entry: PointStatusEntry | undefined,
): number | null {
  const cm = entry?.position_error_cm;
  return typeof cm === "number" && Number.isFinite(cm) ? Math.round(cm * 10) : null;
}

/** Live receiver horizontal RMS (metres) as whole millimetres; null if unknown. */
export function hrmsToMm(hrmsM: number | null | undefined): number | null {
  return typeof hrmsM === "number" && Number.isFinite(hrmsM) && hrmsM > 0
    ? Math.round(hrmsM * 1000)
    : null;
}

/** Seconds to cover `remainingM` at the measured speed; null if not moving. */
export function estimateRemainingSec(
  remainingM: number,
  speedMps: number | null | undefined,
): number | null {
  if (
    typeof speedMps !== "number" ||
    !Number.isFinite(speedMps) ||
    speedMps < 0.1 ||
    !Number.isFinite(remainingM) ||
    remainingM < 0
  ) {
    return null;
  }
  return remainingM / speedMps;
}

export function formatDuration(totalSec: number | null | undefined): string {
  if (typeof totalSec !== "number" || !Number.isFinite(totalSec) || totalSec < 0) {
    return "—";
  }
  const seconds = Math.round(totalSec);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

export interface MissionPredictedInput {
  distanceMeters: number;
  pointCount: number;
  cruiseMps?: number | null;
  markingTool?: "SPRAY" | "LASER" | string | null;
  mode?: "auto" | "manual" | string | null;
  autoLaserOnSec?: number | null;
}

/**
 * Estimates total mission duration (driving + per-point marking/settle dwell)
 * for visible predicted mission time. Returns null when no route is loaded.
 */
export function estimateMissionPredictedSec(
  input: MissionPredictedInput,
): number | null {
  const distanceM =
    typeof input.distanceMeters === "number" &&
    Number.isFinite(input.distanceMeters) &&
    input.distanceMeters >= 0
      ? input.distanceMeters
      : 0;
  const points =
    typeof input.pointCount === "number" &&
    Number.isFinite(input.pointCount) &&
    input.pointCount > 0
      ? Math.floor(input.pointCount)
      : 0;
  if (points === 0 && distanceM <= 0) return null;

  const speed =
    typeof input.cruiseMps === "number" &&
    Number.isFinite(input.cruiseMps) &&
    input.cruiseMps >= 0.1
      ? input.cruiseMps
      : 1.0;

  const tool = String(input.markingTool ?? "SPRAY").trim().toUpperCase();
  const mode = String(input.mode ?? "auto").trim().toLowerCase();
  const laserHold =
    typeof input.autoLaserOnSec === "number" &&
    Number.isFinite(input.autoLaserOnSec) &&
    input.autoLaserOnSec > 0
      ? input.autoLaserOnSec
      : 8.0;

  const perPointDwellSec =
    tool === "LASER"
      ? mode === "auto"
        ? laserHold + 1.5
        : 2.0
      : 4.0;

  return Math.max(0, Math.round(distanceM / speed + points * perPointDwellSec));
}

/**
 * Formats backend `mission_time_s` as `MM:SS` (or `H:MM:SS` at >= 1 hour),
 * truncating fractional seconds without rounding up. Returns null when absent.
 */
export function formatMissionClock(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  const t = Math.floor(seconds);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

/** Elapsed seconds between two instants; null when the start is unknown. */
export function elapsedSec(
  startMs: number | null | undefined,
  nowMs: number,
): number | null {
  if (typeof startMs !== "number" || !Number.isFinite(startMs)) return null;
  return Math.max(0, (nowMs - startMs) / 1000);
}
