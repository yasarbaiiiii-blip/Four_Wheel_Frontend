import {
  getRppRetryStatusLabel,
  isMissionIdleState,
} from "../rppControlModeLabel";

describe("getRppRetryStatusLabel", () => {
  it("maps each RETRY_* mode to operator-friendly status text", () => {
    expect(getRppRetryStatusLabel("RETRY_DECIDE")).toBe("Checking accuracy…");
    expect(getRppRetryStatusLabel("RETRY_REVERSE")).toBe(
      "Reversing to retry the point…",
    );
    expect(getRppRetryStatusLabel("RETRY_PIVOT")).toBe("Aligning…");
    expect(getRppRetryStatusLabel("RETRY_DRIVE")).toBe("Re-marking the point…");
  });

  it("normalizes case/whitespace and returns null for non-retry modes", () => {
    expect(getRppRetryStatusLabel(" retry_decide ")).toBe("Checking accuracy…");
    expect(getRppRetryStatusLabel("FOLLOW_PATH")).toBeNull();
    expect(getRppRetryStatusLabel("")).toBeNull();
    expect(getRppRetryStatusLabel(null)).toBeNull();
    expect(getRppRetryStatusLabel(undefined)).toBeNull();
  });
});

describe("isMissionIdleState", () => {
  it("allows config changes only when mission is idle", () => {
    expect(isMissionIdleState("EMPTY")).toBe(true);
    expect(isMissionIdleState("READY")).toBe(true);
    expect(isMissionIdleState("COMPLETED")).toBe(true);
    expect(isMissionIdleState("STOPPED")).toBe(true);
    expect(isMissionIdleState("RUNNING")).toBe(false);
    expect(isMissionIdleState("PAUSED")).toBe(false);
    expect(isMissionIdleState("WAITING_FOR_NEXT")).toBe(false);
    expect(isMissionIdleState("STARTING")).toBe(false);
  });
});
