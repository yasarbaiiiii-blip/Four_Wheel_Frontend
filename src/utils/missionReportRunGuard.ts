/**
 * True when a canonical report reflects a prior terminal/resolved run rather
 * than a freshly loaded READY (all-PENDING) mission.
 */
export function isPriorTerminalReport(
  report:
    | {
        lifecycle?: string | null;
        state?: string | null;
        summary?: { resolved_points?: number | null } | null;
      }
    | null
    | undefined,
): boolean {
  if (!report) return false;
  const lifecycle = String(report.lifecycle ?? "").trim().toUpperCase();
  const state = String(report.state ?? "").trim().toUpperCase();
  const resolved = Number(report.summary?.resolved_points ?? 0);
  return (
    lifecycle === "TERMINAL" ||
    state === "COMPLETED" ||
    state === "STOPPED" ||
    (Number.isFinite(resolved) && resolved > 0)
  );
}

/**
 * After Start, ignore the previous run's canonical Mission Report so
 * terminal rows from the last complete cannot paint as the new run.
 */

export function shouldAcceptCanonicalReport(input: {
  incomingRunId: string | null | undefined;
  staleRunId: string | null | undefined;
  holdingForNewRun: boolean;
}): boolean {
  const incoming =
    typeof input.incomingRunId === "string" && input.incomingRunId.trim()
      ? input.incomingRunId.trim()
      : null;
  const stale =
    typeof input.staleRunId === "string" && input.staleRunId.trim()
      ? input.staleRunId.trim()
      : null;

  if (!input.holdingForNewRun) {
    return true;
  }

  if (stale && incoming === stale) {
    return false;
  }

  if (incoming && incoming !== stale) {
    return true;
  }

  return false;
}
