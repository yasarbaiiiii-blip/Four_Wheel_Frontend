/**
 * Pure geometry & GeoJSON helpers for drag-to-follow (`remote_follow`) on the map.
 */

export const REMOTE_FOLLOW_INTERVAL_MS = 80; // 12.5 Hz (within 50-100 ms contract)
export const REMOTE_FOLLOW_MAX_DISTANCE_M = 15;
export const REMOTE_FOLLOW_MIN_DRAW_DISTANCE_M = 2.0;
export const REMOTE_FOLLOW_SAMPLE_STEP_M = 0.2;
export const REMOTE_FOLLOW_LOOKAHEAD_M = 0.9;

export interface GeoCoord {
  latitude: number;
  longitude: number;
}

/** WGS84 spherical distance in meters between two coordinates. */
export function haversineDistanceMeters(a: GeoCoord, b: GeoCoord): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthR = 6371000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * earthR * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

/** True when a dragged icon position is within valid WGS84 bounds. */
export function isValidGeoCoord(coord: GeoCoord | null | undefined): coord is GeoCoord {
  if (!coord) return false;
  return (
    typeof coord.latitude === "number" &&
    typeof coord.longitude === "number" &&
    Number.isFinite(coord.latitude) &&
    Number.isFinite(coord.longitude) &&
    coord.latitude >= -90 &&
    coord.latitude <= 90 &&
    coord.longitude >= -180 &&
    coord.longitude <= 180 &&
    !(coord.latitude === 0 && coord.longitude === 0)
  );
}

/** Builds a LineString GeoJSON FeatureCollection connecting real rover -> dragged icon. */
export function buildRemoteFollowTetherGeoJson(
  rover: GeoCoord | null | undefined,
  target: GeoCoord | null | undefined,
) {
  if (!isValidGeoCoord(rover) || !isValidGeoCoord(target)) {
    return null;
  }
  const distanceM = haversineDistanceMeters(rover, target);
  const outOfRange = distanceM > REMOTE_FOLLOW_MAX_DISTANCE_M;
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        properties: {
          distance_m: Number(distanceM.toFixed(1)),
          threshold_met: 1,
          out_of_range: outOfRange ? 1 : 0,
        },
        geometry: {
          type: "LineString" as const,
          coordinates: [
            [rover.longitude, rover.latitude],
            [target.longitude, target.latitude],
          ],
        },
      },
    ],
  };
}

/** Total polyline arc length in meters. */
export function polylineLengthMeters(points: readonly GeoCoord[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += haversineDistanceMeters(points[i - 1], points[i]);
  }
  return total;
}

/** Appends `next` only when valid and at least `minStepM` from the previous vertex. */
export function appendPolylineSample(
  points: readonly GeoCoord[],
  next: GeoCoord,
  minStepM = REMOTE_FOLLOW_SAMPLE_STEP_M,
): GeoCoord[] {
  if (!isValidGeoCoord(next)) return [...points];
  if (points.length === 0) return [next];
  const last = points[points.length - 1];
  if (haversineDistanceMeters(last, next) < minStepM) {
    return points as GeoCoord[];
  }
  return [...points, next];
}

/** Interpolates the coordinate along `points` at `distanceM` from the start. */
export function samplePolylineAtMeters(
  points: readonly GeoCoord[],
  distanceM: number,
): GeoCoord | null {
  if (points.length === 0) return null;
  if (points.length === 1 || distanceM <= 0) return points[0];
  let traversed = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const seg = haversineDistanceMeters(a, b);
    if (seg <= 1e-6) continue;
    if (traversed + seg >= distanceM) {
      const t = Math.max(0, Math.min(1, (distanceM - traversed) / seg));
      return {
        latitude: a.latitude + (b.latitude - a.latitude) * t,
        longitude: a.longitude + (b.longitude - a.longitude) * t,
      };
    }
    traversed += seg;
  }
  return points[points.length - 1];
}

/**
 * Projects `rover` onto `points` (never moving backwards before `minProgressM`)
 * to return the rover's monotonic progress along the drawn polyline in meters.
 */
export function computePolylineProgressMeters(
  points: readonly GeoCoord[],
  rover: GeoCoord,
  minProgressM = 0,
): number {
  if (points.length < 2 || !isValidGeoCoord(rover)) return Math.max(0, minProgressM);

  const refLatRad = (points[0].latitude * Math.PI) / 180;
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * Math.max(0.05, Math.cos(refLatRad));
  const toXY = (c: GeoCoord) => ({
    x: (c.longitude - points[0].longitude) * mPerDegLon,
    y: (c.latitude - points[0].latitude) * mPerDegLat,
  });

  const rp = toXY(rover);
  let traversed = 0;
  let bestDistSq = Infinity;
  let bestAlongM = Math.max(0, minProgressM);

  for (let i = 1; i < points.length; i += 1) {
    const a = toXY(points[i - 1]);
    const b = toXY(points[i]);
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const segLen = Math.hypot(vx, vy);
    if (segLen <= 1e-6) continue;

    const segEndM = traversed + segLen;
    if (segEndM >= minProgressM) {
      const wx = rp.x - a.x;
      const wy = rp.y - a.y;
      const tRaw = (wx * vx + wy * vy) / (segLen * segLen);
      const tMin = traversed < minProgressM ? (minProgressM - traversed) / segLen : 0;
      const t = Math.max(tMin, Math.min(1, tRaw));
      const px = a.x + vx * t;
      const py = a.y + vy * t;
      const distSq = (rp.x - px) ** 2 + (rp.y - py) ** 2;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestAlongM = traversed + segLen * t;
      }
    }
    traversed = segEndM;
  }

  return Math.max(minProgressM, Math.min(traversed, bestAlongM));
}

/**
 * Computes the next `remote_follow` target along the user-drawn polyline.
 * Keeps the emitted target on the drawn polyline ahead of the rover (capped
 * within `REMOTE_FOLLOW_MAX_DISTANCE_M` of the rover when pose is known).
 */
export function nextLineFollowTarget(
  points: readonly GeoCoord[],
  rover: GeoCoord | null | undefined,
  lastProgressM = 0,
  lookaheadM = REMOTE_FOLLOW_LOOKAHEAD_M,
): { target: GeoCoord; progressM: number } | null {
  if (points.length === 0) return null;
  if (points.length === 1) return { target: points[0], progressM: 0 };

  const totalM = polylineLengthMeters(points);
  const hasRover = isValidGeoCoord(rover);
  const progressM = hasRover
    ? computePolylineProgressMeters(points, rover, lastProgressM)
    : Math.min(totalM, Math.max(0, lastProgressM));

  let desiredDist = Math.min(totalM, progressM + lookaheadM);
  let target = samplePolylineAtMeters(points, desiredDist) ?? points[points.length - 1];

  // Ensure emitted target never exceeds backend max_distance_m from current rover pose.
  if (hasRover) {
    const safeLimitM = REMOTE_FOLLOW_MAX_DISTANCE_M - 0.5;
    if (haversineDistanceMeters(rover, target) > safeLimitM) {
      let lo = progressM;
      let hi = desiredDist;
      for (let iter = 0; iter < 8; iter += 1) {
        const mid = 0.5 * (lo + hi);
        const probe = samplePolylineAtMeters(points, mid);
        if (probe && haversineDistanceMeters(rover, probe) <= safeLimitM) {
          lo = mid;
          target = probe;
        } else {
          hi = mid;
        }
      }
      desiredDist = lo;
    }
  }

  return { target, progressM };
}

/** Builds a LineString GeoJSON FeatureCollection for the user-drawn remote path. */
export function buildRemoteFollowPathGeoJson(
  points: readonly GeoCoord[],
  minDistanceM = REMOTE_FOLLOW_MIN_DRAW_DISTANCE_M,
  rover?: GeoCoord | null,
) {
  const validPoints = points.filter((p) => isValidGeoCoord(p));
  if (validPoints.length < 2) return null;
  const distanceM = polylineLengthMeters(validPoints);
  const thresholdMet = distanceM >= minDistanceM;
  const lastPoint = validPoints[validPoints.length - 1];
  const outOfRange =
    isValidGeoCoord(rover) &&
    haversineDistanceMeters(rover, lastPoint) > REMOTE_FOLLOW_MAX_DISTANCE_M * 3;
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        properties: {
          distance_m: Number(distanceM.toFixed(1)),
          threshold_met: thresholdMet ? 1 : 0,
          out_of_range: outOfRange ? 1 : 0,
        },
        geometry: {
          type: "LineString" as const,
          coordinates: validPoints.map((p) => [p.longitude, p.latitude]),
        },
      },
    ],
  };
}
