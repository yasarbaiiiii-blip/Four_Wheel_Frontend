jest.mock("react-native", () => ({
  Platform: { OS: "android" },
}));

jest.mock("../beaconListener", () => {
  const rovers = new Map<string, any>();
  return {
    __esModule: true,
    default: {
      updateHttpStatus: jest.fn((roverId: string, online: boolean) => {
        const rover = rovers.get(roverId);
        if (rover) {
          rover.online = online;
        }
      }),
      getDiscoveredRovers: jest.fn(() => Array.from(rovers.values())),
      addOrUpdateRover: jest.fn((rover: any) => {
        rovers.set(rover.roverId, rover);
      }),
    },
  };
});

jest.mock("../../utils/backendStorage", () => ({
  loadKnownRovers: jest.fn(async () => []),
  rememberRover: jest.fn(async () => undefined),
}));

import beaconListener, { DiscoveredRover } from "../beaconListener";
import {
  HEALTH_INTERVAL_MS,
  MAX_FAILURES,
  applyHealthResult,
  resetPresenceState,
  shouldCheckRover,
} from "../roverPresence";

function makeRover(overrides?: Partial<DiscoveredRover>): DiscoveredRover {
  return {
    roverId: "dyx-4wd-001",
    roverName: "DYX 4WD Rover",
    ip: "192.168.5.101",
    port: 5001,
    url: "http://192.168.5.101:5001",
    version: "3.0.0",
    uptime: 100,
    lastBeaconSeen: Date.now(),
    online: true,
    ...overrides,
  };
}

describe("roverPresence throttling and loop guard", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2027-01-02T08:00:00.000Z"));
    resetPresenceState();
    jest.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it("does not re-check a failing rover within HEALTH_INTERVAL_MS", async () => {
    global.fetch = jest.fn(async () => {
      throw new Error("Network request failed");
    }) as any;

    const rover = makeRover();
    expect(shouldCheckRover(rover.roverId)).toBe(true);

    const first = await applyHealthResult(rover);
    expect(first).toBe(false);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(shouldCheckRover(rover.roverId)).toBe(false);

    // Calling again immediately (e.g. from beaconListener.emit) must not fetch
    await applyHealthResult(rover);
    await applyHealthResult(rover);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // After HEALTH_INTERVAL_MS, next check runs normally
    jest.advanceTimersByTime(HEALTH_INTERVAL_MS);
    expect(shouldCheckRover(rover.roverId)).toBe(true);
    await applyHealthResult(rover);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("marks rover offline after MAX_FAILURES without looping", async () => {
    global.fetch = jest.fn(async () => {
      throw new Error("Network request failed");
    }) as any;

    const rover = makeRover();
    for (let i = 0; i < MAX_FAILURES; i += 1) {
      await applyHealthResult(rover);
      jest.advanceTimersByTime(HEALTH_INTERVAL_MS);
    }

    expect(global.fetch).toHaveBeenCalledTimes(MAX_FAILURES);
    expect(beaconListener.updateHttpStatus).toHaveBeenCalledWith(
      rover.roverId,
      false,
    );
  });

  it("deduplicates concurrent forced refreshes while a check is in flight", async () => {
    let resolveFetch!: (value: any) => void;
    global.fetch = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    ) as any;

    const rover = makeRover();
    const p1 = applyHealthResult(rover, { force: true });
    const p2 = applyHealthResult(rover, { force: true });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    resolveFetch({
      ok: true,
      json: async () => ({
        ok: true,
        service: "rover_backend",
        rover_id: rover.roverId,
        rover_name: rover.roverName,
        version: "3.0.0",
      }),
    });

    await Promise.all([p1, p2]);
    expect(beaconListener.updateHttpStatus).toHaveBeenCalledWith(
      rover.roverId,
      true,
    );
  });

  it("accepts backend health response with service=rover_backend", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        success: true,
        ok: true,
        service: "rover_backend",
        rover_id: "dyx-4wd-001",
        rover_name: "DYX 4WD Rover",
        version: "3.0.0",
      }),
    })) as any;

    const rover = makeRover({ online: false });
    const ok = await applyHealthResult(rover);
    expect(ok).toBe(true);
    expect(beaconListener.updateHttpStatus).toHaveBeenCalledWith(
      "dyx-4wd-001",
      true,
    );
  });
});
