import {
  REMOTE_FOLLOW_INTERVAL_MS,
  REMOTE_FOLLOW_MAX_DISTANCE_M,
  REMOTE_FOLLOW_MIN_DRAW_DISTANCE_M,
  appendPolylineSample,
  buildRemoteFollowPathGeoJson,
  buildRemoteFollowTetherGeoJson,
  computePolylineProgressMeters,
  haversineDistanceMeters,
  isValidGeoCoord,
  nextLineFollowTarget,
  polylineLengthMeters,
  samplePolylineAtMeters,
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

  it("samples drawn polylines, computes threshold, and steps along the line", () => {
    const start = { latitude: 13.07200, longitude: 80.26190 };
    const mid1 = { latitude: 13.072009, longitude: 80.26190 }; // ~1.0 m north
    const mid2 = { latitude: 13.072027, longitude: 80.26190 }; // ~3.0 m north
    const turn = { latitude: 13.072027, longitude: 80.261928 }; // ~3.0 m east from mid2

    let pts = appendPolylineSample([], start);
    pts = appendPolylineSample(pts, { latitude: 13.0720005, longitude: 80.26190 }); // < 0.2m jitter ignored
    expect(pts).toHaveLength(1);

    pts = appendPolylineSample(pts, mid1);
    expect(polylineLengthMeters(pts)).toBeLessThan(REMOTE_FOLLOW_MIN_DRAW_DISTANCE_M);
    expect(buildRemoteFollowPathGeoJson(pts)?.features[0].properties.threshold_met).toBe(0);

    pts = appendPolylineSample(pts, mid2);
    pts = appendPolylineSample(pts, turn);
    const totalLen = polylineLengthMeters(pts);
    expect(totalLen).toBeGreaterThan(5.0);
    expect(buildRemoteFollowPathGeoJson(pts)?.features[0].properties.threshold_met).toBe(1);

    const sampled = samplePolylineAtMeters(pts, 1.5);
    expect(sampled).not.toBeNull();
    expect(sampled!.longitude).toBeCloseTo(start.longitude, 6);

    const progress = computePolylineProgressMeters(pts, {
      latitude: 13.072018,
      longitude: 80.26190,
    });
    expect(progress).toBeGreaterThan(1.8);
    expect(progress).toBeLessThan(2.3);

    const step = nextLineFollowTarget(pts, { latitude: 13.072018, longitude: 80.26190 }, progress, 0.8);
    expect(step).not.toBeNull();
    expect(step!.target.latitude).toBeGreaterThan(13.072018);
    expect(step!.target.longitude).toBeCloseTo(80.26190, 5);
  });
});
