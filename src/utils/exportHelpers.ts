/**
 * Mission report model and PDF / CSV builders.
 *
 * `buildMissionReportModel` turns the waypoint list, the rover's per-point
 * status and the mission timing into the rows and totals every report format
 * shares. The Excel sheet (`missionReportXlsx.ts`), the PDF below and the CSV
 * fallback all read that one model, so they cannot disagree.
 */

import type { RawGnssSurveySnapshot } from '../services/missionApi';
import type { WaypointUiStatus } from '../types/missionWaypointStatus';
import { isErrorWaypointStatus } from '../types/missionWaypointStatus';
import { formatMissionClock } from './missionProgressMetrics';
import {
  GNSS_LIMITS_MM,
  GNSS_RATINGS,
  GNSS_RATING_ORDER,
  GNSS_RATING_RANGE,
  gnssRating,
  roundGnssMm,
  type GnssRating,
  type GnssRatingKey,
} from './gnssAccuracyTier';
import { getStatusPresentation } from './missionStatusPresentation';
import {
  NO_TIME,
  formatDateTime,
  formatPointTime,
  formatTotalTime,
  parseReportTime,
} from './reportTimeFormat';

// ── Input types ──────────────────────────────────────────────────────────────

export interface ReportWaypoint {
  sn: number;
  row?: string | number;
  block?: string | number;
  pile?: string | number;
  lat: number;
  lon: number;
}

export interface ReportStatusEntry {
  reached?: boolean;
  marked?: boolean;
  status?: WaypointUiStatus;
  timestamp?: string;
  pile?: string | number;
  rowNo?: string | number;
  /** Frozen raw-GNSS survey snapshot; its radial error is the GNSS accuracy. */
  survey?: RawGnssSurveySnapshot | null;
  position_error_cm?: number;
  retryCount?: number;
  rcUsed?: boolean;
}

export interface ReportTiming {
  /** Mission identifier from backend report or uploaded file. */
  missionId?: string | null;
  /** ISO text from the rover's report (`mission.started_at`). */
  startedAt?: string | null;
  /** ISO text from the rover's report (`mission.completed_at`). */
  finishedAt?: string | null;
  /** Run termination reason: "COMPLETED" | "OPERATOR_STOP" */
  runEnd?: string | null;
  /** Concluding statement / narrative for the mission run */
  statement?: string | null;
  /** Authoritative rover-recorded mission run time in seconds (`report.mission_time_s`). */
  missionTimeSec?: number | null;
  retryEnabled?: boolean | null;
  retryCount?: number | null;
  slopeTiltEnabled?: boolean | null;
  alongTiltEnabled?: boolean | null;
  pauseCount?: number | null;
  pauseReasons?: string[] | null;
  rcUsed?: boolean | null;
  rcUsedCount?: number | null;
}

export type ReportTemplateId =
  | 'classic'
  | 'tilt_diagnostics'
  | 'operations_audit'
  | 'client_handover';

export const REPORT_TEMPLATE_OPTIONS: Array<{
  id: ReportTemplateId;
  shortTitle: string;
  title: string;
  subtitle: string;
}> = [
  {
    id: 'classic',
    shortTitle: '1. Classic / Present',
    title: 'Classic / Present',
    subtitle: 'Data-colored layout + Run Controls + Tilt strip',
  },
  {
    id: 'tilt_diagnostics',
    shortTitle: '2. Tilt Diagnostics',
    title: 'Tilt & Precision Diagnostics',
    subtitle: 'Before vs. After A·C·O matrix + IMU/Motor°',
  },
  {
    id: 'operations_audit',
    shortTitle: '3. Operations Audit',
    title: 'Operations & Intervention Audit',
    subtitle: 'Retries, Pauses & RC event log',
  },
  {
    id: 'client_handover',
    shortTitle: '4. Client Handover',
    title: 'Executive Client Handover',
    subtitle: 'Compliance banner + Row/Block rollup',
  },
];

// ── Model ────────────────────────────────────────────────────────────────────

export type StatusTone = 'good' | 'warn' | 'bad' | 'neutral';

export interface TiltAxesMm {
  alongMm: number | null;
  crossMm: number | null;
  overallMm: number | null;
}

export interface ExportRow {
  n: number;
  row: string;
  block: string;
  pile: string;
  status: string;
  statusTone: StatusTone;
  /** Friendly time the point was marked, or '—'. */
  markedAt: string;
  /** Raw-GNSS radial error in whole mm, or null when not measured. */
  gnssMm: number | null;
  /** Exact 0.1 mm precision overall error when measured. */
  overallExactMm: number | null;
  alongMm: number | null;
  crossMm: number | null;
  rating: GnssRating | null;
  latitude: number;
  longitude: number;
  tiltUsed: boolean;
  tiltSlopeDeg: number | null;
  tiltMotorDeg: number | null;
  beforeTiltMm: number | null;
  beforeTilt: TiltAxesMm | null;
  afterTilt: TiltAxesMm | null;
  retryCount: number;
  rcUsed: boolean;
}

export interface AttentionItem {
  n: number;
  where: string;
  reason: string;
}

export interface MissionStats {
  missionId: string;
  totalPoints: number;
  completedPoints: number;
  pendingPoints: number;
  skippedPoints: number;
  errorPoints: number;
  /** Percent of points completed, one decimal, e.g. "83.3". */
  successRate: string;
  mode: string;
  generatedAt: string;
  startedAt: string;
  finishedAt: string;
  totalMissionTime: string;
  ratingCounts: Record<GnssRatingKey, number>;
  ratedPoints: number;
  averageMm: number | null;
  minOverallMm: number | null;
  maxOverallMm: number | null;
  avgAlongMm: number | null;
  avgCrossMm: number | null;
  tiltedPoints: number;
  tiltEnabled: boolean;
  tiltModeLabel: string;
  avgBeforeTiltMm: number | null;
  avgAfterTiltMm: number | null;
  retryEnabled: boolean | null;
  totalRetries: number;
  pauseCount: number;
  pauseSummary: string;
  rcUsed: boolean;
  rcUsedCount: number;
  attention: AttentionItem[];
}

export interface MissionReportModel {
  rows: ExportRow[];
  stats: MissionStats;
  timing?: ReportTiming | null;
}

const DASH = '—';

function toneForStatus(status: WaypointUiStatus | undefined, label: string): StatusTone {
  if (status && isErrorWaypointStatus(status)) return 'bad';
  switch (label) {
    case 'Completed':
    case 'Marked':
    case 'Mission End':
      return 'good';
    case 'Skipped':
    case 'Reached':
      return 'warn';
    default:
      return 'neutral';
  }
}

function statusLabel(entry: ReportStatusEntry | undefined): string {
  if (entry?.status) return getStatusPresentation(entry.status).exportLabel;
  if (entry?.marked) return 'Marked';
  if (entry?.reached) return 'Reached';
  return 'Pending';
}

function text(value: string | number | undefined | null, fallback = DASH): string {
  if (value === undefined || value === null) return fallback;
  const out = String(value).trim();
  return out === '' || out === '-' ? fallback : out;
}

function finiteMm(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function extractTiltAxes(
  snapshot: RawGnssSurveySnapshot['before_tilt'] | RawGnssSurveySnapshot['after_tilt'],
): TiltAxesMm | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const overall = finiteMm(snapshot.overall_accuracy_mm ?? snapshot.radial_error_mm);
  const along = finiteMm(snapshot.along_track_error_mm);
  const cross = finiteMm(snapshot.cross_track_error_mm);
  if (overall === null && along === null && cross === null) return null;
  return { alongMm: along, crossMm: cross, overallMm: overall };
}

function summarizePauses(count: number, reasons?: string[] | null): string {
  if (!count) return 'No pauses during mission';
  if (!Array.isArray(reasons) || reasons.length === 0) {
    return `${count} pause event${count === 1 ? '' : 's'} recorded`;
  }
  const freq = new Map<string, number>();
  for (const r of reasons) {
    const label = r.replace(/_/g, ' ').trim();
    if (!label) continue;
    freq.set(label, (freq.get(label) ?? 0) + 1);
  }
  if (freq.size === 0) return `${count} pause event${count === 1 ? '' : 's'} recorded`;
  return [...freq.entries()]
    .map(([label, n]) => `${n}× ${label}`)
    .join(' · ');
}

export function buildMissionReportModel(input: {
  waypoints: ReportWaypoint[];
  statusMap: Record<number, ReportStatusEntry>;
  missionMode?: string | null;
  timing?: ReportTiming | null;
  now?: Date;
}): MissionReportModel {
  const { waypoints, statusMap } = input;
  const now = input.now ?? new Date();

  // Mission start / finish: the rover's own times, else the first and last
  // point time we hold. Never invented.
  const pointTimes = waypoints
    .map((wp) => parseReportTime(statusMap[wp.sn]?.timestamp))
    .filter((d): d is Date => d !== null)
    .sort((a, b) => a.getTime() - b.getTime());
  const started =
    parseReportTime(input.timing?.startedAt) ?? pointTimes[0] ?? null;
  const finished =
    parseReportTime(input.timing?.finishedAt) ??
    pointTimes[pointTimes.length - 1] ??
    null;

  const rows: ExportRow[] = waypoints.map((wp, idx) => {
    const entry = statusMap[wp.sn];
    const label = statusLabel(entry);
    const survey = entry?.survey;
    const rawOverall =
      survey && survey.available === true
        ? finiteMm(survey.radial_error_mm)
        : typeof entry?.position_error_cm === 'number' &&
          Number.isFinite(entry.position_error_cm)
          ? entry.position_error_cm * 10
          : null;
    const mm = rawOverall !== null ? roundGnssMm(rawOverall) : null;
    const stamp = parseReportTime(entry?.timestamp);
    const markedAt = stamp
      ? formatPointTime(stamp, started)
      : text(entry?.timestamp);
    const beforeTilt = extractTiltAxes(survey?.before_tilt);
    const afterTilt = extractTiltAxes(survey?.after_tilt);
    const beforeTiltMm =
      beforeTilt?.overallMm !== null && beforeTilt?.overallMm !== undefined
        ? roundGnssMm(beforeTilt.overallMm)
        : null;
    const alongMm =
      survey && survey.available === true
        ? finiteMm(survey.along_track_error_mm ?? afterTilt?.alongMm)
        : afterTilt?.alongMm ?? null;
    const crossMm =
      survey && survey.available === true
        ? finiteMm(survey.cross_track_error_mm ?? afterTilt?.crossMm)
        : afterTilt?.crossMm ?? null;
    const overallExactMm = rawOverall ?? afterTilt?.overallMm ?? null;
    const retryCount =
      typeof entry?.retryCount === 'number' && Number.isFinite(entry.retryCount)
        ? Math.max(0, Math.round(entry.retryCount))
        : 0;
    const rcUsed = entry?.rcUsed === true;
    return {
      n: idx + 1,
      row: text(wp.row ?? entry?.rowNo),
      block: text(wp.block),
      pile: text(wp.pile ?? entry?.pile),
      status: label,
      statusTone: toneForStatus(entry?.status, label),
      markedAt,
      gnssMm: mm,
      overallExactMm,
      alongMm,
      crossMm,
      rating: gnssRating(mm),
      latitude: wp.lat,
      longitude: wp.lon,
      tiltUsed: survey?.tilt_used === true,
      tiltSlopeDeg: finiteMm(survey?.tilt_slope_deg),
      tiltMotorDeg: finiteMm(survey?.tilt_motor_deg),
      beforeTiltMm,
      beforeTilt,
      afterTilt,
      retryCount,
      rcUsed,
    };
  });

  const statuses = waypoints.map((wp) => statusMap[wp.sn]?.status);
  const completedPoints = statuses.filter((s) => s === 'completed').length;
  const skippedPoints = statuses.filter((s) => s === 'skipped').length;
  const errorPoints = statuses.filter((s) => isErrorWaypointStatus(s)).length;
  const pendingPoints = waypoints.filter((wp) => {
    const s = statusMap[wp.sn]?.status;
    return !s || s === 'pending';
  }).length;
  const totalPoints = waypoints.length;

  const ratingCounts: Record<GnssRatingKey, number> = {
    excellent: 0,
    good: 0,
    poor: 0,
    failed: 0,
  };
  let mmSum = 0;
  let rated = 0;
  let minOverallMm: number | null = null;
  let maxOverallMm: number | null = null;
  let alongAbsSum = 0;
  let alongCount = 0;
  let crossAbsSum = 0;
  let crossCount = 0;
  let tiltedPoints = 0;
  let beforeTiltSum = 0;
  let beforeTiltCount = 0;
  let afterTiltSum = 0;
  let afterTiltCount = 0;
  let rowRetrySum = 0;
  let rowRcCount = 0;

  for (const row of rows) {
    if (row.rating && row.gnssMm !== null) {
      ratingCounts[row.rating.key] += 1;
      mmSum += row.gnssMm;
      rated += 1;
      const val = row.overallExactMm ?? row.gnssMm;
      minOverallMm = minOverallMm === null ? val : Math.min(minOverallMm, val);
      maxOverallMm = maxOverallMm === null ? val : Math.max(maxOverallMm, val);
    }
    if (row.alongMm !== null) {
      alongAbsSum += Math.abs(row.alongMm);
      alongCount += 1;
    }
    if (row.crossMm !== null) {
      crossAbsSum += Math.abs(row.crossMm);
      crossCount += 1;
    }
    if (row.tiltUsed) {
      tiltedPoints += 1;
      if (row.beforeTilt?.overallMm !== null && row.beforeTilt?.overallMm !== undefined) {
        beforeTiltSum += row.beforeTilt.overallMm;
        beforeTiltCount += 1;
      }
      const afterOv = row.afterTilt?.overallMm ?? row.overallExactMm;
      if (afterOv !== null && afterOv !== undefined) {
        afterTiltSum += afterOv;
        afterTiltCount += 1;
      }
    }
    rowRetrySum += row.retryCount;
    if (row.rcUsed) rowRcCount += 1;
  }

  const slopeOn = input.timing?.slopeTiltEnabled === true;
  const alongOn = input.timing?.alongTiltEnabled === true;
  const tiltEnabled = slopeOn || alongOn || tiltedPoints > 0;
  const tiltModeLabel = slopeOn
    ? 'SLOPE TILT'
    : alongOn
      ? 'ALONG TILT'
      : tiltedPoints > 0
        ? 'TILT ACTIVE'
        : 'TILT OFF';

  const totalRetries =
    typeof input.timing?.retryCount === 'number' && Number.isFinite(input.timing.retryCount)
      ? Math.max(input.timing.retryCount, rowRetrySum)
      : rowRetrySum;
  const retryEnabled =
    typeof input.timing?.retryEnabled === 'boolean'
      ? input.timing.retryEnabled
      : totalRetries > 0
        ? true
        : null;

  const pauseCount =
    typeof input.timing?.pauseCount === 'number' && Number.isFinite(input.timing.pauseCount)
      ? Math.max(0, Math.round(input.timing.pauseCount))
      : 0;
  const pauseSummary = summarizePauses(pauseCount, input.timing?.pauseReasons);

  const rcUsedCount =
    typeof input.timing?.rcUsedCount === 'number' && Number.isFinite(input.timing.rcUsedCount)
      ? Math.max(input.timing.rcUsedCount, rowRcCount)
      : rowRcCount;
  const rcUsed = input.timing?.rcUsed === true || rcUsedCount > 0;

  const attention: AttentionItem[] = [];
  for (const row of rows) {
    const where = `Row ${row.row}, Block ${row.block}, Pile ${row.pile}`;
    if (row.statusTone === 'bad') {
      attention.push({ n: row.n, where, reason: row.status });
    } else if (row.status === 'Skipped') {
      attention.push({ n: row.n, where, reason: 'Skipped' });
    } else if (row.rating?.key === 'failed' && row.gnssMm !== null) {
      attention.push({
        n: row.n,
        where,
        reason: `Failed accuracy, ${row.gnssMm} mm`,
      });
    } else if (row.retryCount > 0 || row.rcUsed) {
      const notes = [
        row.retryCount > 0 ? `Retry ×${row.retryCount}` : '',
        row.rcUsed ? 'RC Used' : '',
      ].filter(Boolean);
      attention.push({ n: row.n, where, reason: notes.join(' · ') });
    }
  }

  const stats: MissionStats = {
    missionId: text(input.timing?.missionId, 'Field Survey'),
    totalPoints,
    completedPoints,
    pendingPoints,
    skippedPoints,
    errorPoints,
    successRate:
      totalPoints > 0 ? ((completedPoints / totalPoints) * 100).toFixed(1) : '0.0',
    mode: text(input.missionMode, 'Unknown'),
    generatedAt: formatDateTime(now),
    startedAt: started ? formatDateTime(started) : NO_TIME,
    finishedAt: finished ? formatDateTime(finished) : NO_TIME,
    totalMissionTime:
      formatMissionClock(input.timing?.missionTimeSec) ??
      (started && finished
        ? formatTotalTime(finished.getTime() - started.getTime())
        : NO_TIME),
    ratingCounts,
    ratedPoints: rated,
    averageMm: rated > 0 ? Math.round(mmSum / rated) : null,
    minOverallMm,
    maxOverallMm,
    avgAlongMm: alongCount > 0 ? alongAbsSum / alongCount : null,
    avgCrossMm: crossCount > 0 ? crossAbsSum / crossCount : null,
    tiltedPoints,
    tiltEnabled,
    tiltModeLabel,
    avgBeforeTiltMm: beforeTiltCount > 0 ? beforeTiltSum / beforeTiltCount : null,
    avgAfterTiltMm: afterTiltCount > 0 ? afterTiltSum / afterTiltCount : null,
    retryEnabled,
    totalRetries,
    pauseCount,
    pauseSummary,
    rcUsed,
    rcUsedCount,
    attention,
  };

  return { rows, stats, timing: input.timing };
}

/** Row group heading, e.g. "Row 01 · Block A". */
export function rowGroupTitle(row: ExportRow): string {
  return `Row ${row.row} · Block ${row.block}`;
}

// ── CSV (fallback when the .xlsx cannot be built) ────────────────────────────

export const REPORT_COLUMNS = [
  '#',
  'Row',
  'Block',
  'Pile',
  'Status',
  'Marked at',
  'GNSS accuracy (mm)',
  'Rating',
  'Latitude',
  'Longitude',
  'Along (mm)',
  'Cross (mm)',
  'Tilt Used',
  'Before Tilt Overall (mm)',
  'Before Tilt Along (mm)',
  'Before Tilt Cross (mm)',
  'After Tilt Overall (mm)',
  'After Tilt Along (mm)',
  'After Tilt Cross (mm)',
  'IMU Slope (deg)',
  'Motor (deg)',
  'Retries',
  'RC Used',
] as const;

function csvCell(value: string | number): string {
  const out = String(value);
  return /[",\n\r]/.test(out) ? `"${out.replace(/"/g, '""')}"` : out;
}

function fmtOptNum(value: number | null | undefined, digits = 1): string | number {
  return value === null || value === undefined ? '' : Number(value.toFixed(digits));
}

/** Same columns as the Excel sheet, plain text, UTF-8 with BOM for Excel. */
export function generateReportCsv(rows: ExportRow[], timing?: ReportTiming): string {
  const headerLines: string[] = [];
  if (timing?.runEnd) {
    headerLines.push(`# Run End: ${timing.runEnd}`);
  }
  if (timing?.statement) {
    headerLines.push(`# Statement: ${timing.statement}`);
  }
  const lines = [...headerLines, REPORT_COLUMNS.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.n,
        r.row,
        r.block,
        r.pile,
        r.status,
        r.markedAt,
        r.gnssMm === null ? '' : r.gnssMm,
        r.rating ? r.rating.label : '',
        r.latitude,
        r.longitude,
        fmtOptNum(r.alongMm, 1),
        fmtOptNum(r.crossMm, 1),
        r.tiltUsed ? 'YES' : 'NO',
        fmtOptNum(r.beforeTilt?.overallMm, 1),
        fmtOptNum(r.beforeTilt?.alongMm, 1),
        fmtOptNum(r.beforeTilt?.crossMm, 1),
        fmtOptNum(r.afterTilt?.overallMm, 1),
        fmtOptNum(r.afterTilt?.alongMm, 1),
        fmtOptNum(r.afterTilt?.crossMm, 1),
        fmtOptNum(r.tiltSlopeDeg, 2),
        fmtOptNum(r.tiltMotorDeg, 2),
        r.retryCount,
        r.rcUsed ? 'YES' : 'NO',
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `﻿${lines.join('\n')}\n`;
}

// ── PDF (4 Templates) ────────────────────────────────────────────────────────

const esc = (value: string | number): string =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const GAUGE_MAX_MM = 80;

const STATUS_PILL: Record<StatusTone, { bg: string; ink: string }> = {
  good: { bg: '#D1FAE5', ink: '#065F46' },
  warn: { bg: '#FEF3C7', ink: '#92400E' },
  bad: { bg: '#FEE2E2', ink: '#991B1B' },
  neutral: { bg: '#E2E8F0', ink: '#475569' },
};

const fmtSignedMm = (v: number | null | undefined): string =>
  v === null || v === undefined ? DASH : `${v > 0 ? '+' : ''}${v.toFixed(1)} mm`;

const fmtUnsignedMm = (v: number | null | undefined): string =>
  v === null || v === undefined ? DASH : `${v.toFixed(1)} mm`;

const fmtDegVal = (v: number | null | undefined): string =>
  v === null || v === undefined ? DASH : `${v > 0 ? '+' : ''}${v.toFixed(2)}°`;

function ratingForMm(mm: number | null | undefined): GnssRating | null {
  if (mm === null || mm === undefined) return null;
  return gnssRating(roundGnssMm(mm));
}

function gaugeHtml(row: ExportRow): string {
  const val = row.overallExactMm ?? row.gnssMm;
  if (val === null || !row.rating) {
    return `<div class="gv"><div class="gauge"></div><b class="none">${DASH}</b></div>`;
  }
  const width = Math.min(val / GAUGE_MAX_MM, 1) * 100;
  const tick = (mm: number) => `<u style="left:${(mm / GAUGE_MAX_MM) * 100}%"></u>`;
  const displayMm = row.gnssMm !== null ? `${row.gnssMm} mm` : `${val.toFixed(1)} mm`;
  return `<div class="gv"><div class="gauge">${tick(GNSS_LIMITS_MM.excellent)}${tick(
    GNSS_LIMITS_MM.good,
  )}${tick(GNSS_LIMITS_MM.poor)}<i style="width:${width.toFixed(1)}%;background:${
    row.rating.color
  }"></i></div><b>${displayMm}</b></div>`;
}

function pdfKpisHtml(stats: MissionStats): string {
  const total = Math.max(stats.totalPoints, 1);
  const compPct = (stats.completedPoints / total) * 100;
  const skipPct = ((stats.skippedPoints + stats.errorPoints) / total) * 100;
  const rateNum = Number(stats.successRate);
  const rateTone = rateNum >= 90 ? 'tone-good' : rateNum >= 75 ? 'tone-blue' : 'tone-warn';
  const rateClr = rateNum >= 90 ? '#10B981' : rateNum >= 75 ? '#2563EB' : '#F59E0B';

  const avgRt = ratingForMm(stats.averageMm);
  const lowRt = ratingForMm(stats.minOverallMm);
  const highRt = ratingForMm(stats.maxOverallMm);
  const avgTone = !avgRt
    ? 'tone-slate'
    : avgRt.key === 'excellent'
      ? 'tone-good'
      : avgRt.key === 'good'
        ? 'tone-blue'
        : avgRt.key === 'poor'
          ? 'tone-warn'
          : 'tone-bad';
  const avgPillCls = !avgRt
    ? 'p-neutral'
    : avgRt.key === 'excellent'
      ? 'p-good'
      : avgRt.key === 'good'
        ? 'p-blue'
        : avgRt.key === 'poor'
          ? 'p-warn'
          : 'p-bad';

  const scaleMax =
    stats.maxOverallMm !== null
      ? Math.max(40, Math.ceil(stats.maxOverallMm / 10) * 10)
      : 40;
  const lowPct =
    stats.minOverallMm !== null ? Math.min((stats.minOverallMm / scaleMax) * 100, 100) : 0;
  const highPct =
    stats.maxOverallMm !== null ? Math.min((stats.maxOverallMm / scaleMax) * 100, 100) : 0;
  const avgPct =
    stats.averageMm !== null ? Math.min((stats.averageMm / scaleMax) * 100, 100) : 0;
  const spanWidth = Math.max(highPct - lowPct, 4);

  return `
    <div class="kpis">
      <div class="kpi tone-navy">
        <small>Total mission time</small>
        <strong>${esc(stats.totalMissionTime)}</strong>
        <span class="sub">${esc(stats.startedAt)} to ${esc(stats.finishedAt)}</span>
      </div>
      <div class="kpi tone-slate">
        <div class="kpi-top"><small>Points · Completed · Skipped</small></div>
        <div class="kpi-tri">
          <div class="kpi-tri-item"><span>Total</span><b>${stats.totalPoints}</b></div>
          <div class="kpi-tri-item"><span>Completed</span><b style="color:#047857;">${stats.completedPoints}</b></div>
          <div class="kpi-tri-item"><span>Skipped</span><b style="color:${stats.skippedPoints > 0 ? '#B45309' : '#64748B'};">${stats.skippedPoints}</b></div>
        </div>
        <div class="mini-track">
          ${compPct > 0 ? `<div class="mini-fill" style="width:${compPct.toFixed(1)}%;background:#10B981;"></div>` : ''}
          ${skipPct > 0 ? `<div class="mini-fill" style="width:${skipPct.toFixed(1)}%;background:#F59E0B;"></div>` : ''}
        </div>
      </div>
      <div class="kpi ${rateTone}">
        <small>Success rate</small>
        <strong>${stats.successRate}%</strong>
        <div class="mini-track"><div class="mini-fill" style="width:${Math.min(Math.max(rateNum, 0), 100).toFixed(0)}%;background:${rateClr};"></div></div>
      </div>
      <div class="kpi ${avgTone}">
        <div class="kpi-top">
          <small>Overall accuracy (mm)</small>
          ${avgRt ? `<span class="pill ${avgPillCls}">${esc(avgRt.label)}</span>` : ''}
        </div>
        <div class="kpi-tri">
          <div class="kpi-tri-item"><span>Lowest</span><b style="color:${lowRt ? lowRt.color : '#64748B'};">${stats.minOverallMm !== null ? stats.minOverallMm.toFixed(1) : DASH}</b></div>
          <div class="kpi-tri-item"><span>Average</span><b style="color:${avgRt ? avgRt.color : '#64748B'};">${stats.averageMm !== null ? stats.averageMm.toFixed(1) : DASH}</b></div>
          <div class="kpi-tri-item"><span>Highest</span><b style="color:${highRt ? highRt.color : '#64748B'};">${stats.maxOverallMm !== null ? stats.maxOverallMm.toFixed(1) : DASH}</b></div>
        </div>
        ${
          stats.averageMm !== null && lowRt && highRt
            ? `<div class="range-track">
                <div class="range-span" style="left:${lowPct.toFixed(1)}%;width:${spanWidth.toFixed(1)}%;background:linear-gradient(90deg, ${lowRt.color}, ${highRt.color});"></div>
                <div class="range-avg-pin" style="left:${avgPct.toFixed(1)}%;"></div>
              </div>
              <span class="sub">|A| ${stats.avgAlongMm !== null ? stats.avgAlongMm.toFixed(1) : DASH} · |C| ${stats.avgCrossMm !== null ? stats.avgCrossMm.toFixed(1) : DASH} mm · 0–${scaleMax}mm</span>`
            : `<div class="range-track"></div><span class="sub">No completed measurements</span>`
        }
      </div>
    </div>
  `;
}

function pdfTelemetryStripHtml(stats: MissionStats): string {
  const total = Math.max(stats.totalPoints, 1);
  const tiltPct = stats.tiltEnabled ? (stats.tiltedPoints / total) * 100 : 0;
  const tiltTone = stats.tiltEnabled ? 'tone-blue' : 'tone-slate';

  const retryLabel =
    stats.retryEnabled === null
      ? stats.totalRetries > 0
        ? 'ON'
        : 'OFF'
      : stats.retryEnabled
        ? 'ON'
        : 'OFF';
  const retryTone =
    retryLabel === 'OFF' ? 'tone-slate' : stats.totalRetries > 0 ? 'tone-warn' : 'tone-good';
  const retryBarPct =
    retryLabel === 'ON' ? Math.min((stats.totalRetries / total) * 100 + 25, 100) : 0;

  const pauseTone =
    stats.pauseCount === 0 ? 'tone-good' : stats.pauseCount >= 3 ? 'tone-bad' : 'tone-warn';
  const pauseBarPct = stats.pauseCount > 0 ? Math.min(stats.pauseCount * 35, 100) : 100;

  const rcTone = stats.rcUsed ? 'tone-bad' : 'tone-good';

  return `
    <div class="telemetry-strip">
      <div class="tel-card ${tiltTone}">
        <div class="tel-top"><span class="tel-label">Pole Tilt</span><span class="pill ${stats.tiltEnabled ? 'p-blue' : 'p-neutral'}">${stats.tiltEnabled ? 'ON' : 'OFF'}</span></div>
        <div class="tel-val">${esc(stats.tiltModeLabel)}</div>
        <div class="tel-sub">${stats.tiltEnabled ? `${stats.tiltedPoints} of ${stats.totalPoints} points tilted` : 'Tilt correction disabled'}</div>
        <div class="mini-track"><div class="mini-fill" style="width:${tiltPct.toFixed(0)}%;background:#2563EB;"></div></div>
      </div>
      <div class="tel-card ${retryTone}">
        <div class="tel-top"><span class="tel-label">Auto Retry</span><span class="pill ${retryLabel === 'OFF' ? 'p-neutral' : stats.totalRetries > 0 ? 'p-warn' : 'p-good'}">${retryLabel}</span></div>
        <div class="tel-val">${stats.totalRetries} Retr${stats.totalRetries === 1 ? 'y' : 'ies'} Used</div>
        <div class="tel-sub">${retryLabel === 'ON' ? 'Automatic re-mark active' : 'Manual recovery only'}</div>
        <div class="mini-track"><div class="mini-fill" style="width:${retryBarPct.toFixed(0)}%;background:${stats.totalRetries > 0 ? '#F59E0B' : '#10B981'};"></div></div>
      </div>
      <div class="tel-card ${pauseTone}">
        <div class="tel-top"><span class="tel-label">Pauses</span><span class="pill ${stats.pauseCount > 0 ? 'p-warn' : 'p-good'}">${stats.pauseCount}</span></div>
        <div class="tel-val">${stats.pauseCount} Pause${stats.pauseCount === 1 ? '' : 's'}</div>
        <div class="tel-sub">${esc(stats.pauseSummary)}</div>
        <div class="mini-track"><div class="mini-fill" style="width:${pauseBarPct}%;background:${stats.pauseCount === 0 ? '#10B981' : stats.pauseCount >= 3 ? '#EF4444' : '#F59E0B'};"></div></div>
      </div>
      <div class="tel-card ${rcTone}">
        <div class="tel-top"><span class="tel-label">RC Used</span><span class="pill ${stats.rcUsed ? 'p-bad' : 'p-good'}">${stats.rcUsed ? 'YES' : 'NO'}</span></div>
        <div class="tel-val">${stats.rcUsed ? `Used ${stats.rcUsedCount}×` : 'Not Used'}</div>
        <div class="tel-sub">${stats.rcUsed ? 'Remote / PAUSE RC active' : '100% autonomous drive'}</div>
        <div class="mini-track"><div class="mini-fill" style="width:${stats.rcUsed ? Math.min(Math.max(stats.rcUsedCount, 1) * 50, 100) : 100}%;background:${stats.rcUsed ? '#EF4444' : '#10B981'};"></div></div>
      </div>
    </div>
  `;
}

function pdfAccuracyBlockHtml(stats: MissionStats): string {
  const total = Math.max(stats.ratedPoints, 1);
  const bar = GNSS_RATING_ORDER.map((key) => {
    const pct = (stats.ratingCounts[key] / total) * 100;
    return pct > 0
      ? `<i style="width:${pct.toFixed(2)}%;background:${GNSS_RATINGS[key].color}"></i>`
      : '';
  }).join('');

  const legend = GNSS_RATING_ORDER.map(
    (key) =>
      `<span><em style="background:${GNSS_RATINGS[key].color}"></em><b>${
        stats.ratingCounts[key]
      }</b> ${GNSS_RATINGS[key].label} · ${GNSS_RATING_RANGE[key]}</span>`,
  ).join('');

  const accuracyTitle =
    stats.averageMm === null
      ? 'GNSS accuracy · no measurements'
      : `GNSS accuracy · average ${stats.averageMm} mm`;

  return `
    <div class="acc-block">
      <div class="acc-head">
        <h2>${esc(accuracyTitle)}</h2>
        <span class="acc-sub">Mean |Along| ${stats.avgAlongMm !== null ? `${stats.avgAlongMm.toFixed(1)} mm` : DASH} · Mean |Cross| ${stats.avgCrossMm !== null ? `${stats.avgCrossMm.toFixed(1)} mm` : DASH}</span>
      </div>
      <div class="bar">${bar}</div>
      <div class="legend">${legend}</div>
    </div>
  `;
}

function classicGroupsHtml(rows: ExportRow[]): string {
  const groups = new Map<string, ExportRow[]>();
  for (const row of rows) {
    const key = rowGroupTitle(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const parts: string[] = [];
  groups.forEach((list, title) => {
    const done = list.filter((r) => r.status === 'Completed').length;
    const mms = list
      .map((r) => r.gnssMm)
      .filter((v): v is number => v !== null);
    const avg = mms.length
      ? ` · average ${Math.round(mms.reduce((a, b) => a + b, 0) / mms.length)} mm`
      : '';
    const tiltedN = list.filter((r) => r.tiltUsed).length;
    const retryN = list.reduce((sum, r) => sum + r.retryCount, 0);
    const meta = [
      `${done} of ${list.length} completed${avg}`,
      tiltedN ? `${tiltedN} tilted` : '',
      retryN ? `${retryN} retr${retryN === 1 ? 'y' : 'ies'}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const lines = list
      .map((r) => {
        const pill = STATUS_PILL[r.statusTone];
        const rating = r.rating
          ? `<span class="rt" style="color:${r.rating.color}">${esc(r.rating.label)}</span>`
          : `<span class="rt none">${DASH}</span>`;
        const tags = [
          r.retryCount > 0 ? `<span class="pill p-warn-soft">Retry ×${r.retryCount}</span>` : '',
          r.rcUsed ? `<span class="pill p-bad-soft">RC Used</span>` : '',
        ]
          .filter(Boolean)
          .join('');

        let subHtml = '';
        if (r.tiltUsed && r.beforeTilt) {
          const afterOverall = r.afterTilt?.overallMm ?? r.overallExactMm ?? r.gnssMm;
          const afterAlong = r.afterTilt?.alongMm ?? r.alongMm;
          const afterCross = r.afterTilt?.crossMm ?? r.crossMm;
          const gainVal =
            r.beforeTilt.overallMm !== null && afterOverall !== null
              ? (r.beforeTilt.overallMm - afterOverall).toFixed(1)
              : null;
          const beforeRt = ratingForMm(r.beforeTilt.overallMm);
          const afterRt = ratingForMm(afterOverall);
          subHtml = `
            <div class="tilt-band">
              <div class="tilt-compare-bar">
                <div class="tilt-cell">
                  <div class="tilt-cell-head"><span>Before Tilt</span><strong style="color:${beforeRt?.color ?? '#0F172A'}">${esc(fmtUnsignedMm(r.beforeTilt.overallMm))}</strong></div>
                  <div class="tilt-cell-vals">Along ${esc(fmtSignedMm(r.beforeTilt.alongMm))} · Cross ${esc(fmtSignedMm(r.beforeTilt.crossMm))}</div>
                </div>
                <div class="tilt-cell">
                  <div class="tilt-cell-head"><span>After Tilt</span><strong style="color:${afterRt?.color ?? '#0B7A57'}">${esc(fmtUnsignedMm(afterOverall))}</strong></div>
                  <div class="tilt-cell-vals">Along ${esc(fmtSignedMm(afterAlong))} · Cross ${esc(fmtSignedMm(afterCross))}</div>
                </div>
                <div class="tilt-cell tilt-meta-cell">
                  <span style="color:#047857;font-weight:800;">${gainVal !== null ? `Gain -${gainVal} mm` : 'Tilt Applied'}</span>
                  <span style="font-size:8px;color:#64748B;font-weight:600;">IMU ${esc(fmtDegVal(r.tiltSlopeDeg))} · M ${esc(fmtDegVal(r.tiltMotorDeg))}</span>
                </div>
              </div>
            </div>
          `;
        } else if (r.gnssMm !== null || r.alongMm !== null || r.crossMm !== null) {
          subHtml = `
            <div class="axes-quiet">
              <span>Along: <b>${esc(fmtSignedMm(r.alongMm))}</b></span>
              <span>Cross: <b>${esc(fmtSignedMm(r.crossMm))}</b></span>
              <span>Overall: <b>${esc(fmtUnsignedMm(r.overallExactMm ?? r.gnssMm))}</b></span>
            </div>
          `;
        }

        return `
          <div class="pt-card">
            <div class="pt-main">
              <span class="n">${r.n}</span>
              <span class="id"><b>Pile ${esc(r.pile)}</b><small>Point ${r.n}</small>${tags ? `<div class="tags">${tags}</div>` : ''}</span>
              <span class="when">${esc(r.markedAt)}</span>
              <span><span class="st" style="background:${pill.bg};color:${pill.ink}">${esc(r.status)}</span></span>
              ${gaugeHtml(r)}
              ${rating}
            </div>
            ${subHtml}
          </div>
        `;
      })
      .join('');

    parts.push(
      `<div class="grp"><div class="grp-h"><b>${esc(title)}</b><span>${esc(meta)}</span></div>${lines}</div>`,
    );
  });
  return parts.join('');
}

function renderTemplateBody(
  templateId: ReportTemplateId,
  model: MissionReportModel,
): string {
  const { rows, stats } = model;
  const attention = stats.attention.length
    ? `<div class="attn"><b>Needs attention · ${stats.attention.length} point${
        stats.attention.length === 1 ? '' : 's'
      }</b>${stats.attention
        .map(
          (a) =>
            `<span>Point ${a.n} · ${esc(a.where)} · ${esc(a.reason)}</span>`,
        )
        .join('')}</div>`
    : '';

  const runEndBanner =
    model.timing?.runEnd === 'OPERATOR_STOP'
      ? `<div style="border: 1.5px solid #F59E0B; background: #FFFBEB; border-radius: 6px; padding: 10px 14px; margin: 12px 0; color: #92400E;">
          <strong style="display:block; font-size:11px; margin-bottom:3px; letter-spacing:0.5px; color:#B45309;">OPERATOR STOP REPORT</strong>
          ${esc(model.timing.statement || 'Mission stopped by operator before completion.')}
        </div>`
      : model.timing?.statement
        ? `<div style="border: 1px solid #DDE8F7; background: #F8FAFC; border-radius: 6px; padding: 8px 12px; margin: 12px 0; color: #1E293B;">
            ${esc(model.timing.statement)}
          </div>`
        : '';

  if (templateId === 'tilt_diagnostics') {
    const gain =
      stats.avgBeforeTiltMm !== null && stats.avgAfterTiltMm !== null
        ? (stats.avgBeforeTiltMm - stats.avgAfterTiltMm).toFixed(1)
        : null;
    const beforeRt = ratingForMm(stats.avgBeforeTiltMm);
    const afterRt = ratingForMm(stats.avgAfterTiltMm);
    const compareVisual =
      stats.avgBeforeTiltMm !== null && stats.avgAfterTiltMm !== null && beforeRt && afterRt
        ? `<div class="compare-visual">
            <div class="cv-item"><small><span>Average Before Tilt</span><b style="color:${beforeRt.color}">${stats.avgBeforeTiltMm.toFixed(1)} mm</b></small><div class="cv-track"><div class="cv-fill" style="width:${Math.min((stats.avgBeforeTiltMm / 50) * 100, 100).toFixed(1)}%;background:${beforeRt.color};"></div></div></div>
            <div class="cv-item"><small><span>Average After Tilt (-${gain} mm gain)</span><b style="color:${afterRt.color}">${stats.avgAfterTiltMm.toFixed(1)} mm</b></small><div class="cv-track"><div class="cv-fill" style="width:${Math.min((stats.avgAfterTiltMm / 50) * 100, 100).toFixed(1)}%;background:${afterRt.color};"></div></div></div>
          </div>`
        : '';
    const tableRows = rows
      .map((r) => {
        const pill = STATUS_PILL[r.statusTone];
        const afterAlong = r.afterTilt?.alongMm ?? r.alongMm;
        const afterCross = r.afterTilt?.crossMm ?? r.crossMm;
        const afterOverall = r.afterTilt?.overallMm ?? r.overallExactMm ?? r.gnssMm;
        const beforeClr = ratingForMm(r.beforeTilt?.overallMm)?.color ?? '#94A3B8';
        const afterClr = ratingForMm(afterOverall)?.color ?? '#94A3B8';
        const delta =
          r.tiltUsed && r.beforeTilt?.overallMm !== null && r.beforeTilt?.overallMm !== undefined && afterOverall !== null
            ? r.beforeTilt.overallMm - afterOverall
            : null;
        return `<tr>
          <td class="num"><b>${r.n}</b></td>
          <td><b>R${esc(r.row)}·${esc(r.block)}-${esc(r.pile)}</b></td>
          <td class="ctr"><span class="st" style="background:${pill.bg};color:${pill.ink}">${esc(r.status)}</span></td>
          <td class="num">${esc(fmtSignedMm(r.beforeTilt?.alongMm))}</td>
          <td class="num">${esc(fmtSignedMm(r.beforeTilt?.crossMm))}</td>
          <td class="num" style="color:${beforeClr};font-weight:700;">${esc(fmtUnsignedMm(r.beforeTilt?.overallMm))}</td>
          <td class="num">${esc(fmtSignedMm(afterAlong))}</td>
          <td class="num">${esc(fmtSignedMm(afterCross))}</td>
          <td class="num" style="color:${afterClr};font-weight:800;">${esc(fmtUnsignedMm(afterOverall))}</td>
          <td class="ctr">${r.tiltUsed ? `${esc(fmtDegVal(r.tiltSlopeDeg))} / ${esc(fmtDegVal(r.tiltMotorDeg))}` : '<span class="pill p-neutral">OFF</span>'}</td>
          <td class="num">${delta !== null ? `<b style="color:#047857">-${delta.toFixed(1)} mm</b>` : DASH}</td>
          <td class="ctr">${r.retryCount}${r.rcUsed ? ' <span class="pill p-bad-soft">RC</span>' : ''}</td>
        </tr>`;
      })
      .join('');
    return `
      <div class="head">
        <div><div class="eyebrow">Engineering QA</div><h1>Way To Mark — Tilt &amp; Precision Diagnostics</h1><small>Mission ${esc(stats.missionId)} · DYX 4WD Rover · Mode: ${esc(stats.mode)}</small></div>
        <div class="when-h"><b>Generated</b>${esc(stats.generatedAt)}</div>
      </div>
      ${runEndBanner}
      ${pdfKpisHtml(stats)}
      ${pdfTelemetryStripHtml(stats)}
      ${compareVisual}
      <h2>Before Tilt vs. After Tilt / Result Matrix</h2>
      <table class="rpt">
        <thead>
          <tr>
            <th rowspan="2" class="num">#</th><th rowspan="2">Point</th><th rowspan="2" class="ctr">Status</th>
            <th colspan="3" class="ctr">Before Tilt (mm)</th>
            <th colspan="3" class="ctr">After Tilt / Result (mm)</th>
            <th rowspan="2" class="ctr">IMU / Motor</th><th rowspan="2" class="num">Gain</th><th rowspan="2" class="ctr">Retry/RC</th>
          </tr>
          <tr>
            <th class="sub-th num">Along</th><th class="sub-th num">Cross</th><th class="sub-th num">Overall</th>
            <th class="sub-th num">Along</th><th class="sub-th num">Cross</th><th class="sub-th num">Overall</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      <div class="foot"><span>Way To Mark · Tilt &amp; Precision Diagnostics</span><span>Avg Gain ${gain ? `-${gain} mm` : 'N/A'} · Retries ${stats.totalRetries} · Pauses ${stats.pauseCount}</span></div>
    `;
  }

  if (templateId === 'operations_audit') {
    const inc = rows.filter(
      (r) => r.retryCount > 0 || r.rcUsed || r.status !== 'Completed',
    );
    const incHtml = inc.length
      ? `<div class="attn"><b>Field Interventions &amp; Exceptions · ${inc.length} points</b>${inc
          .map(
            (r) =>
              `<span>Point ${r.n} · Row ${esc(r.row)}, Pile ${esc(r.pile)} — ${esc(
                [r.status, r.retryCount ? `Retry ×${r.retryCount}` : '', r.rcUsed ? 'RC Used' : '']
                  .filter(Boolean)
                  .join(' · '),
              )}</span>`,
          )
          .join('')}</div>`
      : `<div class="attn" style="border-color:#A7F3D0;background:#ECFDF5;color:#065F46;"><b style="color:#047857;">Zero Interventions — Clean Autonomous Run</b><span>No retries, skips, errors, or RC takeovers were triggered.</span></div>`;
    const tableRows = rows
      .map((r) => {
        const pill = STATUS_PILL[r.statusTone];
        const ov = r.overallExactMm ?? r.gnssMm;
        const ovClr = ratingForMm(ov)?.color ?? '#94A3B8';
        const tiltCell =
          r.tiltUsed && r.beforeTilt
            ? `<b>${esc(fmtUnsignedMm(r.beforeTilt.overallMm))} → ${esc(fmtUnsignedMm(r.afterTilt?.overallMm ?? ov))}</b><span style="display:block;font-size:8px;color:#64748B;">A ${esc(fmtSignedMm(r.beforeTilt.alongMm))}→${esc(fmtSignedMm(r.afterTilt?.alongMm ?? r.alongMm))} · C ${esc(fmtSignedMm(r.beforeTilt.crossMm))}→${esc(fmtSignedMm(r.afterTilt?.crossMm ?? r.crossMm))}</span>`
            : 'Tilt OFF';
        return `<tr>
          <td class="num"><b>${r.n}</b></td>
          <td><b>Row ${esc(r.row)} · ${esc(r.block)}-${esc(r.pile)}</b></td>
          <td>${esc(r.markedAt)}</td>
          <td class="ctr"><span class="st" style="background:${pill.bg};color:${pill.ink}">${esc(r.status)}</span></td>
          <td class="num">${esc(fmtSignedMm(r.alongMm))}</td>
          <td class="num">${esc(fmtSignedMm(r.crossMm))}</td>
          <td class="num" style="color:${ovClr};font-weight:800;">${esc(fmtUnsignedMm(ov))}</td>
          <td>${tiltCell}</td>
          <td class="ctr"><b>${r.retryCount}</b></td>
          <td class="ctr">${r.rcUsed ? '<span class="pill p-bad-soft">YES</span>' : '<span class="pill p-neutral">NO</span>'}</td>
        </tr>`;
      })
      .join('');
    return `
      <div class="head">
        <div><div class="eyebrow">Execution &amp; Incident Log</div><h1>Way To Mark — Operations &amp; Intervention Audit</h1><small>Mission ${esc(stats.missionId)} · Mode: ${esc(stats.mode)}</small></div>
        <div class="when-h"><b>Generated</b>${esc(stats.generatedAt)}</div>
      </div>
      ${runEndBanner}
      ${pdfKpisHtml(stats)}
      ${pdfTelemetryStripHtml(stats)}
      ${incHtml}
      <h2>Full Execution Audit Trail</h2>
      <table class="rpt">
        <thead><tr><th class="num">#</th><th>Location</th><th>Time</th><th class="ctr">Status</th><th class="num">Along</th><th class="num">Cross</th><th class="num">Overall</th><th>Tilt Before → After (O / A / C)</th><th class="ctr">Retries</th><th class="ctr">RC Used</th></tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
      <div class="foot"><span>Way To Mark · Operations Audit</span><span>${stats.totalPoints} points · Pauses ${stats.pauseCount} · Retries ${stats.totalRetries}</span></div>
    `;
  }

  if (templateId === 'client_handover') {
    const groups = new Map<string, ExportRow[]>();
    for (const row of rows) {
      const k = rowGroupTitle(row);
      const list = groups.get(k);
      if (list) list.push(row);
      else groups.set(k, [row]);
    }
    let rollupRows = '';
    groups.forEach((list, k) => {
      const done = list.filter((r) => r.status === 'Completed').length;
      const mms = list.map((r) => r.overallExactMm ?? r.gnssMm).filter((v): v is number => v !== null);
      const avgNum = mms.length ? mms.reduce((a, b) => a + b, 0) / mms.length : null;
      const tilted = list.filter((r) => r.tiltUsed).length;
      const retries = list.reduce((a, r) => a + r.retryCount, 0);
      const rc = list.filter((r) => r.rcUsed).length;
      rollupRows += `<tr><td><b>${esc(k)}</b></td><td class="num">${list.length}</td><td class="num">${done}</td><td class="num" style="color:${ratingForMm(avgNum)?.color ?? '#0F172A'};font-weight:800;">${avgNum !== null ? `${avgNum.toFixed(1)} mm` : DASH}</td><td class="num">${tilted}</td><td class="num">${retries}</td><td class="num">${rc}</td></tr>`;
    });
    const ptRows = rows
      .map((r) => {
        const pill = STATUS_PILL[r.statusTone];
        const ov = r.overallExactMm ?? r.gnssMm;
        const ovClr = ratingForMm(ov)?.color ?? '#94A3B8';
        return `<tr>
          <td class="num">${r.n}</td>
          <td><b>Row ${esc(r.row)} · ${esc(r.block)}-${esc(r.pile)}</b></td>
          <td class="ctr"><span class="st" style="background:${pill.bg};color:${pill.ink}">${esc(r.status)}</span></td>
          <td class="num">${esc(fmtSignedMm(r.alongMm))}</td>
          <td class="num">${esc(fmtSignedMm(r.crossMm))}</td>
          <td class="num" style="color:${ovClr};font-weight:800;">${esc(fmtUnsignedMm(ov))}</td>
          <td>${r.tiltUsed && r.beforeTilt ? `${esc(fmtUnsignedMm(r.beforeTilt.overallMm))} → ${esc(fmtUnsignedMm(r.afterTilt?.overallMm ?? ov))}` : DASH}</td>
          <td class="ctr">${r.retryCount}${r.rcUsed ? ' / RC' : ''}</td>
        </tr>`;
      })
      .join('');
    return `
      <div class="handover-banner">
        <div><div style="font-size:9px;color:#CBD5E1;font-weight:700;letter-spacing:0.1em;">CLIENT HANDOVER SUMMARY</div><h1 style="margin:2px 0;font-size:20px;color:#FFFFFF;">Way To Mark — ${esc(stats.missionId)}</h1><div style="font-size:10px;color:#CBD5E1;">Mode: ${esc(stats.mode)} · ${esc(stats.startedAt)} to ${esc(stats.finishedAt)} (${esc(stats.totalMissionTime)})</div></div>
        <div style="background:#FFFFFF;color:#047857;padding:8px 15px;border-radius:8px;text-align:center;"><small style="display:block;font-size:8px;font-weight:800;color:#64748B;">COMPLIANCE</small><strong style="font-size:18px;font-weight:900;">${stats.successRate}% PASS</strong></div>
      </div>
      ${runEndBanner}
      ${pdfKpisHtml(stats)}
      ${pdfTelemetryStripHtml(stats)}
      ${pdfAccuracyBlockHtml(stats)}
      <h2>Row / Block Summary Rollup</h2>
      <table class="rpt" style="margin-bottom:14px;">
        <thead><tr><th>Row · Block</th><th class="num">Total</th><th class="num">Marked</th><th class="num">Avg Overall</th><th class="num">Tilted</th><th class="num">Retries</th><th class="num">RC Used</th></tr></thead>
        <tbody>${rollupRows}<tr style="background:#F1F5F9;font-weight:800;"><td><b>Mission Total / Avg</b></td><td class="num">${stats.totalPoints}</td><td class="num">${stats.completedPoints}</td><td class="num" style="color:${ratingForMm(stats.averageMm)?.color ?? '#0F172A'};">${stats.averageMm !== null ? `${stats.averageMm} mm` : DASH}</td><td class="num">${stats.tiltedPoints}</td><td class="num">${stats.totalRetries}</td><td class="num">${stats.rcUsedCount}</td></tr></tbody>
      </table>
      <h2>Point Register</h2>
      <table class="rpt">
        <thead><tr><th class="num">#</th><th>Location</th><th class="ctr">Status</th><th class="num">Along</th><th class="num">Cross</th><th class="num">Overall</th><th>Tilt (Before → After)</th><th class="ctr">Retry / RC</th></tr></thead>
        <tbody>${ptRows}</tbody>
      </table>
      <div class="foot"><span>Way To Mark · Executive Client Handover</span><span>Generated ${esc(stats.generatedAt)}</span></div>
    `;
  }

  // Default: Template 1 — Classic / Present
  return `
    <div class="head">
      <div><div class="eyebrow">Way To Mark · Field Survey Report</div><h1>Way To Mark — Mission Report</h1><small>DYX 4WD Rover · Mode: ${esc(stats.mode)}</small></div>
      <div class="when-h"><b>Generated</b>${esc(stats.generatedAt)}</div>
    </div>
    ${runEndBanner}
    ${pdfKpisHtml(stats)}
    ${pdfTelemetryStripHtml(stats)}
    ${pdfAccuracyBlockHtml(stats)}
    ${attention}
    <h2>All points · by row</h2>
    ${classicGroupsHtml(rows)}
    <div class="scale">Gauge: 0 to ${GAUGE_MAX_MM} mm · ticks at ${GNSS_LIMITS_MM.excellent}, ${GNSS_LIMITS_MM.good}, ${GNSS_LIMITS_MM.poor} mm</div>
    <div class="foot"><span>Way To Mark · DYX Agent</span><span>Tilt: ${esc(stats.tiltModeLabel)} · Retries: ${stats.totalRetries} · Pauses: ${stats.pauseCount} · RC: ${stats.rcUsed ? 'YES' : 'NO'}</span></div>
  `;
}

export const generatePDFHTML = (
  model: MissionReportModel,
  templateId: ReportTemplateId = 'classic',
): string => {
  const { stats } = model;
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Mission Report - ${esc(stats.generatedAt)}</title>
<style>
  @page { margin: 14mm 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #0F172A; font-size: 11px; line-height: 1.45; }
  .eyebrow { font-size: 8.5px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: #2563EB; margin-bottom: 2px; }
  .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2.5px solid #10244B; padding-bottom: 12px; }
  .head h1 { margin: 0; font-size: 21px; color: #10244B; letter-spacing: -0.01em; }
  .head small { display: block; color: #536D97; font-size: 10.5px; margin-top: 3px; }
  .when-h { text-align: right; color: #536D97; font-size: 10.5px; }
  .when-h b { display: block; color: #10244B; font-size: 11.5px; }
  .handover-banner { display: flex; justify-content: space-between; align-items: center; background: #10244B; color: #FFFFFF; padding: 14px 18px; border-radius: 8px; margin-bottom: 10px; }

  .tone-navy { background: #10244B; border-color: #10244B; color: #FFFFFF; }
  .tone-good { background: #ECFDF5; border-color: #A7F3D0; color: #065F46; }
  .tone-blue { background: #EFF6FF; border-color: #BFDBFE; color: #1E40AF; }
  .tone-warn { background: #FFFBEB; border-color: #FDE68A; color: #92400E; }
  .tone-bad  { background: #FEF2F2; border-color: #FECACA; color: #991B1B; }
  .tone-slate { background: #F8FAFC; border-color: #E2E8F0; color: #0F172A; }

  .kpis { display: grid; grid-template-columns: 1.2fr 1.45fr 0.78fr 1.62fr; gap: 8px; margin: 14px 0 9px; }
  .kpi { border: 1px solid #E2E8F0; border-radius: 8px; padding: 9px 11px; display: flex; flex-direction: column; justify-content: space-between; gap: 4px; }
  .kpi-top { display: flex; justify-content: space-between; align-items: center; gap: 4px; }
  .kpi small { display: block; font-size: 8px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 700; opacity: 0.82; }
  .kpi strong { font-size: 18px; font-weight: 800; line-height: 1.15; }
  .kpi.tone-navy strong { font-size: 19px; color: #FFFFFF; }
  .kpi .sub { display: block; font-size: 8px; opacity: 0.85; }
  .kpi-tri { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; align-items: end; }
  .kpi-tri-item span { display: block; font-size: 7.5px; text-transform: uppercase; opacity: 0.75; font-weight: 700; }
  .kpi-tri-item b { display: block; font-size: 13px; font-weight: 800; line-height: 1.15; }
  .mini-track { width: 100%; height: 5px; border-radius: 99px; background: rgba(15, 23, 42, 0.1); overflow: hidden; display: flex; gap: 2px; margin-top: 2px; }
  .mini-fill { height: 100%; border-radius: 99px; }
  .range-track { position: relative; width: 100%; height: 6px; border-radius: 99px; background: rgba(15, 23, 42, 0.12); margin-top: 2px; }
  .range-span { position: absolute; top: 0; bottom: 0; border-radius: 99px; }
  .range-avg-pin { position: absolute; top: -2px; bottom: -2px; width: 3px; margin-left: -1.5px; border-radius: 2px; background: #10244B; box-shadow: 0 0 0 1px #FFFFFF; }

  .telemetry-strip { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
  .tel-card { border: 1px solid #E2E8F0; border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; }
  .tel-top { display: flex; justify-content: space-between; align-items: center; }
  .tel-label { font-size: 8px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 800; opacity: 0.8; }
  .tel-val { font-size: 11px; font-weight: 800; color: #0F172A; }
  .tel-sub { font-size: 8px; opacity: 0.82; }

  .pill { display: inline-block; padding: 1.5px 6px; border-radius: 99px; font-size: 8px; font-weight: 800; white-space: nowrap; }
  .p-good { background: #10B981; color: #FFFFFF; }
  .p-warn { background: #F59E0B; color: #FFFFFF; }
  .p-warn-soft { background: #FEF3C7; color: #92400E; }
  .p-bad  { background: #EF4444; color: #FFFFFF; }
  .p-bad-soft  { background: #FEE2E2; color: #991B1B; }
  .p-blue { background: #2563EB; color: #FFFFFF; }
  .p-neutral { background: #E2E8F0; color: #475569; }

  h2 { margin: 0 0 6px; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.08em; color: #536D97; font-weight: 800; }
  .acc-block { border: 1px solid #E2E8F0; background: #F8FAFC; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; }
  .acc-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
  .acc-head h2 { margin: 0; }
  .acc-sub { font-size: 8.5px; color: #475569; font-weight: 600; }
  .bar { display: flex; height: 10px; border-radius: 99px; overflow: hidden; background: #E2E8F0; gap: 2px; }
  .bar i { display: block; height: 100%; border-radius: 99px; }
  .legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 7px; font-size: 9.5px; color: #475569; }
  .legend em { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; }
  .legend b { color: #0F172A; }

  .attn { border: 1px solid #FECACA; background: #FEF2F2; border-radius: 8px; padding: 9px 12px; font-size: 9.5px; color: #7F1D1D; margin-bottom: 14px; }
  .attn b { display: block; color: #991B1B; font-size: 9.5px; margin-bottom: 4px; }
  .attn span { display: block; padding: 1.5px 0; }

  .grp { border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden; margin-bottom: 10px; page-break-inside: avoid; }
  .grp-h { display: flex; justify-content: space-between; background: #F1F5F9; padding: 6px 11px; font-size: 9.5px; border-bottom: 1px solid #E2E8F0; }
  .grp-h b { font-size: 10.5px; color: #0F172A; }
  .grp-h span { color: #475569; font-weight: 600; }

  .pt-card { border-bottom: 1px solid #F1F5F9; page-break-inside: avoid; }
  .pt-card:last-child { border-bottom: 0; }
  .pt-main { display: flex; align-items: center; gap: 8px; padding: 6px 11px; font-size: 10px; }
  .pt-main .n { width: 20px; color: #7A8BA8; font-weight: 700; }
  .pt-main .id { width: 86px; }
  .pt-main .id b { display: block; font-size: 10px; color: #0F172A; }
  .pt-main .id small { color: #64748B; font-size: 8.5px; }
  .pt-main .tags { display: flex; gap: 3px; flex-wrap: wrap; margin-top: 2px; }
  .pt-main .when { width: 84px; color: #64748B; font-size: 9.5px; }
  .st { display: inline-block; min-width: 62px; text-align: center; padding: 1.5px 7px; border-radius: 99px; font-size: 8.5px; font-weight: 700; }
  .gv { flex: 1; display: flex; align-items: center; gap: 8px; }
  .gauge { position: relative; flex: 1; height: 8px; border-radius: 99px; background: #E2E8F0; }
  .gauge i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 99px; }
  .gauge u { position: absolute; top: -2px; bottom: -2px; width: 1px; background: #94A3B8; }
  .gv b { width: 44px; text-align: right; font-size: 10px; }
  .none { color: #9BAABD; }
  .rt { width: 56px; font-size: 9px; font-weight: 700; text-align: right; }

  .axes-quiet { padding: 0 11px 6px 39px; font-size: 8.5px; color: #64748B; display: flex; gap: 14px; }
  .axes-quiet b { color: #334155; }
  .tilt-band { padding: 0 11px 7px 39px; }
  .tilt-compare-bar { display: grid; grid-template-columns: 1fr 1fr 140px; border: 1px solid #E2E8F0; border-radius: 6px; background: #F8FAFC; overflow: hidden; }
  .tilt-cell { padding: 5px 8px; font-size: 8.5px; border-right: 1px solid #E2E8F0; }
  .tilt-meta-cell { border-right: 0; text-align: right; display: flex; flex-direction: column; justify-content: center; }
  .tilt-cell-head { display: flex; justify-content: space-between; font-size: 7.5px; font-weight: 800; text-transform: uppercase; color: #64748B; }
  .tilt-cell-head strong { font-size: 9px; }

  .compare-visual { border: 1px solid #E2E8F0; background: #F8FAFC; border-radius: 8px; padding: 9px 12px; margin-bottom: 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .cv-item small { display: flex; justify-content: space-between; font-size: 8.5px; font-weight: 700; color: #475569; margin-bottom: 4px; }
  .cv-track { height: 8px; border-radius: 99px; background: #E2E8F0; overflow: hidden; }
  .cv-fill { height: 100%; border-radius: 99px; }

  table.rpt { width: 100%; border-collapse: collapse; font-size: 9px; margin-top: 4px; border: 1px solid #E2E8F0; }
  table.rpt th { background: #10244B; color: #FFFFFF; text-align: left; padding: 6px 7px; font-size: 8px; text-transform: uppercase; border: 1px solid #1E3A6E; }
  table.rpt th.sub-th { background: #1E3A6E; font-size: 7.5px; padding: 4px 6px; }
  table.rpt th.num, table.rpt td.num { text-align: right; }
  table.rpt th.ctr, table.rpt td.ctr { text-align: center; }
  table.rpt td { padding: 6px 7px; border-bottom: 1px solid #E2E8F0; border-right: 1px solid #F1F5F9; }
  table.rpt tr:nth-child(even) td { background: #F8FAFC; }

  .scale { text-align: right; font-size: 8px; color: #7A8BA8; margin-top: 4px; }
  .foot { margin-top: 16px; padding-top: 8px; border-top: 1px solid #E2E8F0; display: flex; justify-content: space-between; font-size: 8.5px; color: #64748B; }
</style>
</head>
<body>
${renderTemplateBody(templateId, model)}
</body>
</html>`;
};
