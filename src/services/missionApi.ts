/**
 * DYX 4WD Rover mission API.
 *
 * Backend responsibilities:
 * - Validate and store one active mission.csv
 * - Prepare the trajectory automatically after upload
 * - Control Start, Pause, Resume, Next, Skip, Stop and Clear
 *
 * The frontend never calculates dummy points or interpolation points.
 */

import type {
  DocumentPickerAsset,
} from "expo-document-picker";

import {
  PX4_MISSION,
  PX4_REMOTE,
} from "../config/px4Endpoints";

import {
  apiGet,
  apiPost,
  apiPostMultipart,
  apiPut,
} from "./apiClient";

import {
  FALLBACK_EXTENSION_BOUNDS,
  validateChoice,
  type ExtensionChoice,
  type ExtensionApplyResponse,
  type ExtensionPreviewResponse,
  type MissionExtensionResponse,
} from "../utils/missionExtension";

// ── Extension settings ────────────────────────────────────────────────────────

export type MissionExtensionMode =
  | "ENABLE"
  | "DISABLE";

export type MissionExecutionMode =
  | "AUTO"
  | "MANUAL";

export type MissionMarkingTool = "LASER" | "SPRAY";

export type RemoteState = "OFF" | "ARMING" | "ON" | "DISARMING";

export type FailDecisionAction = "retry" | "pause_rc" | "skip";

export type FailDecisionReason =
  | "GNSS_FAIL"
  | "ARRIVAL_FAILED"
  | "TILT_FAILED"
  | string;

export interface FailDecisionInfo {
  point_id?: string | null;
  reason?: FailDecisionReason | null;
  measured?: boolean;
  radial_error_mm?: number | null;
  actions?: Array<FailDecisionAction | string>;
}

export interface MissionUploadOptions {
  file: DocumentPickerAsset;

  /** Optional UTM zone (e.g. "44N", "44", "43S") when uploading a .dwg drawing. */
  zone?: string;

  extensionMode:
    MissionExtensionMode;

  /**
   * Used only when extensionMode is ENABLE.
   * Required for ENABLE so the exact operator-selected row-extension
   * distance is sent to the rover.
   */
  dummyPointDistanceM?: number;

  /** Used only when extensionMode is ENABLE; the rover defaults to 3.0 m. */
  triggerDistanceM?: number;
}

// ── Backend response types ────────────────────────────────────────────────────

export interface MissionUploadMetadata {
  schema_version: number;
  mission_id: string;
  filename?: string;
  active_filename: string;
  original_filename: string;
  checksum_sha256: string;

  coordinate_mode:
    | "gps"
    | "local"
    | string;

  extension_mode:
    MissionExtensionMode;

  dummy_point_distance_m:
    number | null;

  row_transition_threshold_m:
    number;

  total_points:
    number;

  uploaded_at:
    string;
}

export interface TiltMeasurementSnapshot {
  available: boolean;
  overall_accuracy_mm?: number | null;
  radial_error_mm?: number | null;
  along_track_error_mm?: number | null;
  cross_track_error_mm?: number | null;
  latitude_deg?: number | null;
  longitude_deg?: number | null;
  within_tolerance?: boolean | null;
  [key: string]: unknown;
}

// DYX RAW GNSS WAYPOINT DISPLAY
// Backend-computed, DISPLAY-ONLY physical stop measurement.
// Frontend must never recompute this from latitude/longitude.
export interface RawGnssSurveySnapshot {
  measurement_source?: "RAW_GNSS_SURVEY" | string;
  truth_frame?: string;
  available: boolean;
  reason?: string | null;

  point_id?: string | null;
  point_index?: number | null;

  target_latitude_deg?: number | null;
  target_longitude_deg?: number | null;

  stopped_latitude_deg?: number | null;
  stopped_longitude_deg?: number | null;

  north_error_m?: number | null;
  east_error_m?: number | null;

  along_track_error_mm?: number | null;
  cross_track_error_mm?: number | null;
  radial_error_mm?: number | null;
  /** Elevation where the rover stopped: raw RTK altitude above mean sea level (m). null = not measured. */
  elevation_m?: number | null;

  fix_type?: number | null;
  satellites?: number | null;
  horizontal_accuracy_m?: number | null;
  sample_count?: number;
  sample_scatter_m?: number | null;

  tolerance_m?: number | null;
  within_tolerance?: boolean | null;

  tilt_used?: boolean;
  tilt_slope_deg?: number | null;
  tilt_motor_deg?: number | null;
  before_tilt?: TiltMeasurementSnapshot | null;
  after_tilt?: TiltMeasurementSnapshot | null;

  [key: string]: unknown;
}

export interface MissionRuntimeState {
  state?: string;
  loaded?: boolean;
  ready?: boolean;

  /**
   * True once trajectory_generator has committed the fixed surveyed
   * P1->Pn /nav_path. This is independent of mission-manager READY/START.
   */
  trajectory_ready?: boolean;

  /** Backend-owned readiness flag; true when the prepared mission may START. */
  accepted_for_start?: boolean;

  /** Read-only Jetson START availability for the prepared signed mission. */
  start_available?: boolean;

  /** Exact backend-owned reason START is currently disabled. */
  start_blocker?: string | null;
  start_blocker_message?: string | null;

  /** Operator inquiry for points settling within 31-35mm tolerance. */
  asking_operator?: boolean;
  ask_point_id?: string | null;
  ask_radial_mm?: number | null;
  /** Operator decision when a point fails tolerance / arrival / tilt checks. */
  asking_fail_decision?: boolean;
  fail_decision?: FailDecisionInfo | null;
  fail_redo_on_resume?: boolean;
  auto_laser_on_s?: number | null;
  mission_time_s?: number | null;
  retry_enabled?: boolean;
  slope_tilt_enabled?: boolean;
  along_tilt_enabled?: boolean;

  /** Remote teleoperation state & limits reported by rover backend */
  remote_state?: RemoteState | string | null;
  remote_available?: boolean;
  remote_max_speed_mps?: number | null;
  remote_max_turn_radps?: number | null;

  /** Configurable mission speeds (m/s) */
  cruise_mps?: number | null;
  reverse_speed_mps?: number | null;

  /** Reason the run ended: COMPLETED or OPERATOR_STOP. */
  run_end?: "COMPLETED" | "OPERATOR_STOP" | string | null;

  /** STOP never erases the selected mission; it remains available in READY. */
  mission_preserved?: boolean;
  requires_reload?: boolean;
  emergency_stop?: boolean;
  estop_latched?: boolean;
  mission_stop_latched?: boolean;
  px4_disarmed?: boolean;
  px4_armed?: boolean;

  message?: string;
  error?: string | null;
  terminal_cleanup_status?: string | null;
  terminal_cleanup_error?: string | null;

  pause_reason?: string | null;
  resume_available?: boolean;
  pause_available?: boolean;
  skip_available?: boolean;
  next_available?: boolean;
  next_label?: "NEXT" | "STOP" | string | null;
  next_finishes_mission?: boolean;

  /** Start-point selection & end-of-run not-run points (2026-12-31 contract). */
  start_choice_available?: boolean;
  start_suggestion?: {
    pile: string;
    index: number;
    distance_m: number;
  } | null;
  start_pile?: string | null;
  asking_not_run?: boolean;
  not_run?: {
    count: number;
    first: string;
    last: string;
  } | null;

  /**
   * Backend-owned power-cycle recovery state.
   * The frontend must only project these fields; it never decides recovery.
   */
  recovery_required?: boolean;
  recovery_available?: boolean;
  recovery_state?: string | null;
  recovery_reason?: string | null;
  recovery_previous_state?: string | null;
  recovery_current_point_id?: string | null;
  recovery_current_point_number?: number | null;
  recovery_saved_at?: string | null;
  recovery_error?: string | null;

  gps_fix_type?: number;

  rtk_state?: string | null;
  rtk_fixed?: boolean;
  rtk_healthy?: boolean;
  rtk_motion_ok?: boolean;
  rtk_reason?: string | null;
  rtk_correction_age_sec?: number | null;

  backend_heartbeat_healthy?: boolean;

  mission_enable?: boolean;
  px4_connected?: boolean;
  px4_link_ok?: boolean;
  px4_link_reason?: string | null;

  arrival_settle_elapsed_sec?: number;
  arrival_settle_required_sec?: number;

  mission_id?: string;
  mission_run_id?: string | null;
  filename?: string;

  coordinate_mode?: string;

  extension_mode?:
    MissionExtensionMode;
  extension?: {
    enabled: boolean;
    distance_m: number | null;
    trigger_m: number;
    source: string | null;
  };
  extension_editable?: boolean;

  execution_mode?: MissionExecutionMode;
  marking_tool?: MissionMarkingTool;
  default_execution_mode?: MissionExecutionMode;
  default_marking_tool?: MissionMarkingTool;
  defaults_source?: "launch" | "saved";
  laser_hold_point_id?: string | null;
  laser_hold_mode?: "STEADY" | "BLINK" | null;
  laser_on?: boolean;

  dummy_point_distance_m?:
    number | null;

  total_points?: number;

  completed_points?: number;
  failed_points?: number;
  skipped_points?: number;
  remaining_points?: number;

  current_point_index?: number;
  next_point_index?: number;

  /**
   * DISPLAY ONLY.
   * Frozen CSV-vs-RAW-GNSS snapshots keyed by P0001, P0002, ...
   * They do not control spray or mission state.
   */
  waypoint_survey_snapshots?:
    Record<string, RawGnssSurveySnapshot>;

  last_waypoint_survey_snapshot?: {
    point_id?: string | null;
    point_index?: number | null;
    mission_run_id?: string | null;
    event?: string | null;
    survey?: RawGnssSurveySnapshot | null;
    received_at?: string | null;
    [key: string]: unknown;
  } | null;

  waypoint_survey_run_id?: string | null;

  progress_pct?: number;

  navigation_point_count?: number;
  path_frame_id?: string;

  [key: string]: unknown;
}

export interface DwgUploadInfo {
  zone: string;
  zone_source: "rover position" | "selected" | "rover setting" | string;
  seconds: number;
  summary: string;
}

export interface UtmUploadInfo {
  zone: string;
  zone_source: "rover position" | "selected" | "rover setting" | string;
  points: number;
  columns: string;
}

export interface SurveyPointInfo {
  name: string;
  code?: string;
  easting?: number;
  northing?: number;
  height?: number | null;
  lat: number;
  lon: number;
  latitude: string;
  longitude: string;
  base?: boolean;
  approximate?: boolean;
  nearest_pile_m?: number;
  also?: string;
}

export interface SiteLayoutSummary {
  source?: string;
  zone?: string;
  piles?: number;
  done?: number;
  areas?: number;
  rows?: number;
  block_count?: number;
  survey_points?: SurveyPointInfo[];
  [key: string]: unknown;
}

export interface MissionUploadResponse {
  success: boolean;
  message: string;

  upload:
    MissionUploadMetadata;

  dwg?: DwgUploadInfo;
  utm?: UtmUploadInfo;
  survey_points?: SurveyPointInfo[];
  layout?: SiteLayoutSummary | null;
  mission_loaded?: boolean;

  mission:
    MissionRuntimeState;
}

export interface MissionControlResponse {
  success: boolean;

  operation:
    | "prepare"
    | "start"
    | "pause"
    | "resume"
    | "next-point"
    | "skip-point"
    | "stop"
    | "clear"
    | "restore"
    | "retry"
    | "slope_tilt"
    | "along_tilt"
    | "speeds"
    | "remote"
    | string;

  message?: string;

  mission:
    MissionRuntimeState;
}

export interface MissionStatusResponse {
  success: boolean;
  mission: MissionRuntimeState;
}

export interface MissionHistoryEntry {
  mission_id: string;
  original_filename?: string;
  coordinate_mode?: string;
  extension_mode?: MissionExtensionMode | string;
  dummy_point_distance_m?: number | null;
  total_points?: number;
  uploaded_at?: string | null;
  archived_at?: string | null;
  checksum_sha256?: string;
}

export interface MissionHistoryResponse {
  success: boolean;
  missions: MissionHistoryEntry[];
}

// ── Canonical Mission Report ──────────────────────────────────────────────────

export type MissionReportPointStatus =
  | "PENDING"
  | "COMPLETED"
  | "FAILED"
  | "SKIPPED";

export type RppTerminalOutcome =
  | "CAPTURED"
  | "MISSED"
  | null;

export interface MissionReportAccuracy {
  /**
   * Measurement authority: "RAW_GNSS_SURVEY" or legacy "RPP_TERMINAL_RESULT".
   */
  measurement_source?:
    | "RPP_TERMINAL_RESULT"
    | "RAW_GNSS_SURVEY"
    | string;

  /**
   * True only when an RPP terminal result exists
   * for this marking point.
   *
   * PENDING / SKIPPED normally return false.
   */
  available: boolean;

  /**
   * Signed lateral error from RPP.
   */
  cross_track_error_mm:
    number | null;

  /**
   * Signed front/back error from RPP.
   */
  along_track_error_mm:
    number | null;

  /**
   * Exact radial/overall terminal error from RPP.
   */
  overall_accuracy_mm:
    number | null;

  /**
   * Compatibility alias from backend.
   * Frontend Mission Report should use
   * overall_accuracy_mm.
   */
  total_accuracy_mm?:
    number | null;

  tolerance_mm:
    number | null;

  /**
   * Copied from RPP terminal result.
   * Frontend must not calculate this.
   */
  within_tolerance?:
    boolean | null;

  rpp_outcome?:
    RppTerminalOutcome;

  /**
   * Independent DISPLAY-ONLY physical stop measurement:
   * uploaded CSV coordinate vs RAW GPS1 RTK stop.
   */
  survey?: RawGnssSurveySnapshot | null;

  captured_at:
    string | null;
}

export interface MissionReportSpray {
  attempted: boolean;

  outcome: string;

  confirmed:
    boolean | null;

  reason:
    string | null;

  elapsed_sec:
    number | null;
}

export interface MissionReportPoint {
  point_id: string;

  point_index: number;

  /**
   * 1-based point number.
   * P1 = sequence 1.
   */
  sequence: number;

  status:
    MissionReportPointStatus;

  is_active: boolean;

  accuracy:
    MissionReportAccuracy;

  spray:
    MissionReportSpray;

  reason:
    string | null;

  updated_at:
    string | null;

  target:
    Record<string, unknown>;

  tilt_used?: boolean;
  tilt_slope_deg?: number | null;
  tilt_motor_deg?: number | null;
  before_tilt?: TiltMeasurementSnapshot | null;
  after_tilt?: TiltMeasurementSnapshot | null;
  retry_count?: number;
  rc_used?: boolean;
}

export interface MissionReportSummary {
  total_points: number;

  pending_points: number;

  completed_points: number;

  failed_points: number;

  skipped_points: number;

  resolved_points: number;

  progress_percent: number;
}

export interface CanonicalMissionReport {
  schema_version: number;

  source: string;

  lifecycle: string;

  report_id: string;

  mission_id: string;

  mission_run_id:
    string | null;

  generated_at: string;

  state: string;

  /** Run end termination reason: "COMPLETED" | "OPERATOR_STOP". */
  run_end?: "COMPLETED" | "OPERATOR_STOP" | string | null;

  /** Concluding statement / narrative for the mission run. */
  statement?: string | null;

  /** Total elapsed mission run duration recorded by rover timing monitor (seconds). */
  mission_time_s?: number | null;

  /** Control switches & field event telemetry for mission reporting. */
  retry_enabled?: boolean | null;
  retry_count?: number | null;
  slope_tilt_enabled?: boolean | null;
  along_tilt_enabled?: boolean | null;
  pause_count?: number | null;
  pause_reasons?: string[] | null;
  rc_used?: boolean | null;
  rc_used_count?: number | null;

  summary:
    MissionReportSummary;

  points:
    MissionReportPoint[];

  [key: string]:
    unknown;
}

export interface MissionReportResponse {
  success: boolean;

  available: boolean;

  report:
    CanonicalMissionReport | null;
}


export interface LoadedPathPoint {
  x?: number;
  y?: number;
  latitude?: number;
  longitude?: number;
  type?: "marking" | "extension" | "path";
  marking_index?: number;
  label?: string;

  [key: string]: unknown;
}

export interface LoadedPathResponse {
  success: boolean;
  mission_id?: string | null;
  signature?: string | null;

  frame_id:
    string | null;

  navigation_point_count:
    number;

  preview_truncated:
    boolean;

  points:
    LoadedPathPoint[];

  /**
   * Identity of the verified generator snapshot (new backend). `null` or absent
   * on old backends / while no verified snapshot is live: such a response is the
   * legacy capped preview and must never replace a path already pushed.
   */
  snapshot?: {
    server_instance_id: string;
    seq: number;
    mission_id: string;
    signature: string;
  } | null;

  /**
   * Present when the new backend has no live snapshot: why there are no points.
   * "assembling" = keep waiting; "invalid" = a new preparation is required.
   */
  snapshot_state?: "live" | "assembling" | "invalid" | "idle" | "disabled";
  snapshot_reason?: string | null;
  requires_reprepare?: boolean;
  assembling?: boolean;
  /** Ordering identity of this response (not-live case). */
  server_instance_id?: string;
  seq?: number;
}

export interface ClearMissionRequest {
  file_id?: string;
  expected_mission_id?: string | null;
  expected_generation?: number;
  request_id?: string;
}

export interface ClearMissionResponse {
  success: boolean;
  operation: "clear" | string;
  cleared: boolean;
  idempotent?: boolean;
  cleared_mission_id?: string | null;
  clear_generation?: number;
  mission?: {
    state: "EMPTY" | string;
    mission_id: string | null;
    loaded: boolean;
    active: boolean;
    ready: boolean;
    accepted_for_start: boolean;
    [key: string]: unknown;
  };
  file?: {
    retained: boolean;
    reloadable: boolean;
    file_id: string;
    filename: string;
    revision?: number;
    sha256?: string;
    [key: string]: unknown;
  };
  trajectory?: {
    available: boolean;
    mission_id: string | null;
    [key: string]: unknown;
  };
  message?: string;
}

// ── Validation ────────────────────────────────────────────────────────────────

export const DWG_MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
export const DWG_UPLOAD_TIMEOUT_MS = 90_000;

export function isDwgFilename(filename: string | undefined | null): boolean {
  return typeof filename === "string" && filename.trim().toLowerCase().endsWith(".dwg");
}

export function isDrawingFilename(filename: string | undefined | null): boolean {
  if (typeof filename !== "string") return false;
  const lower = filename.trim().toLowerCase();
  return lower.endsWith(".dwg") || lower.endsWith(".dxf");
}

function validateMissionUploadFile(
  file: DocumentPickerAsset,
): { isDrawing: boolean; isDwg: boolean; isDxf: boolean; isTxt: boolean } {
  const filename =
    file.name?.trim() ?? "";

  if (!file.uri) {
    throw new Error(
      "The selected mission file has no readable URI.",
    );
  }

  const lower = filename.toLowerCase();
  const isCsv = lower.endsWith(".csv");
  const isTxt = lower.endsWith(".txt");
  const isDwg = lower.endsWith(".dwg");
  const isDxf = lower.endsWith(".dxf");
  const isDrawing = isDwg || isDxf;

  if (!filename || (!isCsv && !isTxt && !isDrawing)) {
    throw new Error(
      "Please select a valid CSV, TXT, DWG, or DXF mission file.",
    );
  }

  if (typeof file.size === "number" && file.size > DWG_MAX_UPLOAD_BYTES) {
    throw new Error(
      "The selected mission file exceeds the 30 MB upload limit.",
    );
  }

  return { isDrawing, isDwg, isDxf, isTxt };
}

// ── Mission upload ────────────────────────────────────────────────────────────

export async function uploadMissionCsv(
  options: MissionUploadOptions,
): Promise<MissionUploadResponse> {
  const {
    file,
    zone,
    extensionMode,
    dummyPointDistanceM,
    triggerDistanceM,
  } = options;

  const { isDrawing, isDwg, isDxf, isTxt } = validateMissionUploadFile(file);

  if (
    extensionMode !== "ENABLE" &&
    extensionMode !== "DISABLE"
  ) {
    throw new Error(
      "Extension mode must be ENABLE or DISABLE.",
    );
  }

  if (
    extensionMode === "ENABLE"
  ) {
    if (dummyPointDistanceM === undefined) {
      throw new Error(
        "Enter an extension distance before enabling row extension.",
      );
    }

    const validation = validateChoice({
      enabled: true,
      distanceM: dummyPointDistanceM,
      triggerDistanceM:
        triggerDistanceM ??
        FALLBACK_EXTENSION_BOUNDS.default_trigger_m,
    });
    const problem = validation.distanceError ?? validation.triggerError;
    if (problem) {
      throw new Error(problem);
    }
  }

  const formData =
    new FormData();

  const fallbackName = isDwg
    ? "drawing.dwg"
    : isDxf
      ? "drawing.dxf"
      : isTxt
        ? "mission.txt"
        : "mission.csv";
  const fallbackMime = isDwg
    ? "application/acad"
    : isDxf
      ? "application/dxf"
      : isTxt
        ? "text/plain"
        : "text/csv";

  /**
   * React Native fetch accepts this URI-based file object.
   * The `any` cast is required because browser FormData typings expect Blob,
   * while React Native accepts uri/name/type.
   */
  formData.append(
    "file",
    {
      uri: file.uri,
      name: file.name || fallbackName,
      type: file.mimeType || fallbackMime,
    } as any,
  );

  if (typeof zone === "string" && zone.trim().length > 0) {
    formData.append("zone", zone.trim().toUpperCase());
  }

  formData.append(
    "extension_mode",
    extensionMode,
  );

  if (
    extensionMode === "ENABLE" &&
    dummyPointDistanceM !== undefined
  ) {
    formData.append(
      "dummy_point_distance_m",
      String(
        dummyPointDistanceM,
      ),
    );

    if (triggerDistanceM !== undefined) {
      formData.append(
        "trigger_distance_m",
        String(triggerDistanceM),
      );
    }

    // The rover honours dummy_point_distance_m only with this marker;
    // earlier builds sent a fixed 3.5 m that it must keep ignoring.
    formData.append(
      "extension_distance_source",
      "OPERATOR",
    );
  }

  return apiPostMultipart<MissionUploadResponse>(
    PX4_MISSION.UPLOAD,
    formData,
    {
      timeoutMs: isDrawing ? DWG_UPLOAD_TIMEOUT_MS : 60_000,
    },
  );
}

export const uploadMissionFile = uploadMissionCsv;

/** Row-extension settings, limits and row-end geometry of the staged mission. */
export async function getMissionExtension(): Promise<MissionExtensionResponse> {
  return apiGet<MissionExtensionResponse>(PX4_MISSION.EXTENSION);
}

/** Preview changes without mutating the staged mission. */
export async function previewMissionExtension(
  choice: ExtensionChoice,
  missionId: string,
): Promise<ExtensionPreviewResponse> {
  return apiPost<ExtensionPreviewResponse>(
    PX4_MISSION.EXTENSION_PREVIEW,
    {
      enabled: choice.enabled,
      ...(choice.enabled ? { distance_m: choice.distanceM, trigger_m: choice.triggerDistanceM } : {}),
      mission_id: missionId,
    },
  );
}

/** A changed apply rebuilds the staged mission under a new ID. */
export async function applyMissionExtension(
  choice: ExtensionChoice,
  missionId: string,
): Promise<ExtensionApplyResponse> {
  return apiPut<ExtensionApplyResponse>(
    PX4_MISSION.EXTENSION,
    {
      enabled: choice.enabled,
      ...(choice.enabled ? { distance_m: choice.distanceM, trigger_m: choice.triggerDistanceM } : {}),
      mission_id: missionId,
    },
    { timeoutMs: 60_000 },
  );
}

/**
 * The current C++ backend does not implement POST /api/mission/restore.
 * Keep the request disabled until the backend route exists, so no screen can
 * trigger an unsupported call. Flip only after backend integration testing.
 */
export const MISSION_RESTORE_SUPPORTED = false;

export async function restoreMission(missionId: string): Promise<MissionControlResponse> {
  const id = missionId.trim();
  if (!id) throw new Error("A mission ID is required to restore a mission.");
  if (!MISSION_RESTORE_SUPPORTED) {
    throw new Error("Restoring an archived mission is not supported by this rover backend.");
  }
  return apiPost<MissionControlResponse>(PX4_MISSION.RESTORE, { mission_id: id }, { timeoutMs: 60_000 });
}

// ── Mission information ───────────────────────────────────────────────────────

export async function getMissionStatus():
Promise<MissionStatusResponse> {
  return apiGet<MissionStatusResponse>(
    PX4_MISSION.STATUS,
  );
}

export async function getMissionHistory(): Promise<MissionHistoryResponse> {
  return apiGet<MissionHistoryResponse>(PX4_MISSION.HISTORY);
}
/**
 * Canonical Mission Report.
 *
 * Accuracy values are already calculated by RPP.
 * This function only retrieves them.
 *
 * Frontend must NOT calculate:
 * - cross-track
 * - along-track
 * - overall accuracy
 */
export async function getMissionReport():
Promise<MissionReportResponse> {
  return apiGet<MissionReportResponse>(
    PX4_MISSION.REPORT,
  );
}

export async function getLoadedMissionPath():
Promise<LoadedPathResponse> {
  return apiGet<LoadedPathResponse>(
    PX4_MISSION.LOADED_PATH,
  );
}

export function getMissionDownloadUrl(
  backendURL: string,
): string {
  return (
    `${backendURL.replace(/\/+$/, "")}` +
    PX4_MISSION.FILE
  );
}

// ── Mission controls ──────────────────────────────────────────────────────────

export async function prepareMission(missionId?: string):
Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(
    PX4_MISSION.PREPARE,
    missionId ? { mission_id: missionId } : undefined,
  );
}

export async function setMissionExecutionMode(
  executionMode: MissionExecutionMode,
): Promise<MissionControlResponse> {
  if (
    executionMode !== "AUTO" &&
    executionMode !== "MANUAL"
  ) {
    throw new Error(
      "Mission execution mode must be AUTO or MANUAL.",
    );
  }

  return apiPost<MissionControlResponse>(
    PX4_MISSION.EXECUTION_MODE,
    {
      execution_mode: executionMode,
    },
  );
}

/** Select the backend-authoritative marking actuator for the next mission. */
export async function setMissionMarkingTool(
  markingTool: MissionMarkingTool,
): Promise<MissionControlResponse> {
  if (markingTool !== "LASER" && markingTool !== "SPRAY") {
    throw new Error("Mission marking tool must be LASER or SPRAY.");
  }
  return apiPost<MissionControlResponse>(PX4_MISSION.MARKING_TOOL, {
    marking_tool: markingTool,
  });
}

export interface MissionSpeedsUpdate {
  cruise_mps?: number;
  reverse_speed_mps?: number;
}

/** Toggle automatic retry when a stop is more than 30 mm off target. */
export async function setMissionRetry(
  enabled: boolean,
): Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(PX4_MISSION.RETRY, {
    enabled,
  });
}

/** Toggle Slope Tilt Correction (IMU levels marking pole at each point; MANUAL only). */
export async function setMissionSlopeTilt(
  enabled: boolean,
): Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(PX4_MISSION.SLOPE_TILT, {
    enabled,
  });
}

/** Toggle Along Correction Tilt (tilts pole along driving direction; MANUAL only). */
export async function setMissionAlongTilt(
  enabled: boolean,
): Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(PX4_MISSION.ALONG_TILT, {
    enabled,
  });
}

/** Configure mission cruise and reverse speeds (applied when mission is idle). */
export async function setMissionSpeeds(
  speeds: MissionSpeedsUpdate,
): Promise<MissionControlResponse> {
  const payload: MissionSpeedsUpdate = {};
  if (typeof speeds.cruise_mps === "number" && Number.isFinite(speeds.cruise_mps)) {
    payload.cruise_mps = Number(speeds.cruise_mps.toFixed(2));
  }
  if (typeof speeds.reverse_speed_mps === "number" && Number.isFinite(speeds.reverse_speed_mps)) {
    payload.reverse_speed_mps = Number(speeds.reverse_speed_mps.toFixed(2));
  }
  if (Object.keys(payload).length === 0) {
    throw new Error("At least one speed parameter (cruise_mps or reverse_speed_mps) is required.");
  }
  return apiPost<MissionControlResponse>(PX4_MISSION.SPEEDS, payload);
}

/** Set AUTO + LASER hold time per point in seconds (1-60 s; persisted on rover). */
export async function setMissionLaserTime(
  seconds: number,
): Promise<MissionControlResponse> {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 1 || seconds > 60) {
    throw new Error("Laser time must be a number from 1 to 60 seconds.");
  }
  return apiPost<MissionControlResponse>(PX4_MISSION.LASER_TIME, {
    seconds: Number(seconds),
  });
}

/** Answer a failed-point recovery prompt with retry, pause_rc, or skip. */
export async function sendFailDecision(
  action: FailDecisionAction,
): Promise<MissionControlResponse> {
  if (action !== "retry" && action !== "pause_rc" && action !== "skip") {
    throw new Error("Fail decision action must be retry, pause_rc, or skip.");
  }
  return apiPost<MissionControlResponse>(PX4_MISSION.FAIL_DECISION, {
    action,
  });
}

/** Arm or disarm rover remote drive control (POST /api/remote). */
export async function setRemoteEnabled(
  enabled: boolean,
): Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(
    PX4_REMOTE.TOGGLE,
    { enabled },
    { timeoutMs: 20_000 },
  );
}

/** Persist the currently backend-confirmed execution mode and marking tool. */
export async function saveMissionDefaults(): Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(PX4_MISSION.DEFAULTS);
}

export interface StartMissionOptions {
  mission_id?: string;
  start_pile?: string;
  start_index?: number;
}

export async function startMission(
  missionIdOrOptions?: string | StartMissionOptions,
): Promise<MissionControlResponse> {
  let body: Record<string, unknown> | undefined;
  if (typeof missionIdOrOptions === "string" && missionIdOrOptions) {
    body = { mission_id: missionIdOrOptions };
  } else if (missionIdOrOptions && typeof missionIdOrOptions === "object") {
    const { mission_id, start_pile, start_index } = missionIdOrOptions;
    if (start_pile && start_index !== undefined) {
      throw new Error("Send either start_pile or start_index, not both.");
    }
    const next: Record<string, unknown> = {};
    if (mission_id) next.mission_id = mission_id;
    if (start_pile) next.start_pile = start_pile;
    if (start_index !== undefined) next.start_index = start_index;
    if (Object.keys(next).length > 0) body = next;
  }
  return apiPost<MissionControlResponse>(
    PX4_MISSION.START,
    body,
    { timeoutMs: 35_000 },
  );
}

/** Answer the end-of-run not-run points question (POST /api/mission/not-run). */
export async function sendNotRunDecision(
  mark: boolean,
): Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(
    PX4_MISSION.NOT_RUN,
    { mark },
    { timeoutMs: 35_000 },
  );
}

export async function pauseMission():
Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(
    PX4_MISSION.PAUSE,
  );
}

export async function resumeMission():
Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(
    PX4_MISSION.RESUME,
    undefined,
    { timeoutMs: 35_000 },
  );
}

export async function nextMissionPoint():
Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(
    PX4_MISSION.NEXT_POINT,
    undefined,
    { timeoutMs: 35_000 },
  );
}

export async function skipMissionPoint():
Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(
    PX4_MISSION.SKIP_POINT,
  );
}

export async function stopMission():
Promise<MissionControlResponse> {
  return apiPost<MissionControlResponse>(
    PX4_MISSION.STOP,
    undefined,
    { timeoutMs: 25_000 },
  );
}

/**
 * Deletes the runtime mission, the uploaded mission.csv and the generated path.
 * Rejected while armed or running/paused (STOP first). Callers must verify EMPTY.
 */
export async function clearMission(
  request?: ClearMissionRequest,
): Promise<ClearMissionResponse> {
  return apiPost<ClearMissionResponse>(
    PX4_MISSION.CLEAR,
    request,
    { timeoutMs: 15_000 },
  );
}

export interface CapturePointCoords {
  point_id: string;
  number: number;
  lat: number;
  lon: number;
  altitude_msl_m?: number | null;
  samples?: number;
  scatter_mm?: number;
}

export interface CapturePointLaserStatus {
  requested: boolean;
  on: boolean;
  message?: string;
}

export interface CapturePointResponse {
  success: boolean;
  message?: string;
  error?: string;
  point?: CapturePointCoords;
  laser?: CapturePointLaserStatus;
  upload?: MissionUploadResponse;
  mission?: MissionRuntimeState;
}

/**
 * Capture the rover's current averaged RTK FIXED position as the last waypoint
 * of the current mission (POST /api/capture/point).
 */
export async function captureWaypoint(): Promise<CapturePointResponse> {
  return apiPost<CapturePointResponse>(
    PX4_MISSION.CAPTURE_POINT,
    undefined,
    { timeoutMs: 20_000 },
  );
}

/**
 * Answers the operator question for a point settling 31-35mm out.
 * true = mark point anyway; false = skip point.
 */
export async function answerMarking(
  mark: boolean,
): Promise<{ success: boolean; message?: string }> {
  return apiPost<{ success: boolean; message?: string }>(
    PX4_MISSION.MARKING_ANSWER,
    { mark },
    { timeoutMs: 10_000 },
  );
}

export default {
  uploadMissionCsv,
  restoreMission,

  getMissionStatus,
  getMissionHistory,
  getMissionReport,
  getLoadedMissionPath,
  getMissionDownloadUrl,

  prepareMission,
  setMissionExecutionMode,
  setMissionMarkingTool,
  setMissionRetry,
  setMissionSlopeTilt,
  setMissionAlongTilt,
  saveMissionDefaults,

  startMission,
  pauseMission,
  resumeMission,
  nextMissionPoint,
  skipMissionPoint,
  stopMission,
  clearMission,
  captureWaypoint,
  answerMarking,
};
