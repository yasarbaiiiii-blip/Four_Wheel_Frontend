import {
  isPriorTerminalReport,
  shouldAcceptCanonicalReport,
} from "../missionReportRunGuard";

describe("shouldAcceptCanonicalReport", () => {
  test("accepts reports when not holding for a new run", () => {
    expect(
      shouldAcceptCanonicalReport({
        incomingRunId: "run-1",
        staleRunId: "run-1",
        holdingForNewRun: false,
      }),
    ).toBe(true);
  });

  test("rejects the finished run id after Start", () => {
    expect(
      shouldAcceptCanonicalReport({
        incomingRunId: "run-1",
        staleRunId: "run-1",
        holdingForNewRun: true,
      }),
    ).toBe(false);
  });

  test("accepts a new run id and clears the hold", () => {
    expect(
      shouldAcceptCanonicalReport({
        incomingRunId: "run-2",
        staleRunId: "run-1",
        holdingForNewRun: true,
      }),
    ).toBe(true);
  });

  test("rejects a null run id while holding so old COMPLETED rows cannot return", () => {
    expect(
      shouldAcceptCanonicalReport({
        incomingRunId: null,
        staleRunId: "run-1",
        holdingForNewRun: true,
      }),
    ).toBe(false);
  });
});

describe("isPriorTerminalReport", () => {
  test("returns false for a newly loaded READY report with no resolved points", () => {
    expect(
      isPriorTerminalReport({
        lifecycle: "LIVE",
        state: "READY",
        summary: { resolved_points: 0 },
      }),
    ).toBe(false);
  });

  test("returns true for terminal or partially resolved reports", () => {
    expect(
      isPriorTerminalReport({
        lifecycle: "TERMINAL",
        state: "COMPLETED",
        summary: { resolved_points: 0 },
      }),
    ).toBe(true);
    expect(
      isPriorTerminalReport({
        lifecycle: "LIVE",
        state: "RUNNING",
        summary: { resolved_points: 2 },
      }),
    ).toBe(true);
  });
});
