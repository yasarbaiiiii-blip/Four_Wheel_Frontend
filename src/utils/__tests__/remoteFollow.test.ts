import {
  REMOTE_FOLLOW_INTERVAL_MS,
  REMOTE_FOLLOW_MAX_DISTANCE_M,
  buildRemoteFollowTetherGeoJson,
  haversineDistanceMeters,
  isValidGeoCoord,
} from "../remoteFollow";
import { formatMissionClock } from "../missionProgressMetrics";

describe("formatMissionClock (mission_time_s)", () => {
  it("returns null when mission_time_s is absent or invalid", () => {
    expect(formatMissionClock(null)).toBeNull();
    expect(formatMissionClock(undefined)).toBeNull();
    expect(formatMissionClock(Number.NaN)).toBeNull();
    expect(formatMissionClock(-1)).toBeNull();
  });

  it("floors fractional seconds and switches cleanly from MM:SS to H:MM:SS", () => {
    expect(formatMissionClock(0)).toBe("00:00");
    expect(formatMissionClock(135.9)).toBe("02:15");
    expect(formatMissionClock(150.1)).toBe("02:30");
    expect(formatMissionClock(3661.8)).toBe("1:01:01");
  });
});

describe("remoteFollow geometry and tether GeoJSON", () => {
  it("computes WGS84 distance and flags targets beyond 15 m", () => {
    const rover = { latitude: 13.0720612, longitude: 80.2619641 };
    const near = { latitude: 13.07209, longitude: 80.2619641 }; // ~3.2 m north
    const far = { latitude: 13.07226, longitude: 80.2619641 };  // ~22 m north

    expect(REMOTE_FOLLOW_INTERVAL_MS).toBe(80);
    expect(haversineDistanceMeters(rover, near)).toBeLessThan(REMOTE_FOLLOW_MAX_DISTANCE_M);
    expect(haversineDistanceMeters(rover, far)).toBeGreaterThan(REMOTE_FOLLOW_MAX_DISTANCE_M);

    const nearGeo = buildRemoteFollowTetherGeoJson(rover, near);
    expect(nearGeo?.features[0].properties.out_of_range).toBe(0);

    const farGeo = buildRemoteFollowTetherGeoJson(rover, far);
    expect(farGeo?.features[0].properties.out_of_range).toBe(1);
    expect(isValidGeoCoord({ latitude: 0, longitude: 0 })).toBe(false);
  });
});
