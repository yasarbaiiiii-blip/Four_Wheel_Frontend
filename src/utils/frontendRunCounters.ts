import type { ReportStatusEntry, ReportTiming } from "./exportHelpers";

export interface CounterPointTarget {
  sn?: number | null;
  sequence?: number | null;
}

export interface CounterWaypointLike {
  sn?: number | null;
}

export interface CounterFailDecisionLike {
  point_id?: string | null;
}

export interface FrontendRunCounters {
  pauseCount: number;
  pauseReasons: string[];
  retryCount: number;
  rcUsedCount: number;
  pointRetriesBySn: Record<number, number>;
  pointRetriesBySequence: Record<number, number>;
  pointRcBySn: Record<number, boolean>;
  pointRcBySequence: Record<number, boolean>;
}

/** Create a zeroed set of per-run frontend button-click counters. */
export function createEmptyFrontendRunCounters(): FrontendRunCounters {
  return {
    pauseCount: 0,
    pauseReasons: [],
    retryCount: 0,
    rcUsedCount: 0,
    pointRetriesBySn: {},
    pointRetriesBySequence: {},
    pointRcBySn: {},
    pointRcBySequence: {},
  };
}

function parsePointSequenceFromId(pointId: unknown): number | null {
  if (typeof pointId !== "string") return null;
  const match = pointId.trim().match(/(\d+)$/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** Resolve active waypoint `sn` and 1-based `sequence` for attributing retry/RC clicks. */
export function resolveCounterPointTarget(params: {
  activeIndex: number | null;
  waypoints: readonly CounterWaypointLike[];
  activeFailDecision?: CounterFailDecisionLike | null;
  backendActivePointId?: unknown;
}): CounterPointTarget {
  const { activeIndex, waypoints, activeFailDecision, backendActivePointId } = params;
  if (typeof activeIndex === "number" && Number.isInteger(activeIndex) && activeIndex >= 0) {
    const wp = waypoints[activeIndex];
    const sequence = activeIndex + 1;
    return {
      sn: isPositiveInt(wp?.sn) ? wp.sn : sequence,
      sequence,
    };
  }

  const parsedSeq =
    parsePointSequenceFromId(activeFailDecision?.point_id) ??
    parsePointSequenceFromId(backendActivePointId);
  if (parsedSeq !== null) {
    const wp = waypoints[parsedSeq - 1];
    return {
      sn: isPositiveInt(wp?.sn) ? wp.sn : parsedSeq,
      sequence: parsedSeq,
    };
  }

  return {};
}

/** Record an operator Pause button click for the active run. */
export function recordPauseClick(
  counters: FrontendRunCounters,
  reason = "Operator Pause",
): FrontendRunCounters {
  const cleanReason = reason.trim() || "Operator Pause";
  return {
    ...counters,
    pauseCount: counters.pauseCount + 1,
    pauseReasons: [...counters.pauseReasons, cleanReason],
  };
}

/** Record a Retry click on the active/failed point for the active run. */
export function recordRetryClick(
  counters: FrontendRunCounters,
  target: CounterPointTarget = {},
): FrontendRunCounters {
  const nextBySn = { ...counters.pointRetriesBySn };
  const nextBySeq = { ...counters.pointRetriesBySequence };
  if (isPositiveInt(target.sn)) {
    nextBySn[target.sn] = (nextBySn[target.sn] ?? 0) + 1;
  }
  if (isPositiveInt(target.sequence)) {
    nextBySeq[target.sequence] = (nextBySeq[target.sequence] ?? 0) + 1;
  }
  return {
    ...counters,
    retryCount: counters.retryCount + 1,
    pointRetriesBySn: nextBySn,
    pointRetriesBySequence: nextBySeq,
  };
}

/** Record an RC activation click (e.g. turning Remote ON or clicking PAUSE RC). */
export function recordRcClick(
  counters: FrontendRunCounters,
  target: CounterPointTarget = {},
): FrontendRunCounters {
  const nextBySn = { ...counters.pointRcBySn };
  const nextBySeq = { ...counters.pointRcBySequence };
  if (isPositiveInt(target.sn)) {
    nextBySn[target.sn] = true;
  }
  if (isPositiveInt(target.sequence)) {
    nextBySeq[target.sequence] = true;
  }
  return {
    ...counters,
    rcUsedCount: counters.rcUsedCount + 1,
    pointRcBySn: nextBySn,
    pointRcBySequence: nextBySeq,
  };
}

/** Read frontend retry count and RC flag for one waypoint row. */
export function getFrontendPointCounterOverlay(
  counters: FrontendRunCounters,
  sn: number,
  sequence?: number | null,
): { retryCount?: number; rcUsed?: boolean } {
  const retryBySn = isPositiveInt(sn) ? (counters.pointRetriesBySn[sn] ?? 0) : 0;
  const retryBySeq = isPositiveInt(sequence)
    ? (counters.pointRetriesBySequence[sequence] ?? 0)
    : 0;
  const retryCount = Math.max(retryBySn, retryBySeq);

  const rcBySn = isPositiveInt(sn) && counters.pointRcBySn[sn] === true;
  const rcBySeq = isPositiveInt(sequence) && counters.pointRcBySequence[sequence] === true;
  const rcUsed = rcBySn || rcBySeq;

  return {
    ...(retryCount > 0 ? { retryCount } : {}),
    ...(rcUsed ? { rcUsed: true } : {}),
  };
}

/** Merge frontend per-point retry/RC overlays into a canonical export statusMap. */
export function mergeFrontendCountersIntoStatusMap<T extends ReportStatusEntry>(
  statusMap: Record<number, T>,
  counters: FrontendRunCounters,
  waypoints: readonly CounterWaypointLike[] = [],
  keyBy: "sequence" | "sn" = "sequence",
): Record<number, T & { retryCount?: number; rcUsed?: boolean }> {
  const seqToSn = new Map<number, number>();
  const snToSeq = new Map<number, number>();
  waypoints.forEach((wp, idx) => {
    const seq = idx + 1;
    if (isPositiveInt(wp.sn)) {
      seqToSn.set(seq, wp.sn);
      snToSeq.set(wp.sn, seq);
    }
  });

  let changed = false;
  const next: Record<number, T> = { ...statusMap };

  for (const rawKey of Object.keys(next)) {
    const numericKey = Number(rawKey);
    if (!isPositiveInt(numericKey)) continue;
    const row = next[numericKey];
    const sn = keyBy === "sn" ? numericKey : (seqToSn.get(numericKey) ?? numericKey);
    const seq = keyBy === "sequence" ? numericKey : (snToSeq.get(numericKey) ?? numericKey);
    const overlay = getFrontendPointCounterOverlay(counters, sn, seq);
    if (overlay.retryCount === undefined && overlay.rcUsed === undefined) continue;

    const existingRetries =
      typeof row?.retryCount === "number" && Number.isFinite(row.retryCount)
        ? row.retryCount
        : 0;
    const mergedRetries = Math.max(existingRetries, overlay.retryCount ?? 0);
    const mergedRc = row?.rcUsed === true || overlay.rcUsed === true;

    if (
      mergedRetries !== existingRetries ||
      mergedRc !== (row?.rcUsed === true)
    ) {
      changed = true;
      next[numericKey] = {
        ...row,
        ...(mergedRetries > 0 ? { retryCount: mergedRetries } : {}),
        ...(mergedRc ? { rcUsed: true } : {}),
      };
    }
  }

  return changed ? next : statusMap;
}

/** Merge backend ReportTiming with frontend click counters without double-counting. */
export function mergeFrontendCountersIntoTiming(
  base: ReportTiming,
  counters: FrontendRunCounters,
): ReportTiming {
  const basePauseCount =
    typeof base.pauseCount === "number" && Number.isFinite(base.pauseCount)
      ? Math.max(0, Math.round(base.pauseCount))
      : 0;
  const pauseCount = Math.max(basePauseCount, counters.pauseCount);

  const baseReasons = Array.isArray(base.pauseReasons)
    ? base.pauseReasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
    : [];
  let pauseReasons: string[] | null = null;
  if (pauseCount > 0) {
    if (baseReasons.length >= pauseCount) {
      pauseReasons = baseReasons;
    } else if (baseReasons.length > 0) {
      const extra = counters.pauseReasons.slice(0, pauseCount - baseReasons.length);
      pauseReasons = [...baseReasons, ...extra];
    } else if (counters.pauseReasons.length > 0) {
      pauseReasons = counters.pauseReasons.slice(0, pauseCount);
    }
  }

  const baseRetryCount =
    typeof base.retryCount === "number" && Number.isFinite(base.retryCount)
      ? Math.max(0, Math.round(base.retryCount))
      : 0;
  const retryCount = Math.max(baseRetryCount, counters.retryCount);

  const baseRcCount =
    typeof base.rcUsedCount === "number" && Number.isFinite(base.rcUsedCount)
      ? Math.max(0, Math.round(base.rcUsedCount))
      : 0;
  const rcUsedCount = Math.max(baseRcCount, counters.rcUsedCount);
  const rcUsed = base.rcUsed === true || rcUsedCount > 0;

  return {
    ...base,
    retryEnabled: base.retryEnabled ?? (retryCount > 0 ? true : null),
    retryCount,
    pauseCount,
    pauseReasons,
    rcUsed,
    rcUsedCount,
  };
}
