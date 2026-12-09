/**
 * missionEdit — pure edit operations for the Mission Activity edit mode.
 *
 * Every operation returns a NEW list with `sn` renumbered 1..n. Edits are only
 * allowed while no mission is running, so progress state is reset to Pending:
 * a re-ordered or shortened mission is a different mission, and old per-point
 * results must never be shown against it.
 */

import type { Waypoint } from "../components/missionreport/types";

/** A mission needs at least a start and an end point. */
export const MIN_MISSION_POINTS = 2;

function renumber(points: ReadonlyArray<Waypoint>): Waypoint[] {
  return points.map((point, index) => ({
    ...point,
    sn: index + 1,
    status: "Pending",
    time: "",
    remark: "",
    // Segment lengths change with the order; consumers recompute from lat/lon.
    distance: undefined,
  }));
}

export function reverseMissionWaypoints(
  points: ReadonlyArray<Waypoint>,
): Waypoint[] {
  return renumber([...points].reverse());
}

export interface NewWaypointCandidate {
  lat: number;
  lon: number;
  alt?: number;
  block?: string;
  row?: string;
  pile?: string;
  mark?: boolean;
}

/**
 * True when lat/lon are finite WGS-84 coordinates and not uninitialized (0, 0).
 */
export function isValidMissionCoordinate(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(lat === 0 && lon === 0)
  );
}

/**
 * Add a new point to the mission. Returns the same array reference if coordinates are invalid.
 */
export function addMissionWaypoint(
  points: ReadonlyArray<Waypoint>,
  candidate: NewWaypointCandidate,
): Waypoint[] {
  if (!isValidMissionCoordinate(candidate.lat, candidate.lon)) {
    return points as Waypoint[];
  }

  const lastPoint = points.length > 0 ? points[points.length - 1] : undefined;
  const newSn = points.length + 1;
  const newPoint: Waypoint = {
    sn: newSn,
    block: candidate.block || lastPoint?.block || "B1",
    row: candidate.row || lastPoint?.row || "R1",
    pile: candidate.pile || String(newSn),
    lat: candidate.lat,
    lon: candidate.lon,
    alt: candidate.alt ?? lastPoint?.alt ?? 50.0,
    mark: candidate.mark ?? true,
    status: "Pending",
    time: "",
    remark: "",
    distance: undefined,
  };
  return renumber([...points, newPoint]);
}

/**
 * Move an existing point to new coordinates. Returns the SAME array reference
 * when the index is invalid, coordinates are invalid, or coordinates did not
 * change, so callers can detect a no-op with `===`.
 */
export function moveMissionWaypoint(
  points: ReadonlyArray<Waypoint>,
  index: number,
  candidate: { lat: number; lon: number },
): Waypoint[] {
  if (!Number.isInteger(index) || index < 0 || index >= points.length) {
    return points as Waypoint[];
  }
  if (!isValidMissionCoordinate(candidate.lat, candidate.lon)) {
    return points as Waypoint[];
  }
  const existing = points[index];
  if (existing.lat === candidate.lat && existing.lon === candidate.lon) {
    return points as Waypoint[];
  }
  return renumber(
    points.map((point, i) =>
      i === index ? { ...point, lat: candidate.lat, lon: candidate.lon } : point,
    ),
  );
}

/**
 * Remove one point. Returns the SAME array reference when the removal is not
 * allowed (bad index, or it would leave fewer than MIN_MISSION_POINTS), so
 * callers can detect a no-op with `===`.
 */
export function removeMissionWaypoint(
  points: Waypoint[],
  index: number,
): Waypoint[] {
  if (!Number.isInteger(index) || index < 0 || index >= points.length) {
    return points;
  }
  if (points.length <= MIN_MISSION_POINTS) {
    return points;
  }
  return renumber(points.filter((_, i) => i !== index));
}

/** True when two lists describe the same route (same points, same order). */
export function sameMissionRoute(
  a: ReadonlyArray<Pick<Waypoint, "lat" | "lon">>,
  b: ReadonlyArray<Pick<Waypoint, "lat" | "lon">>,
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].lat !== b[i].lat || a[i].lon !== b[i].lon) return false;
  }
  return true;
}
