/**
 * Live row model for the Mission Marking Points table.
 *
 * LegendList with recycleItems only re-renders a visible cell when
 * `data[i]` identity or `extraData` / `dataVersion` changes. Waypoint
 * objects stay the same for the whole mission, so status/RPP/survey
 * must be folded into the row model and a content revision.
 */

import type { TiltMeasurementSnapshot } from "../services/missionApi";

/**
 * Raw GNSS survey-truth snapshot (backend `accuracy["survey"]`, produced by
 * mission_manager `survey_truth.py`). Sign conventions are the backend's:
 * along_track_error_mm positive = stopped SHORT of the target,
 * cross_track_error_mm positive = RIGHT of the approach bearing.
 */
export type MarkingPointSurvey = {
  available?: boolean;
  along_track_error_mm?: number | null;
  cross_track_error_mm?: number | null;
  radial_error_mm?: number | null;
  elevation_m?: number | null;
  reason?: string | null;
  tilt_used?: boolean;
  tilt_slope_deg?: number | null;
  tilt_motor_deg?: number | null;
  before_tilt?: TiltMeasurementSnapshot | null;
  after_tilt?: TiltMeasurementSnapshot | null;
} | null;

export type MarkingPointStatus = {
  status?: string;
  timestamp?: string;
  // RPP "Along | Cross | Overall" text. No longer displayed or exported;
  // kept on the type only because upstream builders still populate it.
  remark?: string;
  survey?: MarkingPointSurvey;
};

export type MarkingPointWaypoint = {
  sn: number;
  lat?: number;
  lon?: number;
  block?: unknown;
  row?: unknown;
  pile?: unknown;
};

export type MarkingPointRow<TWaypoint extends MarkingPointWaypoint = MarkingPointWaypoint> =
  {
    waypoint: TWaypoint;
    index: number;
    wpStatus: MarkingPointStatus | undefined;
    isCurrentWaypoint: boolean;
    revision: string;
  };

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Shown when a raw GNSS value is unavailable. Never falls back to RPP. */
export const RAW_GNSS_UNAVAILABLE = "—";

export type RawGnssAccuracyCells = {
  along: string;
  cross: string;
  overall: string;
  elevation: string;
};

function formatSignedMm(value: number | null): string {
  if (value === null) return RAW_GNSS_UNAVAILABLE;
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(1)} mm`;
}

function formatUnsignedMm(value: number | null): string {
  return value === null || value < 0
    ? RAW_GNSS_UNAVAILABLE
    : `${value.toFixed(1)} mm`;
}

function formatElevationM(value: number | null): string {
  return value === null ? RAW_GNSS_UNAVAILABLE : `${value.toFixed(3)} m`;
}

/**
 * Raw GNSS Along / Cross / Overall / Elevation cells for the Mission Report table and
 * exports. DISPLAY ONLY: copies the backend survey-truth values; nothing is
 * computed here, and RPP values are never substituted when raw GNSS is
 * unavailable for a point.
 */
export function formatRawGnssAccuracyCells(
  survey: MarkingPointSurvey | undefined,
): RawGnssAccuracyCells {
  if (!survey || survey.available !== true) {
    return {
      along: RAW_GNSS_UNAVAILABLE,
      cross: RAW_GNSS_UNAVAILABLE,
      overall: RAW_GNSS_UNAVAILABLE,
      elevation: RAW_GNSS_UNAVAILABLE,
    };
  }
  return {
    along: formatSignedMm(finiteNumber(survey.along_track_error_mm)),
    cross: formatSignedMm(finiteNumber(survey.cross_track_error_mm)),
    overall: formatUnsignedMm(finiteNumber(survey.radial_error_mm)),
    elevation: formatElevationM(finiteNumber(survey.elevation_m)),
  };
}

function formatDeg(value: number | null): string {
  if (value === null) return RAW_GNSS_UNAVAILABLE;
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(2)}°`;
}

export interface PointInspectionParts {
  mm: string;
  axes: string | null;
  coords: string | null;
}

export function formatPointInspectionParts(
  snapshot:
    | {
        available?: boolean;
        overall_accuracy_mm?: number | null;
        radial_error_mm?: number | null;
        along_track_error_mm?: number | null;
        cross_track_error_mm?: number | null;
        latitude_deg?: number | null;
        longitude_deg?: number | null;
        stopped_latitude_deg?: number | null;
        stopped_longitude_deg?: number | null;
      }
    | null
    | undefined,
): PointInspectionParts | null {
  if (!snapshot || snapshot.available !== true) return null;
  const mm = formatUnsignedMm(
    finiteNumber(snapshot.overall_accuracy_mm ?? snapshot.radial_error_mm),
  );
  const alongNum = finiteNumber(snapshot.along_track_error_mm);
  const crossNum = finiteNumber(snapshot.cross_track_error_mm);
  const axes =
    alongNum !== null || crossNum !== null
      ? `Along ${formatSignedMm(alongNum)} · Cross ${formatSignedMm(crossNum)}`
      : null;
  const lat = finiteNumber(snapshot.latitude_deg ?? snapshot.stopped_latitude_deg);
  const lon = finiteNumber(snapshot.longitude_deg ?? snapshot.stopped_longitude_deg);
  const coords =
    lat !== null && lon !== null ? `${lat.toFixed(6)}, ${lon.toFixed(6)}` : null;
  return { mm, axes, coords };
}

export function formatTiltSnapshotSummary(
  snapshot: TiltMeasurementSnapshot | null | undefined,
): string | null {
  if (!snapshot || snapshot.available !== true) return null;
  const overall = formatUnsignedMm(
    finiteNumber(snapshot.overall_accuracy_mm ?? snapshot.radial_error_mm),
  );
  const along = formatSignedMm(finiteNumber(snapshot.along_track_error_mm));
  const cross = formatSignedMm(finiteNumber(snapshot.cross_track_error_mm));
  const lat = finiteNumber(snapshot.latitude_deg);
  const lon = finiteNumber(snapshot.longitude_deg);
  const coords =
    lat !== null && lon !== null
      ? ` @ ${lat.toFixed(6)}, ${lon.toFixed(6)}`
      : "";
  return `${overall} (Along ${along}, Cross ${cross})${coords}`;
}

export function formatTiltAnglesSummary(
  survey: MarkingPointSurvey | undefined,
): string | null {
  if (!survey?.tilt_used) return null;
  const slope = finiteNumber(survey.tilt_slope_deg);
  const motor = finiteNumber(survey.tilt_motor_deg);
  if (slope === null && motor === null) return "Tilted";
  return `IMU ${formatDeg(slope)} · Motor ${formatDeg(motor)}`;
}

export function markingPointStatusRevision(
  wpStatus: MarkingPointStatus | null | undefined,
): string {
  const survey = wpStatus?.survey;
  const radial = finiteNumber(survey?.radial_error_mm);
  const along = finiteNumber(survey?.along_track_error_mm);
  const cross = finiteNumber(survey?.cross_track_error_mm);
  const elevation = finiteNumber(survey?.elevation_m);
  const before = survey?.before_tilt;
  const after = survey?.after_tilt;

  // Only displayed fields belong here (remark is no longer shown).
  return [
    String(wpStatus?.status ?? ""),
    String(wpStatus?.timestamp ?? ""),
    survey?.available === true ? "1" : "0",
    radial === null ? "" : String(radial),
    along === null ? "" : String(along),
    cross === null ? "" : String(cross),
    elevation === null ? "" : String(elevation),
    String(survey?.reason ?? ""),
    survey?.tilt_used === true ? "1" : "0",
    String(finiteNumber(survey?.tilt_slope_deg) ?? ""),
    String(finiteNumber(survey?.tilt_motor_deg) ?? ""),
    String(finiteNumber(before?.radial_error_mm ?? before?.overall_accuracy_mm) ?? ""),
    String(finiteNumber(after?.radial_error_mm ?? after?.overall_accuracy_mm) ?? ""),
  ].join("|");
}

export function markingPointWaypointRevision(
  waypoint: MarkingPointWaypoint,
): string {
  return [
    String(waypoint.sn),
    String(waypoint.lat ?? ""),
    String(waypoint.lon ?? ""),
    String(waypoint.block ?? ""),
    String(waypoint.row ?? ""),
    String(waypoint.pile ?? ""),
  ].join("|");
}

export function markingPointRowRevision(
  waypoint: MarkingPointWaypoint,
  wpStatus: MarkingPointStatus | null | undefined,
  isCurrentWaypoint: boolean,
): string {
  return [
    isCurrentWaypoint ? "1" : "0",
    markingPointWaypointRevision(waypoint),
    markingPointStatusRevision(wpStatus),
  ].join(":");
}

export function buildMarkingPointRows<TWaypoint extends MarkingPointWaypoint>(
  waypoints: readonly TWaypoint[],
  statusMap: Record<number, MarkingPointStatus | undefined> | null | undefined,
  currentWaypointNumber: number | null,
): MarkingPointRow<TWaypoint>[] {
  const map = statusMap ?? {};

  return waypoints.map((waypoint, index) => {
    const wpStatus = map[waypoint.sn];
    const isCurrentWaypoint =
      currentWaypointNumber !== null && waypoint.sn === currentWaypointNumber;

    return {
      waypoint,
      index,
      wpStatus,
      isCurrentWaypoint,
      revision: markingPointRowRevision(
        waypoint,
        wpStatus,
        isCurrentWaypoint,
      ),
    };
  });
}

export function buildMarkingPointListRevision(
  waypoints: readonly MarkingPointWaypoint[],
  statusMap: Record<number, MarkingPointStatus | undefined> | null | undefined,
  currentWaypointNumber: number | null,
): string {
  const parts = [
    `c:${currentWaypointNumber ?? ""}`,
    `n:${waypoints.length}`,
  ];

  for (const waypoint of waypoints) {
    const isCurrentWaypoint =
      currentWaypointNumber !== null && waypoint.sn === currentWaypointNumber;

    parts.push(
      `${waypoint.sn}:${markingPointRowRevision(
        waypoint,
        statusMap?.[waypoint.sn],
        isCurrentWaypoint,
      )}`,
    );
  }

  return parts.join(";");
}

type SharableRow = MarkingPointStatus & {
  reached?: boolean;
  marked?: boolean;
  retryCount?: number;
  rcUsed?: boolean;
};

function sameRow(a: SharableRow | undefined, b: SharableRow | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    markingPointStatusRevision(a) === markingPointStatusRevision(b) &&
    a.reached === b.reached &&
    a.marked === b.marked &&
    (a.retryCount ?? 0) === (b.retryCount ?? 0) &&
    (a.rcUsed === true) === (b.rcUsed === true) &&
    // Export reads the whole survey object, not just the revisioned fields.
    JSON.stringify(a.survey ?? null) === JSON.stringify(b.survey ?? null)
  );
}

/**
 * Structural sharing for the mission table status map.
 *
 * Reuses the previous row object for every point whose displayed content is
 * unchanged, and returns `previous` itself when no row changed. A point event
 * for P0025 therefore changes exactly one row object, and a rebuild that
 * changes nothing does not invalidate the table at all.
 */
export function shareUnchangedRows<T extends SharableRow>(
  previous: Record<number, T> | null | undefined,
  next: Record<number, T>,
): Record<number, T> {
  if (!previous) return next;
  const nextKeys = Object.keys(next);
  let changed = nextKeys.length !== Object.keys(previous).length;
  const shared: Record<number, T> = {};
  for (const key of nextKeys) {
    const index = Number(key);
    const before = previous[index];
    const after = next[index];
    if (before !== undefined && sameRow(before, after)) {
      shared[index] = before;
    } else {
      shared[index] = after;
      changed = true;
    }
  }
  return changed ? shared : previous;
}
