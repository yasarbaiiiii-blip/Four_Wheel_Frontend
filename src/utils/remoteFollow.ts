/**
 * Pure geometry & GeoJSON helpers for drag-to-follow (`remote_follow`) on the map.
 */

export const REMOTE_FOLLOW_INTERVAL_MS = 80; // 12.5 Hz (within 50-100 ms contract)
export const REMOTE_FOLLOW_MAX_DISTANCE_M = 15;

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
