import { buildMissionReportModel, type ReportStatusEntry } from "../exportHelpers";
import { shareUnchangedRows } from "../markingPointTableRows";
import {
  createEmptyFrontendRunCounters,
  getFrontendPointCounterOverlay,
  mergeFrontendCountersIntoStatusMap,
  mergeFrontendCountersIntoTiming,
  recordPauseClick,
  recordRcClick,
  recordRetryClick,
  resolveCounterPointTarget,
} from "../frontendRunCounters";

const WAYPOINTS = [
  { sn: 1, lat: 12.97, lon: 80.22 },
  { sn: 2, lat: 12.9701, lon: 80.2201 },
  { sn: 5, lat: 12.9702, lon: 80.2202 },
];

describe("frontendRunCounters", () => {
  it("starts zeroed and increments pause, retry, and RC counts on clicks", () => {
    let counters = createEmptyFrontendRunCounters();
    expect(counters.pauseCount).toBe(0);
    expect(counters.retryCount).toBe(0);
    expect(counters.rcUsedCount).toBe(0);

    const target2 = resolveCounterPointTarget({
      activeIndex: 1,
      waypoints: WAYPOINTS,
    });
    const target3 = resolveCounterPointTarget({
      activeIndex: null,
      waypoints: WAYPOINTS,
      backendActivePointId: "P0003",
    });
    expect(target2).toEqual({ sn: 2, sequence: 2 });
    expect(target3).toEqual({ sn: 5, sequence: 3 });

    counters = recordPauseClick(counters);
    counters = recordPauseClick(counters);
    counters = recordRetryClick(counters, target2);
    counters = recordRetryClick(counters, target2);
    counters = recordRcClick(counters, target3);

    expect(counters.pauseCount).toBe(2);
    expect(counters.pauseReasons).toEqual(["Operator Pause", "Operator Pause"]);
    expect(counters.retryCount).toBe(2);
    expect(counters.rcUsedCount).toBe(1);
    expect(getFrontendPointCounterOverlay(counters, 2, 2)).toEqual({
      retryCount: 2,
    });
    expect(getFrontendPointCounterOverlay(counters, 5, 3)).toEqual({
      rcUsed: true,
    });
  });

  it("merges into canonical statusMap and timing without double counting backend values", () => {
    let counters = createEmptyFrontendRunCounters();
    counters = recordPauseClick(counters);
    counters = recordPauseClick(counters);
    counters = recordRetryClick(counters, { sn: 2, sequence: 2 });
    counters = recordRcClick(counters, { sn: 5, sequence: 3 });

    const canonicalRows: Record<number, ReportStatusEntry> = {
      1: { status: "completed", reached: true, marked: true },
      2: { status: "completed", reached: true, marked: true, retryCount: 1 },
      3: { status: "completed", reached: true, marked: true, rcUsed: false },
    };

    const mergedRows = mergeFrontendCountersIntoStatusMap(
      canonicalRows,
      counters,
      WAYPOINTS,
      "sequence",
    );
    expect(mergedRows[2].retryCount).toBe(1);
    expect(mergedRows[3].rcUsed).toBe(true);

    // Export model looks up by wp.sn, so also test sn-keyed fallback statusMap
    const snRows = mergeFrontendCountersIntoStatusMap(
      {
        1: { status: "completed" as const, reached: true, marked: true },
        2: { status: "completed" as const, reached: true, marked: true },
        5: { status: "completed" as const, reached: true, marked: true },
      },
      counters,
      WAYPOINTS,
      "sn",
    );

    const timing = mergeFrontendCountersIntoTiming(
      {
        pauseCount: 1,
        pauseReasons: ["OPERATOR_PAUSE"],
        retryCount: 0,
        rcUsed: false,
        rcUsedCount: 0,
      },
      counters,
    );

    expect(timing.pauseCount).toBe(2);
    expect(timing.pauseReasons).toEqual(["OPERATOR_PAUSE", "Operator Pause"]);
    expect(timing.retryCount).toBe(1);
    expect(timing.retryEnabled).toBe(true);
    expect(timing.rcUsed).toBe(true);
    expect(timing.rcUsedCount).toBe(1);

    const model = buildMissionReportModel({
      waypoints: WAYPOINTS,
      statusMap: snRows,
      missionMode: "auto",
      timing,
    });
    expect(model.stats.pauseCount).toBe(2);
    expect(model.stats.totalRetries).toBe(1);
    expect(model.stats.rcUsed).toBe(true);
    expect(model.stats.rcUsedCount).toBe(1);
  });

  it("resets cleanly to zero on new mission start", () => {
    let counters = createEmptyFrontendRunCounters();
    counters = recordPauseClick(counters);
    counters = recordRetryClick(counters, { sn: 1, sequence: 1 });
    counters = recordRcClick(counters, { sn: 1, sequence: 1 });

    counters = createEmptyFrontendRunCounters();
    const timing = mergeFrontendCountersIntoTiming({}, counters);
    expect(timing.pauseCount).toBe(0);
    expect(timing.pauseReasons).toBeNull();
    expect(timing.retryCount).toBe(0);
    expect(timing.rcUsed).toBe(false);
    expect(timing.rcUsedCount).toBe(0);
  });

  it("invalidates shared table rows when retryCount or rcUsed changes", () => {
    const prev: Record<number, ReportStatusEntry> = {
      1: { status: "completed", reached: true, marked: true },
    };
    const withRetry: Record<number, ReportStatusEntry> = {
      1: { status: "completed", reached: true, marked: true, retryCount: 1 },
    };
    const sharedRetry = shareUnchangedRows(prev, withRetry);
    expect(sharedRetry).not.toBe(prev);
    expect(sharedRetry[1].retryCount).toBe(1);

    const withRc: Record<number, ReportStatusEntry> = {
      1: { status: "completed", reached: true, marked: true, retryCount: 1, rcUsed: true },
    };
    const sharedRc = shareUnchangedRows(sharedRetry, withRc);
    expect(sharedRc).not.toBe(sharedRetry);
    expect(sharedRc[1].rcUsed).toBe(true);
  });
});
