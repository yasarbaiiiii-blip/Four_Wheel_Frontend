import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useCallback,
} from "react";
import {
  formatPointInspectionParts,
  formatTiltAnglesSummary,
  shareUnchangedRows,
} from "../utils/markingPointTableRows";
import {
  countSocketPacket,
  markPointEventReceived,
  markPointRowDisplayed,
  useRenderCounter,
} from "../utils/realtimeDiagnostics";
import {
  EMPTY_POINT_RESULTS,
  applyPointResult,
  indexRuntimePointResults,
  newerPointResult,
  parsePointResultEvent,
  pointResultsForRun,
  pruneToIdentity,
  type MissionIdentity,
  type PointResultMap,
} from "../utils/pointResultStore";
import {
  ActivityIndicator,
  AppState,
  Animated,
  Easing,
  FlatList,
  ScrollView,
  TouchableOpacity,
  useWindowDimensions,
  View,
  StyleSheet,
  StatusBar,
  Text,
  Alert,
} from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import Svg, { Circle, Line } from "react-native-svg";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors } from "../theme/colors";
import { Toast } from "../components/shared/Toast";
import { SettingsScreen } from "./SettingsScreen";
import {
  CoalescedRefresh,
  classifyMissionEventForReport,
  isTerminalPointEventPayload,
} from "../utils/reportRefreshScheduler";
import { EstopControls } from "../components/shared/EstopControls";
import {
  admitMissionStatus,
  isStopTerminalState,
  runStopCommand,
  type StopFencePhase,
} from "../utils/missionStopFence";
import {
  useMissionProgressOverlay,
  migrateLegacyPanelVisibility,
} from "../context/MissionProgressOverlayContext";
import {
  MISSION_PROGRESS_LAYOUT,
  getMissionProgressBottomTableInsets,
} from "../constants/missionProgressLayout";
import { PATH_PLAN_GLASS } from "../constants/pathPlanGlass";
import {
  Mode,
  Waypoint,
} from "../components/missionreport/types";
import { RTKInjectionScreen } from "../components/missionreport/RTKInjectionScreen";
import { useTelemetryControl } from "../context/TelemetryContext";
import type { RoverTelemetry } from "../types/telemetry";
import {
  shallowEqual,
  useLiveTelemetrySelector,
  useLiveTelemetryStore,
  type LiveTelemetrySnapshot,
} from "../context/liveTelemetryStore";
import {
  LiveMissionMap,
  isTelemetryMissionActive,
} from "../components/missionreport/LiveTelemetryPanels";
import { useFieldMap, type MissionMoveHandlers } from "../context/FieldMapContext";
import { useBackendTrajectory } from "../context/BackendTrajectoryContext";
import { useConnection } from "../context/ConnectionContext";
import { useMission } from "../context/MissionContext";
import { AutoAssignDialog } from "../components/missionreport/AutoAssignDialog";
import { WaypointPreviewDialog } from "../components/missionreport/WaypointPreviewDialog";
import { MissionCompletionDialog } from "../components/missionreport/MissionCompletionDialog";
import { LogClearDialog } from "../components/missionreport/LogClearDialog";
import { useScreenReadiness } from "../hooks/useComponentReadiness";
import PersistentStorage from "../services/PersistentStorage";
import { getRtkStatus, startRtk } from "../services/rtkService";
import { formatRtkApiError } from "../services/rtkService";
import {
  decideMissionRtkQuickStart,
  toRtkControlView,
  unwrapRtkStatus,
  type RtkHeadlineState,
} from "../adapters/rtkControlAdapter";
import {
  armVehicle,
  setManualMode,
} from "../services/vehicleControlService";
import { getAccuracyLevel } from "../utils/accuracyCalculation";
import type { UsePointMissionEventsResult } from "../hooks/usePointMissionEvents";

const EMPTY_POINT_EVENTS: UsePointMissionEventsResult = {
  statusMap: {},
  waitingForContinue: false,
  currentPointIndex: null,
  lastEventId: null,
  expectedGeneration: null,
  missionTerminal: null,
  resetStatusMap: () => undefined,
  acknowledgeContinueSuccess: () => undefined,
  clearMissionTerminal: () => undefined,
};
import {
  POINT_MISSION_ENABLED,
  JOYSTICK_OFFLINE_UI_PREVIEW_BYPASS,
} from "../config/featureFlags";
import { isOfflineMode } from "../config";
import {
  buildLegacyStatusMapFromPointMap,
  mergeLegacyStatusMap,
  pointIndexToSn,
} from "../adapters/px4PointStatusBridge";
import { useVerifiedMissionContext } from "../context/VerifiedMissionContext";
import { useClearMission } from "../hooks/useClearMission";
import { useVerifiedMissionProgress } from "../hooks/useVerifiedMissionProgress";
import { verifiedProgressToLegacy } from "../adapters/verifiedTargetBridge";
import { getMissionProgressRef } from "../utils/missionStatusPresentation";
import { pauseNotice, pauseReasonText } from "../utils/pauseReasonPresentation";
import {
  isMissionStoredOnRover,
  classifyMissionStartOutcome,
} from "../utils/missionStartEligibility";
import {
  isPriorTerminalReport,
  shouldAcceptCanonicalReport,
} from "../utils/missionReportRunGuard";
import {
  isSameMissionRuntimeLifecycle,
  isSameMissionPointResults,
  resolveEffectiveMissionLifecycle,
} from "../utils/missionLifecycleState";
import {
  extractRawGnssSurvey,
  pickBestRawGnssSurvey,
} from "../utils/rawGnssSurvey";
import {
  createMissionStartAttemptId,
  logMissionStartTiming,
} from "../utils/missionStartTiming";
import {
  getMissionStatus,
  getMissionReport,
  uploadMissionCsv,
  setMissionExecutionMode,
  startMission,
  pauseMission,
  resumeMission,
  nextMissionPoint,
  skipMissionPoint,
  stopMission,
  answerMarking,
  sendFailDecision,
  sendNotRunDecision,
  getMissionExtension,
  captureWaypoint,
  type FailDecisionAction,
  type FailDecisionInfo,
  type StartMissionOptions,
  type MissionRuntimeState,
  type RemoteState,
  type CanonicalMissionReport,
  type RawGnssSurveySnapshot,
} from "../services/missionApi";
import {
  formatLaserErrorMessage,
  getSprayConfig,
  turnLaserOff,
  turnLaserOn,
} from "../services/sprayConfigService";
import * as FileSystem from "expo-file-system/legacy";
import { buildMissionCsvFromWaypoints } from "../utils/missionCsv";
import {
  choiceFromSettings,
  DEFAULT_EXTENSION_CHOICE,
  extensionErrorDetail,
  extensionPointFeatures,
  type ExtensionChoice,
} from "../utils/missionExtension";
import { MissionExtensionDistanceDialog } from "../components/pathplan/MissionExtensionDistanceDialog";
import { useMissionExtension } from "../hooks/pathplan/useMissionExtension";
import { downloadFileToDevice, getMimeType } from "../utils/downloadHelper";
import { useDraftHistory } from "../hooks/useDraftHistory";
import {
  addMissionWaypoint,
  moveMissionWaypoint,
  removeMissionWaypoint,
  reverseMissionWaypoints,
  sameMissionRoute,
} from "../utils/missionEdit";
import {
  computeMissionProgress,
  estimateMissionPredictedSec,
  formatDuration,
  formatMissionClock,
  hrmsToMm,
  pointAccuracyMm,
  type PointStatusMap,
} from "../utils/missionProgressMetrics";
import { gnssFixLabel as commandRtkLabel } from "../utils/gnssFixLabel";
import { modeDisplayLabel } from "../adapters/px4ModeAdapter";
import { getDeckControlState } from "../utils/missionDeckControls";
import {
  isTerminalWaypointStatus,
  type WaypointUiStatus,
} from "../types/missionWaypointStatus";
import {
  MissionDeckControls,
  type DeckPendingAction,
} from "../components/missionreport/MissionDeckControls";
import { RemoteJoystickDeckCard } from "../components/missionreport/RemoteJoystickDeckCard";
import {
  useRemoteDrive,
  type RemoteDriveVector,
} from "../hooks/useRemoteDrive";
import { getRppRetryStatusLabel } from "../utils/rppControlModeLabel";
import { MissionEditToolbar } from "../components/missionreport/MissionEditToolbar";
import { MissionExportSheet } from "../components/missionreport/MissionExportSheet";
import { MissionToolsActionTrio } from "../components/missionreport/MissionToolsActionTrio";
import { MarkingQuestionBanner } from "../components/missionreport/MarkingQuestionBanner";
import { FailedPointDialog } from "../components/missionreport/FailedPointDialog";
import { MissionStartChoiceModal } from "../components/missionreport/MissionStartChoiceModal";
import { NotRunQuestionModal } from "../components/missionreport/NotRunQuestionModal";
import MissionReportExport from "../components/missionreport/MissionReportExport";
import { FilenamePromptModal } from "../components/shared/FilenamePromptModal";
import { normalizeExportFilename } from "../utils/filenameSanitize";

import {
  projectBackendMissionReport,
  projectCanonicalReportForExport,
  reconcileMissionReportRow,
} from "../adapters/backendMissionReportAdapter";
import {
  createEmptyFrontendRunCounters,
  getFrontendPointCounterOverlay,
  mergeFrontendCountersIntoStatusMap,
  mergeFrontendCountersIntoTiming,
  recordPauseClick,
  recordRcClick,
  recordRetryClick,
  resolveCounterPointTarget,
  type FrontendRunCounters,
} from "../utils/frontendRunCounters";

import {
  captureTerminalRppAccuracy,
  formatTerminalRppAccuracy,
  isTerminalRppAccuracyStatus,
  selectMissionReportRemark,
  type TerminalRppAccuracySnapshot,
} from "../adapters/terminalRppAccuracyFallback";

// Status map type matching web application
type WpStatus = {
  reached?: boolean;
  marked?: boolean;
  status?:
    | "completed"
    | "loading"
    | "skipped"
    | "reached"
    | "marked"
    | "pending"
    | "spray_on"
    | "spray_off"
    | "passed"
    | "mission_end"
    | "failed"
    | "aborted"
    | "stopped"
    | "not_run";
  timestamp?: string;
  pile?: string | number;
  rowNo?: string | number;
  remark?: string;
  // Accuracy tracking fields
  hrms?: number; // Horizontal accuracy (meters)
  vrms?: number; // Vertical accuracy (meters)
  lat_achieved?: number; // Actual rover lat when reached
  lon_achieved?: number; // Actual rover lon when reached
  accuracy_level?: string; // 'excellent' | 'good' | 'fair' | 'poor'
  position_error_cm?: number; // Distance error in cm (was position_error_mm)

  // DYX RAW GNSS WAYPOINT DISPLAY
  // Frozen display-only physical stop snapshot from backend.
  survey?: RawGnssSurveySnapshot | null;
  retryCount?: number;
  rcUsed?: boolean;
};

/**
 * Calculate target-to-rover horizontal position error in millimetres.
 * Kept local so MissionReportScreen does not depend on an incompatible
 * calculateAccuracy return shape.
 */

const getRtkFailureMessage = (err: unknown, fallback: string) =>
  formatRtkApiError(err, fallback);

type PlanOpenIntent = "upload";

interface MissionReportScreenProps {
  isVisible?: boolean;
  embedMap?: boolean;
  /** Increments after a home-screen file upload so status is refreshed now. */
  missionUploadCompletedToken?: number;
  /** Lets the shell reveal mission tools before status polling catches up. */
  missionUploadConfirmed?: boolean;
  /** Opens the existing route-authoring tools inside the unified workspace. */
  onOpenPlan?: (intent?: PlanOpenIntent) => void;
}

/** The only telemetry the screen itself re-renders for (slow-changing). */
function selectScreenTelemetry(snapshot: LiveTelemetrySnapshot) {
  return {
    missionStatus: snapshot.telemetry.mission?.status,
  };
}

/** Canonical report confirmation read after a meaningful mission event. */
const LIVE_REPORT_REFRESH_DELAY_MS = 80;

export default function MissionReportScreen({
  isVisible = true,
  embedMap = false,
  missionUploadCompletedToken = 0,
  missionUploadConfirmed = false,
  onOpenPlan,
}: MissionReportScreenProps) {
  useRenderCounter("MissionReportScreen");
  const DEBUG_MISSION_LOGS = false;
  const missionLog = (...args: any[]) => {
    if (DEBUG_MISSION_LOGS) console.log(...args);
  };
  const mapBackendMissionModeToUiMode = (backendMode: unknown): Mode | null => {
    const normalized = String(backendMode ?? "")
      .trim()
      .toLowerCase();
    if (normalized === "auto") return "AUTO";
    if (normalized === "manual") return "MANUAL";
    if (normalized === "continuous") return "CONTINUOUS";
    if (normalized === "dash") return "DASH";
    return null;
  };
  // High-rate telemetry is NOT subscribed here: the screen re-renders only
  // when its slow slice changes. Live panels subscribe to their own slices.
  const { onMissionEvent, socket, socketTransport, pointEvents, missionLifecycle } =
    useTelemetryControl();
  const liveStore = useLiveTelemetryStore();
  const screenTelemetry = useLiveTelemetrySelector(selectScreenTelemetry, shallowEqual);
  const {
    setMissionSnapshot,
    setMarkingSnapshot,
    missionPressRef,
    missionMoveHandlersRef,
    setRemoteFollowState,
    remoteFollowHandlersRef,
  } = useFieldMap();
  const {
    preview,
    invalidateForUpload,
    resumePreviewAfterFailedUpload,
    clearTrajectory,
    refreshNow,
  } = useBackendTrajectory();
  const { services, connectionState } = useConnection();

  // Home-screen Row Extension. The old planner panels are disabled, so this is
  // the operator's direct entry point for extension changes.
  const missionExtension = useMissionExtension({
    missionId: preview.missionId,
    trajectoryReady: preview.liveTrajectoryReady,
    pathSignature: preview.pushMeta?.signature ?? null,
    connected: connectionState === "connected",
  });
  const [showExtensionDialog, setShowExtensionDialog] = useState(false);
  const [heldExtensionChoice, setHeldExtensionChoice] =
    useState<ExtensionChoice>(DEFAULT_EXTENSION_CHOICE);
  const [isApplyingHomeExtension, setIsApplyingHomeExtension] = useState(false);
  const homeMissionRequestRef = useRef(false);
  const extensionDialogChoice = useMemo(
    (): ExtensionChoice =>
      missionExtension.settings
        ? choiceFromSettings(
            missionExtension.settings,
            missionExtension.bounds,
          )
        : heldExtensionChoice,
    [
      missionExtension.settings,
      missionExtension.bounds,
      heldExtensionChoice,
    ],
  );
  const extensionMapPreview = showExtensionDialog && missionExtension.previewState?.mission_id === preview.missionId
    ? missionExtension.previewState.points : null;
  const extensionMapPoints = useMemo(() => {
    if (extensionMapPreview) return extensionPointFeatures(extensionMapPreview);
    if (missionExtension.missionId !== preview.missionId) return null;
    const typed = preview.points.some((point) => point.type != null);
    const points = typed ? preview.points : missionExtension.rowEnds.flatMap((row) =>
      row.result === "ADDED" && row.extension_point ? [{ ...row.extension_point, type: "extension" as const }] : []);
    return extensionPointFeatures(points);
  }, [extensionMapPreview, missionExtension.missionId, missionExtension.rowEnds, preview.missionId, preview.points]);

  // 4WD verified mission hooks
  const verifiedCtx = useVerifiedMissionContext();
  const {
    verifiedProgressMap,

    currentTargetIndex: verifiedTargetIndex,

    missionTerminal: verifiedTerminal,

    waitingForContinue: verifiedWaiting,

    resetProgress: resetVerifiedProgress,

    clearMissionTerminal: clearVerifiedTerminal,
  } = useVerifiedMissionProgress(
    socket,
    connectionState,
    verifiedCtx.missionId,
    verifiedCtx.totalTargets,
  );

  const {
    statusMap: pointStatusMap,
    waitingForContinue: px4WaitingForContinue,
    currentPointIndex: px4CurrentPointIndex,
    missionTerminal: px4MissionTerminal,
    resetStatusMap: resetPointStatusMap,
    clearMissionTerminal,
  } = pointEvents ?? EMPTY_POINT_EVENTS;
  const {
    missionWaypoints,
    setMissionWaypoints,
    missionMode,
    setMissionMode,
  } = useMission();
  const [mode, setMode] = useState<Mode>("AUTO");
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [statusMap, setStatusMap] = useState<Record<number, WpStatus>>({});

  const [backendMission, setBackendMissionState] =
    useState<MissionRuntimeState | null>(null);
  const [stopAwaitingTerminal, setStopAwaitingTerminal] = useState(false);
  const backendMissionRef = useRef<MissionRuntimeState | null>(null);
  const commandGenerationRef = useRef(0);
  const stopFencePhaseRef = useRef<StopFencePhase>("idle");
  // When the current backendMission object was accepted. Lets a newer
  // Socket.IO lifecycle push win over an older REST snapshot and vice versa.
  const backendMissionReceivedAtRef = useRef<number | null>(null);
  // When the last accepted socket mission_status arrived (REST ordering guard).
  const lastSocketMissionStatusAtRef = useRef(0);

  /**
   * The backend intentionally archives the active CSV after COMPLETED and
   * clears the active slot. Keep the last confirmed mission identity in the
   * screen so terminal status polling cannot turn a loaded mission into
   * "NO MISSION" while its report/path is still being displayed.
   */
  const [retainedMission, setRetainedMission] =
    useState<MissionRuntimeState | null>(null);
  const retainedMissionRef = useRef<MissionRuntimeState | null>(null);

  const rememberMission = useCallback((mission: MissionRuntimeState | null | undefined) => {
    if (!mission) return;

    const missionId = String(mission.mission_id ?? "").trim();
    const filename = String(mission.filename ?? "").trim();
    if (!missionId && !filename) return;

    // Only retain a mission that the rover has accepted/stored. This avoids
    // treating arbitrary status payloads as a loaded mission.
    if (!isMissionStoredOnRover(mission)) return;

    const previous = retainedMissionRef.current;
    const previousId = String(previous?.mission_id ?? "").trim();
    const previousFilename = String(previous?.filename ?? "").trim();
    const sameMission =
      (missionId && previousId && missionId === previousId) ||
      (!missionId && filename && previousFilename && filename === previousFilename);

    // The status endpoint is polled frequently. Once the identity is known,
    // do not replace the snapshot on every telemetry/status tick.
    if (sameMission) return;

    const next = mission;

    retainedMissionRef.current = next;
    setRetainedMission(next);
  }, []);

  const setBackendMission = useCallback(
    (
      mission: MissionRuntimeState | null | undefined,
      options?: { fresh?: boolean },
    ) => {
      const incoming = mission ?? null;
      const fencePhase = stopFencePhaseRef.current;
      if (!admitMissionStatus(fencePhase, incoming?.state, options?.fresh === true)) return;
      if (fencePhase !== "idle") {
        stopFencePhaseRef.current = "idle";
        setStopAwaitingTerminal(false);
        if (isStopTerminalState(incoming?.state)) {
          setCurrentIndex(null);
          setIsMissionActive(false);
          setWaitingForManual(false);
          preserveCurrentMission.current();
        }
      }
      setBackendMissionState((prev) => {
        // A compact mission_lifecycle@1 packet carries no point_results or
        // report. Merge it into the same mission/run's previous snapshot
        // instead of dropping those fields (which made REST and socket
        // snapshots flip the table back and forth).
        const next =
          incoming &&
          prev &&
          (incoming as { contract?: unknown }).contract === "mission_lifecycle@1" &&
          String(incoming.mission_id ?? "") === String(prev.mission_id ?? "") &&
          String(incoming.mission_run_id ?? "") === String(prev.mission_run_id ?? "")
            ? ({ ...prev, ...incoming } as MissionRuntimeState)
            : incoming;
        // Keep the old object only when no lifecycle field changed. A PAUSED
        // snapshot flipping resume_available must reach the Resume button.
        if (
          prev &&
          next &&
          isSameMissionRuntimeLifecycle(prev, next) &&
          isSameMissionPointResults(prev, next)
        ) {
          return prev;
        }
        backendMissionReceivedAtRef.current = Date.now();
        backendMissionRef.current = next;
        return next;
      });
      rememberMission(incoming);
    },
    [rememberMission],
  );

  // FastAPI emits this complete snapshot immediately on Socket.IO connection
  // and on every backend tick. It is the live marking-point authority; REST
  // remains a slow recovery/export path only.
  useEffect(() => {
    // This also protects embedded/retained uses of the screen: do not keep
    // reconciling the full lifecycle stream while the operator is working
    // elsewhere. The visible screen rehydrates immediately from REST.
    if (!isVisible || !socket || connectionState !== "connected") return;
    const handleMissionStatus = (raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const incoming = raw as MissionRuntimeState;
      if (!admitMissionStatus(stopFencePhaseRef.current, incoming.state, true)) return;
      const current = backendMissionRef.current;
      const incomingId = String(incoming.mission_id ?? "").trim();
      const currentId = String(current?.mission_id ?? "").trim();
      const incomingRun = String(incoming.mission_run_id ?? "").trim();
      const currentRun = String(current?.mission_run_id ?? "").trim();
      if (current && ((currentId && incomingId && currentId !== incomingId) ||
        (currentRun && incomingRun && currentRun !== incomingRun))) return;

      lastSocketMissionStatusAtRef.current = Date.now();
      setBackendMission(incoming, { fresh: true });
      const state = String(incoming.state ?? "").trim().toUpperCase();
      const executionMode = mapBackendMissionModeToUiMode(incoming.execution_mode);
      if (executionMode) setMode(executionMode);
      setWaitingForManual(state === "WAITING_FOR_NEXT");
      setIsMissionActive(["RUNNING", "PAUSED", "WAITING_FOR_NEXT", "STARTING", "ARMING", "PREPARING"].includes(state));
    };
    socket.on("mission_status", handleMissionStatus);
    return () => {
      socket.off("mission_status", handleMissionStatus);
    };
  }, [isVisible, socket, connectionState, setBackendMission]);

  /*
   * Current-run immutable point results from Socket.IO point events.
   * One event updates exactly one entry; identity is checked against the
   * current mission/run so a previous run's late event can never land.
   */
  const [socketPointResults, setSocketPointResults] =
    useState<PointResultMap>(EMPTY_POINT_RESULTS);
  const liveMissionId = String(backendMission?.mission_id ?? "").trim() || null;
  const liveRunId = String(backendMission?.mission_run_id ?? "").trim() || null;
  const liveIdentity = useMemo<MissionIdentity>(
    () => ({ missionId: liveMissionId, runId: liveRunId }),
    [liveMissionId, liveRunId],
  );
  const liveIdentityRef = useRef(liveIdentity);
  useLayoutEffect(() => {
    // Only a committed identity may gate incoming point events.
    liveIdentityRef.current = liveIdentity;
  }, [liveIdentity]);

  useEffect(() => {
    setSocketPointResults((previous) => pruneToIdentity(previous, liveIdentity));
  }, [liveIdentity]);

  useEffect(() => {
    if (!isVisible || !socket || connectionState !== "connected") return;
    const names = [
      "point_completed",
      "point_failed",
      "point_skipped",
      "point_event",
    ] as const;
    const handlers = names.map((name) => {
      const handler = (raw: unknown) => {
        countSocketPacket(name);
        const entry = parsePointResultEvent(raw);
        if (!entry) return;
        markPointEventReceived(`${entry.runId}:${entry.pointId}`);
        setSocketPointResults((previous) =>
          applyPointResult(previous, entry, liveIdentityRef.current),
        );
      };
      socket.on(name, handler);
      return { name, handler };
    });
    return () => {
      handlers.forEach(({ name, handler }) => socket.off(name, handler));
    };
  }, [isVisible, socket, connectionState]);

  const currentRunSocketPointResults = useMemo(
    () => pointResultsForRun(socketPointResults, liveIdentity),
    [socketPointResults, liveIdentity],
  );

  // backendMission.point_results (REST / full socket snapshot), restricted to
  // the current run and indexed once so row lookup is O(1).
  const currentRunBackendPointResults = useMemo(
    () => indexRuntimePointResults(backendMission?.point_results, liveRunId),
    [backendMission?.point_results, liveRunId],
  );

  const [canonicalMissionReport, setCanonicalMissionReport] =
    useState<CanonicalMissionReport | null>(null);
  const canonicalMissionReportRef = useRef<CanonicalMissionReport | null>(
    null,
  );


  const staleMissionRunIdRef = useRef<string | null>(null);
  const holdingForNewReportRunRef = useRef(false);
  const [isPreparingMission, setIsPreparingMission] = useState(false);
  const [isStartingMission, setIsStartingMission] = useState(false);
  const startTimingAttemptRef = useRef<string | null>(null);
  // The confirmation dialog can be tapped again before React has rendered the
  // button's loading state. Keep a synchronous guard so duplicate START calls
  // never queue behind the first rover-side startup sequence.
  const startInFlightRef = useRef(false);
  const startOriginRef = useRef<{ lat: number; lon: number } | null>(null);
  const firstMotionLoggedRef = useRef(false);
  const lastLoggedStartPhaseRef = useRef<string | null>(null);

  /**
   * Temporary frontend fallback for terminal RPP accuracy.
   *
   * Key = waypoint serial number (1-based wp.sn).
   *
   * Once captured it NEVER follows live telemetry again.
   * The canonical Mission Report replaces it automatically
   * when report accuracy becomes available.
   */
  const [
    terminalRppAccuracyFallbackMap,
    setTerminalRppAccuracyFallbackMap,
  ] = useState<
    Record<
      number,
      TerminalRppAccuracySnapshot
    >
  >({});

  const terminalRppAccuracyFallbackRef =
    useRef<
      Record<
        number,
        TerminalRppAccuracySnapshot
      >
    >({});

  const clearTerminalRppAccuracyFallback =
    useCallback(() => {
      terminalRppAccuracyFallbackRef.current =
        {};

      setTerminalRppAccuracyFallbackMap(
        {},
      );
    }, []);

  // STATUS DOWNGRADE GUARD: Defines priority order — higher index = more "final"
  // Once a waypoint reaches 'completed' or 'skipped', backend events cannot regress it
  const STATUS_PRIORITY: Record<string, number> = {
    pending: 0,
    loading: 1,
    reached: 2,
    passed: 2,
    spray_on: 3,
    spray_off: 3,
    marked: 3,
    completed: 4,
    skipped: 4,
    mission_end: 4,
  };

  /** Returns true if the incoming status would be a downgrade from the existing one */
  const isStatusDowngrade = (
    existingStatus: string | undefined,
    incomingStatus: string | undefined,
  ): boolean => {
    if (!existingStatus || !incomingStatus) return false;
    const existingPriority = STATUS_PRIORITY[existingStatus] ?? 0;
    const incomingPriority = STATUS_PRIORITY[incomingStatus] ?? 0;
    return incomingPriority < existingPriority;
  };

  // Track screen readiness - prevents user actions until all components initialized
  const { isReady: screenReady } = useScreenReadiness(
    "mission-report-screen",
    "Mission Report Screen",
    async (setProgress) => {
      // No artificial delays — screen becomes ready as soon as async init completes
      setProgress(100, "Ready");
    },
    true, // critical
    [], // No dependencies
  );

  // Mission log persistence states
  const [previousMissionData, setPreviousMissionData] = useState<{
    waypoints: Waypoint[];
    statusMap: Record<number, WpStatus>;
    missionMode: string | null;
    startTime: Date | null;
    endTime: Date | null;
  } | null>(null);
  const frontendRunCountersRef = useRef<FrontendRunCounters>(
    createEmptyFrontendRunCounters(),
  );
  const [frontendRunCountersVersion, setFrontendRunCountersVersion] = useState(0);
  const frontendCounterPointContextRef = useRef<{
    activeIndex: number | null;
    activeFailDecision: { point_id?: string | null } | null;
  }>({ activeIndex: null, activeFailDecision: null });

  const resetFrontendRunCounters = useCallback(() => {
    frontendRunCountersRef.current = createEmptyFrontendRunCounters();
    setFrontendRunCountersVersion((v) => v + 1);
  }, []);

  const recordFrontendPauseClick = useCallback(() => {
    frontendRunCountersRef.current = recordPauseClick(
      frontendRunCountersRef.current,
      "Operator Pause",
    );
    setFrontendRunCountersVersion((v) => v + 1);
  }, []);

  const getFrontendCounterTarget = useCallback(
    () =>
      resolveCounterPointTarget({
        activeIndex: frontendCounterPointContextRef.current.activeIndex,
        waypoints: waypointsRef.current,
        activeFailDecision:
          frontendCounterPointContextRef.current.activeFailDecision,
        backendActivePointId: backendMissionRef.current?.active_point_id,
      }),
    [],
  );

  const recordFrontendRetryClick = useCallback(() => {
    frontendRunCountersRef.current = recordRetryClick(
      frontendRunCountersRef.current,
      getFrontendCounterTarget(),
    );
    setFrontendRunCountersVersion((v) => v + 1);
  }, [getFrontendCounterTarget]);

  const recordFrontendRcClick = useCallback(() => {
    frontendRunCountersRef.current = recordRcClick(
      frontendRunCountersRef.current,
      getFrontendCounterTarget(),
    );
    setFrontendRunCountersVersion((v) => v + 1);
  }, [getFrontendCounterTarget]);
  const [hasPendingMissionStart, setHasPendingMissionStart] = useState(false);
  const [notification, setNotification] = useState<{
    visible: boolean;
    type: "success" | "error" | "info";
    title?: string;
    message?: string;
  }>({ visible: false, type: "info", title: undefined, message: undefined });

  // Dialog states for mission upload workflow
  const [showAutoAssignDialog, setShowAutoAssignDialog] = useState(false);
  const [showWaypointPreviewDialog, setShowWaypointPreviewDialog] =
    useState(false);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [isUploadingMission, setIsUploadingMission] = useState(false);

  // Mission completion dialog state
  const [showCompletionDialog, setShowCompletionDialog] = useState(false);
  const [showClearLogsDialog, setShowClearLogsDialog] = useState(false); // Post-export clear logs dialog
  // True when the dialog follows a saved export; false when opened from the Export sheet.
  const [clearLogsAfterExport, setClearLogsAfterExport] = useState(false);
  const [missionStartTime, setMissionStartTime] = useState<Date | null>(null);
  const [missionEndTime, setMissionEndTime] = useState<Date | null>(null);
  const [isMissionActive, setIsMissionActive] = useState(false); // Track if mission is currently running
  const [waitingForManual, setWaitingForManual] = useState(false); // MANUAL mode: waiting for user to press NEXT

  // Skip audit / undo support
  type SkipAuditRecord = {
    id: string;
    skipFrom: number;
    skipTo: number;
    timestamp: string;
    previousStatuses: Record<number, WpStatus | null>;
    undone?: boolean;
    undoneAt?: string | null;
  };

  const [skipHistory, setSkipHistory] = useState<SkipAuditRecord[]>([]);
  const [undoPrompt, setUndoPrompt] = useState<{
    visible: boolean;
    id?: string | null;
  }>({ visible: false, id: null });
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isBottomTableExpanded, setIsBottomTableExpanded] = useState(false);

  const [robotPanelHeight, setRobotPanelHeight] = useState(0);

  const [missionProgressPanelHeight, setMissionProgressPanelHeight] =
    useState(0);

  const { panelVisibility, setPanelVisibility, setPanelVisible } =
    useMissionProgressOverlay();
  const {
    robotStatus: isRobotStatusVisible,
    missionProgress: isMissionProgressVisible,
    distanceToTarget: isDistanceToTargetVisible,
    accuracyMonitor: isAccuracyMonitorVisible,
    missionControls: isMissionControlsVisible,
    bottom: isBottomTableVisible,
  } = panelVisibility;

  // RTK Injection overlay
  const [showRTKInjection, setShowRTKInjection] = useState(false);
  const [isQuickNtripStarting, setIsQuickNtripStarting] = useState(false);
  const [quickRtkState, setQuickRtkState] =
    useState<RtkHeadlineState>("off");
  const quickRtkStatusInFlightRef = useRef(false);
  const lastQuickRtkSocketAtRef = useRef(0);
  const [isManualPreparing, setIsManualPreparing] = useState(false);
  const [isManualDriveVisible, setIsManualDriveVisible] = useState(false);
  const missionControlsRestoreRef = useRef(false);
  const joystickSwapActiveRef = useRef(false);

  const openManualDrivePanel = useCallback(() => {
    setPanelVisibility((prev) => {
      missionControlsRestoreRef.current = prev.missionControls;
      joystickSwapActiveRef.current = true;
      return prev.missionControls ? { ...prev, missionControls: false } : prev;
    });
    setIsManualDriveVisible(true);
  }, [setPanelVisibility]);

  const closeManualDrivePanel = useCallback(() => {
    setIsManualDriveVisible(false);
  }, []);

  useEffect(() => {
    if (isManualDriveVisible) return;
    if (!joystickSwapActiveRef.current) return;
    joystickSwapActiveRef.current = false;
    if (missionControlsRestoreRef.current) {
      setPanelVisible("missionControls", true);
    }
    missionControlsRestoreRef.current = false;
  }, [isManualDriveVisible, setPanelVisible]);

  useEffect(() => {
    if (isManualDriveVisible && isMissionControlsVisible) {
      setPanelVisible("missionControls", false);
    }
  }, [isManualDriveVisible, isMissionControlsVisible, setPanelVisible]);

  const openRTKInjection = () => setShowRTKInjection(true);
  const closeRTKInjection = () => setShowRTKInjection(false);

  // Ref to track notification timeout for cleanup
  const notificationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const missionReportSignatureRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  // Use waypoints from shared context for persistence across screens
  const waypoints = missionWaypoints;
  const PINNED_COUNT = 4;
  const canonicalReportProjection = useMemo(
    () => projectBackendMissionReport(canonicalMissionReport),
    [canonicalMissionReport],
  );

  const px4LegacyStatusMap = useMemo(
    () =>
      // Live HRMS/VRMS are not stamped onto historical rows (never displayed,
      // and they made every row rebuild at telemetry rate).
      buildLegacyStatusMapFromPointMap(pointStatusMap, waypoints),
    [pointStatusMap, waypoints],
  );

  const verifiedLegacyMap = useMemo(
    () => verifiedProgressToLegacy(verifiedProgressMap),
    [verifiedProgressMap],
  );

  const effectiveStatusMap = useMemo(() => {
    const base = POINT_MISSION_ENABLED
      ? mergeLegacyStatusMap(statusMap, px4LegacyStatusMap)
      : statusMap;
    return verifiedCtx.isLoaded
      ? mergeLegacyStatusMap(base, verifiedLegacyMap)
      : base;
  }, [statusMap, px4LegacyStatusMap, verifiedLegacyMap, verifiedCtx.isLoaded]);

  /**
   * ============================================================
   * TERMINAL RPP ACCURACY FALLBACK
   * ============================================================
   *
   * pointStatusMap receives terminal state immediately from:
   *
   * - point_completed
   * - point_failed
   * - authoritative point_status snapshot reconciliation
   *
   * /api/mission/report may lag behind that terminal state.
   *
   * During that short gap, freeze the current RPP accuracy exactly
   * once for the point that just became terminal.
   *
   * IMPORTANT:
   *
   * This does NOT calculate accuracy.
   * It copies already-calculated backend/RPP telemetry.
   *
   * It also does NOT continuously follow telemetry after capture.
   */
  // Transitional live-telemetry terminal capture, driven by a store
  // subscription so it never re-renders the screen at telemetry rate.
  // Only terminal points can be captured; recomputed when point status
  // changes so the per-packet subscription does not scan every point.
  const terminalCaptureCandidates = useMemo(
    () =>
      Object.entries(pointStatusMap).filter(([, entry]) =>
        isTerminalRppAccuracyStatus(entry.status),
      ),
    [pointStatusMap],
  );
  const terminalCaptureInputsRef = useRef({
    pointStatusMap,
    px4CurrentPointIndex,
    waypoints,
    candidates: terminalCaptureCandidates,
  });
  useLayoutEffect(() => {
    terminalCaptureInputsRef.current = {
      pointStatusMap,
      px4CurrentPointIndex,
      waypoints,
      candidates: terminalCaptureCandidates,
    };
  }, [pointStatusMap, px4CurrentPointIndex, waypoints, terminalCaptureCandidates]);
  const runTerminalCaptureRef = useRef<(telemetry: RoverTelemetry) => void>(
    () => {},
  );
  runTerminalCaptureRef.current = (telemetry: RoverTelemetry) => {
    // Never freeze a retained or stale /rpp/accuracy sample.
    if (telemetry.rpp_accuracy_stream_fresh !== true) {
      return;
    }
    const { px4CurrentPointIndex, waypoints, candidates } =
      terminalCaptureInputsRef.current;
    if (candidates.length === 0) {
      return;
    }
    const currentPx4PointIndex =
      px4CurrentPointIndex;

    for (
      const [
        pointIndexText,
        entry,
      ] of candidates
    ) {
      const pointIndex =
        Number.parseInt(
          pointIndexText,
          10,
        );

      if (
        !Number.isInteger(
          pointIndex,
        )
        || pointIndex < 0
      ) {
        continue;
      }

      if (
        !isTerminalRppAccuracyStatus(
          entry.status,
        )
      ) {
        continue;
      }

      const serialNumber =
        pointIndexToSn(
          pointIndex,
          waypoints,
        );

      /*
       * Already frozen.
       *
       * Never update this value from later
       * live telemetry packets.
       */
      if (
        terminalRppAccuracyFallbackRef
          .current[
          serialNumber
        ]
      ) {
        continue;
      }

      const telemetryGoalNumber =
        Number(
          telemetry.accuracy
            ?.goal_number,
        );

      const telemetryActiveIndex =
        Number(
          telemetry.mission
            ?.active_point_index,
        );

      const telemetryActiveNumber =
        Number(
          telemetry.mission
            ?.active_point_number,
        );

      /*
       * Only capture telemetry belonging to
       * the terminal point.
       *
       * This prevents P1/P2/P3 from accidentally
       * receiving P4's final telemetry on reconnect.
       */
      const pointIdentityMatches =
        currentPx4PointIndex
          === pointIndex
        || (
          Number.isFinite(
            telemetryGoalNumber,
          )
          && Math.trunc(
            telemetryGoalNumber,
          ) === pointIndex + 1
        )
        || (
          Number.isFinite(
            telemetryActiveIndex,
          )
          && Math.trunc(
            telemetryActiveIndex,
          ) === pointIndex
        )
        || (
          Number.isFinite(
            telemetryActiveNumber,
          )
          && Math.trunc(
            telemetryActiveNumber,
          ) === pointIndex + 1
        );

      if (!pointIdentityMatches) {
        continue;
      }

      /*
       * Don't reconstruct historical terminal
       * accuracy from current rover position.
       *
       * Snapshot reconciliation normally happens
       * immediately, so five seconds gives enough
       * time for the telemetry packet to arrive.
       */
      const terminalTimeMs =
        Date.parse(
          entry.timestamp ?? "",
        );

      if (
        Number.isFinite(
          terminalTimeMs,
        )
        && Math.abs(
          Date.now()
          - terminalTimeMs
        ) > 5000
      ) {
        continue;
      }

      const snapshot =
        captureTerminalRppAccuracy(
          telemetry,
          pointIndex,
          entry.timestamp
            ?? new Date()
              .toISOString(),
        );

      if (!snapshot) {
        /*
         * Accuracy may arrive one telemetry packet
         * after the terminal status.
         *
         * Because this effect also depends on the
         * RPP telemetry fields below, it will retry
         * during the five-second capture window.
         */
        continue;
      }

      const next = {
        ...terminalRppAccuracyFallbackRef
          .current,
        [serialNumber]:
          snapshot,
      };

      terminalRppAccuracyFallbackRef.current =
        next;

      setTerminalRppAccuracyFallbackMap(
        next,
      );

      console.log(
        "[MissionReportScreen] Frozen terminal RPP accuracy",
        {
          pointIndex,
          serialNumber,

          status:
            entry.status,

          alongMm:
            snapshot
              .alongTrackErrorMm,

          crossMm:
            snapshot
              .crossTrackErrorMm,

          overallMm:
            snapshot
              .overallAccuracyMm,
        },
      );
    }
  };

  useEffect(() => {
    runTerminalCaptureRef.current(liveStore.getSnapshot().telemetry);
    return liveStore.subscribe(() =>
      runTerminalCaptureRef.current(liveStore.getSnapshot().telemetry),
    );
  }, [liveStore]);

  useEffect(() => {
    runTerminalCaptureRef.current(liveStore.getSnapshot().telemetry);
  }, [liveStore, pointStatusMap, px4CurrentPointIndex, waypoints]);

  const telemetryMissionActive = isTelemetryMissionActive(
    screenTelemetry.missionStatus,
  );

  const effectiveMissionActive = isMissionActive || telemetryMissionActive;

  const backendMissionState = String(backendMission?.state ?? "")
    .trim()
    .toUpperCase();

  // Live accuracy panel states are derived inside LiveAccuracyMonitorPanel /
  // LiveDistanceToTargetPanel from their own telemetry subscriptions.

  /**
   * Controls whether the main button displays
   * NO MISSION or START.
   */
  const backendMissionStored = isMissionStoredOnRover(backendMission);
  // BackendTrajectoryContext retains the last ready path (and its mission ID)
  // through terminal cleanup. Use that shared identity as a fallback when the
  // progress screen was not visible during the short RUNNING/COMPLETED window.
  const previewMissionId = String(preview.missionId ?? "").trim();
  const hasRetainedPreviewMission =
    previewMissionId.length > 0 && preview.points.length >= 2;
  const hasUploadedMission =
    backendMissionStored ||
    retainedMission !== null ||
    hasRetainedPreviewMission;

  const [isClearedLocally, setIsClearedLocally] = useState(false);

  useEffect(() => {
    if (
      hasUploadedMission ||
      (typeof missionUploadCompletedToken === "number" &&
        missionUploadCompletedToken > 0)
    ) {
      setIsClearedLocally(false);
    }
  }, [hasUploadedMission, missionUploadCompletedToken]);

  const effectiveHasMissionLoaded =
    !isClearedLocally && (hasUploadedMission || missionUploadConfirmed);

  const {
    isClearing: isClearingMission,
    canClear: canClearMission,
    confirmAndClear: handleClearMission,
  } = useClearMission({
    currentMission: backendMission,
    filename: backendMission?.filename ?? verifiedCtx.missionName,
    fileId: backendMission?.filename ?? verifiedCtx.missionName,
    hasMissionHint: Boolean(
      effectiveHasMissionLoaded ||
      (waypoints && waypoints.length > 0) ||
      (preview.points && preview.points.length > 0) ||
      (previousMissionData && previousMissionData.waypoints.length > 0)
    ),
    onCleared: () => {
      const oldRun = liveIdentityRef.current.runId ?? canonicalMissionReportRef.current?.mission_run_id ?? null;
      if (oldRun) staleMissionRunIdRef.current = oldRun;
      holdingForNewReportRunRef.current = true;
      liveIdentityRef.current = { missionId: null, runId: null };
      setSocketPointResults(EMPTY_POINT_RESULTS);
      resetPointStatusMap();
      clearTerminalRppAccuracyFallback();
      previousReportStatusMapRef.current = null;
      canonicalMissionReportRef.current = null;
      setCanonicalMissionReport(null);
      setIsClearedLocally(true);
      setBackendMissionState(null);
      retainedMissionRef.current = null;
      setRetainedMission(null);
      resetVerifiedProgress();
      setPreviousMissionData(null);
      setStatusMap({});
      setCurrentIndex(null);
      setMissionSnapshot({ waypoints: [] });
      setMarkingSnapshot({ waypoints: [] });
    },
  });

  /**
   * AUTO and MANUAL are both autonomous OFFBOARD
   * mission execution modes.
   *
   * MANUAL means the backend waits for NEXT after
   * each completed marking point.
   *
   * After COMPLETED/STOPPED the stored CSV stays loaded.
   * If mission-manager dropped `ready`, Start prepares
   * that CSV instead of forcing a Path Plan re-upload.
   */
  // Backend status describes the installed mission. The button only
  // offers a START request; the native ROS owner grants or refuses execution.
  // Do not gate on local authoringChanged or retained frontend waypoints.
  const canStartMission =
    connectionState === "connected" &&
    backendMission?.accepted_for_start === true &&
    backendMission?.start_available === true &&
    typeof backendMission?.mission_id === "string" &&
    backendMission.mission_id.trim().length > 0;

  /**
   * Single authoritative lifecycle view for the control buttons: the
   * Socket.IO push when it describes this exact mission run and is at least
   * as recent as the REST snapshot, otherwise REST. handleResume uses the
   * same view, so the button and the handler cannot disagree.
   */
  const effectiveLifecycle = useMemo(
    () =>
      resolveEffectiveMissionLifecycle(
        missionLifecycle,
        backendMission,
        backendMissionReceivedAtRef.current,
      ),
    [missionLifecycle, backendMission],
  );

  const isBackendMissionPaused =
    (effectiveLifecycle.state ?? backendMissionState) === "PAUSED";

  // A start/restore HTTP request can finish after the rover has already
  // transitioned through Socket.IO. Never leave the operator behind a
  // "Preparing Mission" overlay once the authoritative live lifecycle says
  // the run is active.
  useEffect(() => {
    if (!isPreparingMission) return;
    const state = String(
      effectiveLifecycle.state ||
        backendMissionState ||
        screenTelemetry.missionStatus ||
        "",
    )
      .trim()
      .toUpperCase();
    if (["RUNNING", "PAUSED", "WAITING_FOR_NEXT", "STARTING", "ARMING"].includes(state)) {
      setIsPreparingMission(false);
    }
  }, [
    isPreparingMission,
    effectiveLifecycle.state,
    backendMissionState,
    screenTelemetry.missionStatus,
  ]);

  const backendResumeAvailable = effectiveLifecycle.resumeAvailable;

  const backendPauseReason = effectiveLifecycle.pauseReason;

  const backendRtkReason = effectiveLifecycle.rtkReason;

  const askingFailDecision = effectiveLifecycle.askingFailDecision;
  const activeFailDecision =
    (effectiveLifecycle.failDecision as FailDecisionInfo | null) ??
    backendMission?.fail_decision ??
    null;
  const failRedoOnResume = effectiveLifecycle.failRedoOnResume;
  const backendNextAvailable =
    effectiveLifecycle.nextAvailable || backendMission?.next_available === true;
  const backendNextLabel =
    effectiveLifecycle.nextLabel ?? backendMission?.next_label ?? null;
  const backendNextFinishesMission =
    effectiveLifecycle.nextFinishesMission ||
    backendMission?.next_finishes_mission === true;
  const backendAutoLaserOnSec =
    effectiveLifecycle.autoLaserOnSec ??
    (typeof backendMission?.auto_laser_on_s === "number" &&
    Number.isFinite(backendMission.auto_laser_on_s)
      ? backendMission.auto_laser_on_s
      : null);
  const backendMissionTimeSec =
    effectiveLifecycle.missionTimeSec ??
    (typeof backendMission?.mission_time_s === "number" &&
    Number.isFinite(backendMission.mission_time_s)
      ? backendMission.mission_time_s
      : null);

  /**
   * Current marking-point index selected from
   * the currently active mission workflow.
   */
  const effectiveCurrentIndex = useMemo<number | null>(() => {
    const socketActiveIndex = Number(
      backendMission?.active_point_index ?? backendMission?.current_point_index,
    );
    if (Number.isInteger(socketActiveIndex) && socketActiveIndex >= 0) {
      return socketActiveIndex;
    }

    if (POINT_MISSION_ENABLED && px4CurrentPointIndex !== null) {
      return px4CurrentPointIndex;
    }
    /*
     * Canonical Mission Report active point
     * has first priority for the table.
     */
    if (canonicalReportProjection?.activeIndex != null) {
      return canonicalReportProjection.activeIndex;
    }

    if (verifiedCtx.isLoaded && verifiedTargetIndex !== null) {
      return verifiedTargetIndex;
    }

    return currentIndex;
  }, [
    backendMission?.active_point_index,
    backendMission?.current_point_index,
    canonicalReportProjection,
    verifiedCtx.isLoaded,
    verifiedTargetIndex,
    px4CurrentPointIndex,
    currentIndex,
  ]);

  frontendCounterPointContextRef.current = {
    activeIndex: effectiveCurrentIndex,
    activeFailDecision,
  };

  /**
   * Mission Report uses only stored waypoint results.
   *
   * Live rover-to-target distance is displayed separately
   * by DistanceToTargetCard and must not overwrite report accuracy.
   */
  // O(1) canonical lookup per waypoint (was an O(N) find per row: O(N^2)).
  const canonicalPointsBySequence = useMemo(() => {
    const bySequence = new Map<
      number,
      NonNullable<CanonicalMissionReport["points"]>[number]
    >();
    for (const point of canonicalMissionReport?.points ?? []) {
      bySequence.set(Number(point.sequence), point);
    }
    return bySequence;
  }, [canonicalMissionReport]);

  const previousReportStatusMapRef = useRef<Record<number, WpStatus> | null>(null);

  const reportStatusMap = useMemo<Record<number, WpStatus>>(() => {
    const next: Record<number, WpStatus> = {};

    for (const [waypointIndex, waypoint] of waypoints.entries()) {
      // Backend report points are sequenced P0001, P0002, ... in mission
      // order. `waypoint.sn` comes from the editable Path Plan ID and can
      // contain gaps, so it must not be used to look up backend point data.
      const pointNumber = waypointIndex + 1;
      // Keep a terminal row while the backend transitions from the live
      // mission to its persisted terminal report. The active mission slot is
      // intentionally cleared during that transition, so without this small
      // bridge the last point can briefly lose its status/survey/remark.
      const previousRow = previousReportStatusMapRef.current?.[waypoint.sn];
      const previousRowIsTerminal = [
        "completed",
        "failed",
        "skipped",
        "aborted",
        "stopped",
        "mission_end",
      ].includes(String(previousRow?.status ?? ""));
      const liveRunId = String(backendMission?.mission_run_id ?? "").trim();
      const reportRunId = String(canonicalMissionReport?.mission_run_id ?? "").trim();
      const canonicalMatchesLiveRun =
        !holdingForNewReportRunRef.current &&
        !isStartingMission &&
        Boolean(liveRunId) &&
        Boolean(reportRunId) &&
        liveRunId === reportRunId;
      const reportRow = canonicalMatchesLiveRun
        ? canonicalReportProjection?.statusMap[pointNumber]
        : undefined;

      const runtimeRow = isStartingMission
        ? undefined
        : effectiveStatusMap[waypoint.sn];

      const reconciledRow =
        reconcileMissionReportRow(
          reportRow,
          runtimeRow,
        );

      // DYX KEEP RPP ADD RAW LIVE
      //
      // Keep the original table contract:
      //   REMARK = RPP Along | Cross | Overall
      // Add only one independent column:
      //   RAW GNSS = CSV-vs-raw-GNSS radial/overall error
      //
      // No frontend accuracy calculation is performed.
      const pointId =
        `P${String(pointNumber).padStart(4, "0")}`;

      const canonicalPoint =
        canonicalMatchesLiveRun
          ? canonicalPointsBySequence.get(pointNumber)
          : undefined;

      /*
       * Fast final-point RPP fallback.
       *
       * rover_backend puts the exact terminal point result into
       * mission.point_results immediately when the point event arrives.
       * Use that stored RPP result while /api/mission/report catches up.
       * This is copy/format only; no accuracy is reconstructed.
       */
      // Newest current-run result wins, whichever transport delivered it.
      const runtimePointResult = isStartingMission
        ? undefined
        : newerPointResult(
            currentRunSocketPointResults[pointId],
            currentRunBackendPointResults.byId.get(pointId) ??
              currentRunBackendPointResults.byIndex.get(waypointIndex),
          );

      const runtimePointAccuracy =
        runtimePointResult &&
        typeof runtimePointResult === "object"
          ? (
              runtimePointResult as {
                accuracy?: unknown;
                received_at?: unknown;
              }
            ).accuracy
          : undefined;

      const runtimeAccuracy =
        runtimePointAccuracy &&
        typeof runtimePointAccuracy === "object"
          ? runtimePointAccuracy as Record<string, unknown>
          : null;

      // DYX RAW GNSS SAME RPP POINT
      //
      // RPP and RAW GNSS now come from the SAME point_results[Pxxxx]
      // accuracy object. This prevents RAW GNSS from using a separately
      // indexed live snapshot while RPP is already tied to the exact point.
      //
      // No frontend geometry is calculated here.
      const runtimeSurveyCandidate =
        runtimePointResult ?? runtimeAccuracy?.survey;

      const reportSurveyCandidate =
        canonicalPoint ?? undefined;

      const backendWaypointSnapshot =
        backendMission?.waypoint_survey_snapshots?.[pointId];

      const surveySnapshot: RawGnssSurveySnapshot | null =
        pickBestRawGnssSurvey(
          extractRawGnssSurvey(runtimeSurveyCandidate),
          extractRawGnssSurvey(reportSurveyCandidate),
          extractRawGnssSurvey(backendWaypointSnapshot),
          extractRawGnssSurvey((runtimeRow as any)?.survey),
          // A missing/unavailable follow-up payload must never erase a real
          // frozen RAW GNSS measurement already displayed for this run.
          previousRowIsTerminal ? previousRow?.survey : null,
        );

      // DYX FINAL POINT RUNTIME STATUS
      //
      // Use backend mission.point_results to promote the final table row
      // immediately while /api/mission/report is still catching up.
      // Only true final outcomes are mapped here.
      const runtimePointOutcome =
        runtimePointResult &&
        typeof runtimePointResult === "object"
          ? String(
              (
                runtimePointResult as {
                  point_outcome?: unknown;
                }
              ).point_outcome ?? "",
            )
              .trim()
              .toUpperCase()
          : "";

      const runtimeTerminalStatus:
        "completed" | "failed" | "skipped" | null =
        runtimePointOutcome === "COMPLETED"
          ? "completed"
          : runtimePointOutcome === "FAILED"
            ? "failed"
            : runtimePointOutcome === "SKIPPED"
              ? "skipped"
              : null;

      const runtimeReceivedAt =
        runtimePointResult &&
        typeof runtimePointResult === "object" &&
        typeof (
          runtimePointResult as {
            received_at?: unknown;
          }
        ).received_at === "string"
          ? (
              runtimePointResult as {
                received_at: string;
              }
            ).received_at
          : undefined;

      const runtimeTerminalRow =
        runtimeTerminalStatus !== null
          ? {
              reached:
                runtimeTerminalStatus === "completed" ||
                runtimeTerminalStatus === "failed",

              marked:
                runtimeTerminalStatus === "completed",

              status:
                runtimeTerminalStatus,

              timestamp:
                runtimeReceivedAt,
            }
          : undefined;

      // A terminal Socket.IO result is the live authority.  REST reports are
      // intentionally allowed to lag, but may still supply their RPP remark.
      const displayRow = runtimeTerminalRow
        ? {
            ...reconciledRow,
            ...runtimeTerminalRow,
            remark: reconciledRow?.remark ?? "Along — | Cross — | Overall —",
          }
        : reconciledRow ??
          (previousRowIsTerminal && !holdingForNewReportRunRef.current && !isStartingMission
            ? previousRow
            : null);

      const runtimeAlong =
        typeof runtimeAccuracy?.along_track_error_mm === "number" &&
        Number.isFinite(runtimeAccuracy.along_track_error_mm)
          ? runtimeAccuracy.along_track_error_mm
          : null;

      const runtimeCross =
        typeof runtimeAccuracy?.cross_track_error_mm === "number" &&
        Number.isFinite(runtimeAccuracy.cross_track_error_mm)
          ? runtimeAccuracy.cross_track_error_mm
          : null;

      const rawRuntimeOverall =
        runtimeAccuracy?.overall_accuracy_mm ?? runtimeAccuracy?.radial_error_mm;
      const runtimeOverall =
        typeof rawRuntimeOverall === "number" &&
        Number.isFinite(rawRuntimeOverall)
          ? rawRuntimeOverall
          : null;

      const runtimeRppFallback:
        TerminalRppAccuracySnapshot | undefined =
        runtimeAccuracy?.measurement_source ===
          "RPP_TERMINAL_RESULT" &&
        runtimeAccuracy.available === true &&
        runtimeAlong !== null &&
        runtimeCross !== null &&
        runtimeOverall !== null
          ? {
              pointIndex: waypointIndex,
              alongTrackErrorMm: runtimeAlong,
              crossTrackErrorMm: runtimeCross,
              overallAccuracyMm: runtimeOverall,
              capturedAt: new Date().toISOString(),
            }
          : undefined;

      // Authority: the exact RPP_TERMINAL_RESULT carried by the current-run
      // point result outranks everything; the transitional live-telemetry
      // capture is used only when no exact result or canonical remark exists.
      const exactRemark = runtimeRppFallback
        ? formatTerminalRppAccuracy(runtimeRppFallback)
        : null;
      const rppFallback = terminalRppAccuracyFallbackMap[waypoint.sn];

      const resolvedPositionErrorCm =
        runtimeOverall !== null
          ? runtimeOverall / 10
          : typeof displayRow?.position_error_cm === "number" &&
            Number.isFinite(displayRow.position_error_cm)
            ? displayRow.position_error_cm
            : typeof canonicalPoint?.accuracy?.overall_accuracy_mm === "number" &&
              Number.isFinite(canonicalPoint.accuracy.overall_accuracy_mm)
              ? canonicalPoint.accuracy.overall_accuracy_mm / 10
                : typeof (canonicalPoint?.accuracy as any)?.radial_error_mm === "number" &&
                  Number.isFinite((canonicalPoint?.accuracy as any).radial_error_mm)
                  ? (canonicalPoint?.accuracy as any).radial_error_mm / 10
                  : surveySnapshot?.available === true &&
                    typeof surveySnapshot.radial_error_mm === "number" &&
                    Number.isFinite(surveySnapshot.radial_error_mm)
                    ? surveySnapshot.radial_error_mm / 10
                    : typeof rppFallback?.overallAccuracyMm === "number" &&
                  Number.isFinite(rppFallback.overallAccuracyMm)
                  ? rppFallback.overallAccuracyMm / 10
                  : previousRowIsTerminal &&
                    typeof previousRow?.position_error_cm === "number" &&
                    Number.isFinite(previousRow.position_error_cm)
                    ? previousRow.position_error_cm
                    : undefined;

      const pointCounterOverlay = getFrontendPointCounterOverlay(
        frontendRunCountersRef.current,
        waypoint.sn,
        pointNumber,
      );

      if (displayRow) {
        next[waypoint.sn] = {
          reached:
            displayRow.reached,

          marked:
            displayRow.marked,

          status:
            displayRow.status,

          timestamp:
            displayRow.timestamp,

          // Restore original RPP table output exactly:
          // Along ... | Cross ... | Overall ...
          remark:
            exactRemark ??
            selectMissionReportRemark(
              displayRow.remark,
              rppFallback,
            ),

          ...(resolvedPositionErrorCm !== undefined
            ? { position_error_cm: resolvedPositionErrorCm }
            : {}),

          // Independent RAW GNSS value for the new column only.
          survey:
            surveySnapshot,
          ...pointCounterOverlay,
        };

        continue;
      }

      /*
       * No canonical row yet. A terminal RPP fallback may already exist,
       * especially for the final point while the report is checkpointing.
       */
      next[waypoint.sn] = {
        reached: false,
        marked: false,

        status: "pending",

        remark:
          exactRemark ??
          selectMissionReportRemark(
            null,
            rppFallback,
          ),

        ...(resolvedPositionErrorCm !== undefined
          ? { position_error_cm: resolvedPositionErrorCm }
          : {}),

        survey:
          surveySnapshot,
        ...pointCounterOverlay,
      };
    }

    // Unchanged rows keep their identity; an unchanged rebuild returns the
    // previous map so WaypointsTable does no work at all.
    const shared = shareUnchangedRows(previousReportStatusMapRef.current, next);
    previousReportStatusMapRef.current = shared;
    return shared;
  }, [
    waypoints,
    canonicalReportProjection,
    canonicalMissionReport,
    canonicalPointsBySequence,
    currentRunBackendPointResults,
    currentRunSocketPointResults,
    backendMission?.waypoint_survey_snapshots,
    effectiveStatusMap,
    terminalRppAccuracyFallbackMap,
    frontendRunCountersVersion,
  ]);

  // Development instrumentation: point event received -> row committed.
  useEffect(() => {
    for (const entry of Object.values(socketPointResults)) {
      markPointRowDisplayed(`${entry.runId}:${entry.pointId}`);
    }
  }, [reportStatusMap, socketPointResults]);

  const effectiveWaitingForManual = effectiveLifecycle.state === "WAITING_FOR_NEXT";

  // Check if showing previous mission data
  const isShowingPreviousMission =
    previousMissionData &&
    !isMissionActive &&
    Object.keys(statusMap).length === 0;

  // Refs to store latest values for mission event handler (prevents stale closures)
  const waypointsRef = useRef(waypoints);
  const statusMapRef = useRef(statusMap);
  const reportStatusMapRef = useRef<Record<number, WpStatus>>({});
  const missionStartTimeRef = useRef(missionStartTime);
  const missionEndTimeRef = useRef(missionEndTime);
  const isMissionActiveRef = useRef(isMissionActive);
  const modeRef = useRef(mode);
  const missionModeRef = useRef(missionMode);
  // Always the latest live telemetry, read on demand (no render dependency).
  const telemetryRef = useMemo(
    () => ({
      get current(): RoverTelemetry {
        return liveStore.getSnapshot().telemetry;
      },
    }),
    [liveStore],
  );

  // Keep refs in sync with state
  useEffect(() => {
    waypointsRef.current = waypoints;
  }, [waypoints]);

  useEffect(() => {
    statusMapRef.current = statusMap;
  }, [statusMap]);

  useEffect(() => {
    reportStatusMapRef.current = reportStatusMap;
  }, [reportStatusMap]);

  useEffect(() => {
    missionStartTimeRef.current = missionStartTime;
  }, [missionStartTime]);

  useEffect(() => {
    missionEndTimeRef.current = missionEndTime;
  }, [missionEndTime]);

  useEffect(() => {
    isMissionActiveRef.current = isMissionActive;
  }, [isMissionActive]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    missionModeRef.current = missionMode;
  }, [missionMode]);

  const showNotification = (
    type: "success" | "error" | "info",
    title: string,
    message?: string,
    duration = 3000,
  ) => {
    // Clear any existing notification timeout to prevent memory leaks
    if (notificationTimeoutRef.current) {
      clearTimeout(notificationTimeoutRef.current);
    }

    setNotification({ visible: true, type, title, message });
    notificationTimeoutRef.current = setTimeout(() => {
      if (mountedRef.current) {
        setNotification((prev) => ({ ...prev, visible: false }));
      }
      notificationTimeoutRef.current = null;
    }, duration);
  };

  const dismissNotification = useCallback(() => {
    if (notificationTimeoutRef.current) {
      clearTimeout(notificationTimeoutRef.current);
      notificationTimeoutRef.current = null;
    }
    setNotification((previous) => ({ ...previous, visible: false }));
  }, []);

  const refreshBackendMission = useCallback(async (): Promise<void> => {
    if (isOfflineMode()) {
      return;
    }

    try {
      const requestStartedAt = Date.now();
      const generation = commandGenerationRef.current;
      const response = await getMissionStatus();
      if (
        generation !== commandGenerationRef.current ||
        stopFencePhaseRef.current === "request_in_flight"
      ) {
        return;
      }

      if (!response?.success || !response?.mission) {
        return;
      }

      const mission = response.mission;

      // A REST snapshot that was in flight while a newer socket packet for
      // the SAME mission/run was accepted is older; do not let it roll the
      // lifecycle back. An identity change is always accepted.
      const current = backendMissionRef.current;
      const sameIdentity =
        current !== null &&
        String(current.mission_id ?? "") === String(mission.mission_id ?? "") &&
        String(current.mission_run_id ?? "") === String(mission.mission_run_id ?? "");
      if (sameIdentity && lastSocketMissionStatusAtRef.current > requestStartedAt) {
        return;
      }

      // Strip stale point_results only if the backend still returns the stale
      // previous run ID (or while holding with no mission_run_id yet).
      const incomingRunId = String(mission.mission_run_id ?? "").trim();
      const isStaleRun =
        (staleMissionRunIdRef.current != null &&
          incomingRunId === staleMissionRunIdRef.current) ||
        (holdingForNewReportRunRef.current && !incomingRunId);
      const missionToSet = isStaleRun
        ? { ...mission, point_results: {}, run_end: undefined }
        : mission;

      setBackendMission(missionToSet, { fresh: true });

      const state = String(mission.state ?? "")
        .trim()
        .toUpperCase();

      const executionMode = String(mission.execution_mode ?? "")
        .trim()
        .toUpperCase();

      /*
       * Keep AUTO/MANUAL UI synchronized with mission_manager.
       */
      if (executionMode === "AUTO" || executionMode === "MANUAL") {
        setMode(executionMode);
      }

      /*
       * MANUAL mission waits here after finishing one marking point.
       */
      setWaitingForManual(state === "WAITING_FOR_NEXT");

      /*
       * Backend is the source of truth for whether the mission
       * is currently active.
       */
      if (
        state === "RUNNING" ||
        state === "PAUSED" ||
        state === "WAITING_FOR_NEXT"
      ) {
        setIsMissionActive(true);
      } else if (
        state === "READY" ||
        state === "PREPARING" ||
        state === "EMPTY" ||
        state === "COMPLETED" ||
        state === "ERROR" ||
        state === "STOPPED" ||
        state === "FAULT"
      ) {
        setIsMissionActive(false);
      }

    } catch (error) {
      /*
       * IMPORTANT:
       * Do not erase the previous valid mission state because one
       * 500 ms status request failed.
       *
       * connectionState already handles actual disconnection.
       */
      console.warn(
        "[MissionReportScreen] Mission status refresh failed:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }, [setBackendMission]);

  // The hidden direct-upload host already completed successfully. Do not wait
  // for the normal 15-second polling cadence before replacing Upload with the
  // available mission actions on the modern home.
  useEffect(() => {
    if (missionUploadCompletedToken < 1) return;
    void Promise.all([refreshBackendMission(), refreshNow()]);
  }, [missionUploadCompletedToken, refreshBackendMission, refreshNow]);

  const refreshCanonicalMissionReport = useCallback(async (): Promise<void> => {
    if (isOfflineMode()) {
      return;
    }

    try {
      const response = await getMissionReport();

      if (!response?.success) {
        return;
      }

      if (response.available === true && response.report) {
        const accept = shouldAcceptCanonicalReport({
          incomingRunId: response.report.mission_run_id,
          staleRunId: staleMissionRunIdRef.current,
          holdingForNewRun: holdingForNewReportRunRef.current,
        });

        if (!accept) {
          return;
        }

        holdingForNewReportRunRef.current = false;
        staleMissionRunIdRef.current = null;
        canonicalMissionReportRef.current = response.report;
        setCanonicalMissionReport(response.report);
      } else if (!holdingForNewReportRunRef.current) {
        canonicalMissionReportRef.current = null;
        setCanonicalMissionReport(null);
      }
    } catch (error) {
      /*
       * Do not destroy the last valid
       * report because one request failed.
       */
      console.warn(
        "[MissionReportScreen] " + "Mission report refresh failed:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }, []);

  // Canonical report reads are confirmation/hydration only. The coalescer
  // never pushes its timer back, so a burst of requests still refreshes
  // within LIVE_REPORT_REFRESH_DELAY_MS of the first one.
  const refreshCanonicalNowRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    refreshCanonicalNowRef.current = () => {
      if (!isVisible || connectionState !== "connected" || isOfflineMode()) return;
      void Promise.all([refreshBackendMission(), refreshCanonicalMissionReport()]);
    };
  }, [isVisible, connectionState, refreshBackendMission, refreshCanonicalMissionReport]);
  const liveReportRefreshRef = useRef<CoalescedRefresh | null>(null);
  if (liveReportRefreshRef.current === null) {
    liveReportRefreshRef.current = new CoalescedRefresh({
      delayMs: LIVE_REPORT_REFRESH_DELAY_MS,
      run: () => refreshCanonicalNowRef.current(),
    });
  }

  const refreshLiveMarkingPoints = useCallback(() => {
    if (!isVisible || connectionState !== "connected" || isOfflineMode()) return;
    liveReportRefreshRef.current?.request();
  }, [connectionState, isVisible]);

  useEffect(
    () => () => {
      liveReportRefreshRef.current?.cancel();
    },
    [],
  );

  // Returning to the foreground may follow missed Socket.IO events even when
  // the socket never reported a disconnect: re-hydrate once from REST.
  // (Socket reconnects re-hydrate through the connectionState effects.)
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") refreshLiveMarkingPoints();
    });
    return () => subscription.remove();
  }, [refreshLiveMarkingPoints]);

  // Terminal point events are the meaningful trigger for a canonical
  // confirmation read. Row state itself is already updated from the event.
  useEffect(() => {
    if (!isVisible || !socket || connectionState !== "connected") return;
    const handler = () => refreshLiveMarkingPoints();
    const names = ["point_completed", "point_failed", "point_skipped"] as const;
    names.forEach((name) => socket.on(name, handler));
    const onGenericPointEvent = (payload: unknown) => {
      if (isTerminalPointEventPayload(payload)) refreshLiveMarkingPoints();
    };
    socket.on("point_event", onGenericPointEvent);
    return () => {
      names.forEach((name) => socket.off(name, handler));
      socket.off("point_event", onGenericPointEvent);
    };
  }, [isVisible, socket, connectionState, refreshLiveMarkingPoints]);

  /*
   * ============================================================
   * MISSION STATUS SYNCHRONIZATION
   * ============================================================
   *
   * LOAD MISSION is asynchronous:
   *
   * PREPARING
   *   ↓
   * trajectory_generator READY
   *   ↓
   * mission_manager accepts complete trajectory
   *   ↓
   * READY
   *
   * Therefore Mission Report must continue checking state instead
   * of reading it only once.
   */
  useEffect(() => {
    if (!isVisible || connectionState !== "connected" || isOfflineMode()) {
      return;
    }

    let cancelled = false;
    let requestInFlight = false;

    const pollMission = async () => {
      if (cancelled || requestInFlight) {
        return;
      }

      requestInFlight = true;

      try {
        await refreshBackendMission();
      } finally {
        requestInFlight = false;
      }
    };

    /*
     * Immediate read when opening Mission Report.
     */
    void pollMission();

    /*
     * Continue synchronizing.
     *
     * Fast operator display refresh.
     * Backend already owns the data; this only shortens UI observation latency.
     */
    const timer = setInterval(() => {
      void pollMission();
    }, 2_000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isVisible, connectionState, refreshBackendMission]);

  /*
   * ============================================================
   * CANONICAL MISSION REPORT SYNCHRONIZATION
   * ============================================================
   *
   * Mission Report point status + terminal
   * RPP accuracy comes only from:
   *
   * GET /api/mission/report
   */
  useEffect(() => {
    if (!isVisible || connectionState !== "connected" || isOfflineMode()) {
      return;
    }

    let cancelled = false;
    let requestInFlight = false;

    const pollReport = async () => {
      if (cancelled || requestInFlight) {
        return;
      }

      requestInFlight = true;

      try {
        await refreshCanonicalMissionReport();
      } finally {
        requestInFlight = false;
      }
    };

    /*
     * Immediate first request.
     */
    void pollReport();

    /*
     * Keep terminal RPP/report rows close to live runtime state.
     * The in-flight guard prevents overlapping requests.
     */
    const timer = setInterval(() => {
      void pollReport();
    }, 30_000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isVisible, connectionState, refreshCanonicalMissionReport]);

  useEffect(() => {
    canonicalMissionReportRef.current = canonicalMissionReport;
  }, [canonicalMissionReport]);

  useEffect(() => {
    const attemptId = startTimingAttemptRef.current;
    if (!attemptId || !isMissionActive) {
      return;
    }

    const phase = backendMissionState || String(screenTelemetry.missionStatus ?? "");
    if (!phase || lastLoggedStartPhaseRef.current === phase) {
      return;
    }

    lastLoggedStartPhaseRef.current = phase;
    logMissionStartTiming(attemptId, "backend_phase", phase);
  }, [
    backendMissionState,
    screenTelemetry.missionStatus,
    isMissionActive,
  ]);

  // First-motion start timing, checked on position updates without
  // re-rendering the screen.
  const checkFirstMotionRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    checkFirstMotionRef.current = () => {
      const attemptId = startTimingAttemptRef.current;
      const origin = startOriginRef.current;
      if (
        !attemptId ||
        !origin ||
        firstMotionLoggedRef.current ||
        !isMissionActive
      ) {
        return;
      }

      const roverPosition = liveStore.getSnapshot().roverPosition;
      const lat = roverPosition?.lat ?? 0;
      const lon = roverPosition?.lng ?? 0;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return;
      }

      const moved =
        Math.abs(lat - origin.lat) > 0.00001 ||
        Math.abs(lon - origin.lon) > 0.00001;
      if (!moved) {
        return;
      }

      firstMotionLoggedRef.current = true;
      logMissionStartTiming(
        attemptId,
        "first_motion",
        `lat=${lat.toFixed(7)} lon=${lon.toFixed(7)}`,
      );
      };
  });
  useEffect(() => {
    checkFirstMotionRef.current();
    return liveStore.subscribe(() => checkFirstMotionRef.current());
  }, [liveStore, isMissionActive]);

  const refreshQuickNtripStatus = useCallback(async () => {
    if (connectionState !== "connected") {
      setQuickRtkState("rover_offline");
      return;
    }

    if (quickRtkStatusInFlightRef.current) {
      return;
    }

    quickRtkStatusInFlightRef.current = true;

    try {
      const response = await getRtkStatus();
      const view = toRtkControlView(response, { connected: true });
      setQuickRtkState(view.headline);
    } catch {
      setQuickRtkState("rover_offline");
    } finally {
      quickRtkStatusInFlightRef.current = false;
    }
  }, [connectionState]);

  // Quick RTK badge: the socket rtk_status stream (~1 Hz, same body as
  // GET /api/rtk/status); the REST poll only runs while that stream is silent.
  useEffect(() => {
    if (!isVisible || !socket || connectionState !== "connected") {
      return undefined;
    }
    const handleRtkStatus = (payload: unknown) => {
      const status = unwrapRtkStatus(payload as Parameters<typeof unwrapRtkStatus>[0]);
      if (!status) return;
      const view = toRtkControlView(status, { connected: true });
      lastQuickRtkSocketAtRef.current = Date.now();
      setQuickRtkState(view.headline);
    };
    socket.on("rtk_status", handleRtkStatus);
    return () => {
      socket.off("rtk_status", handleRtkStatus);
    };
  }, [isVisible, socket, connectionState]);

  useEffect(() => {
    if (
      !isVisible ||
      connectionState !== "connected" ||
      showRTKInjection
    ) {
      return undefined;
    }

    void refreshQuickNtripStatus();

    const timer = setInterval(() => {
      if (Date.now() - lastQuickRtkSocketAtRef.current < 3000) return;
      void refreshQuickNtripStatus();
    }, 3000);

    return () => clearInterval(timer);
  }, [
    connectionState,
    isVisible,
    refreshQuickNtripStatus,
    showRTKInjection,
  ]);

  const handleQuickStartNtrip = async () => {
    if (isQuickNtripStarting) return;

    setIsQuickNtripStarting(true);

    try {
      const response = await getRtkStatus();
      const view = toRtkControlView(response, {
        connected: connectionState === "connected",
      });

      setQuickRtkState(view.headline);

      const decision = decideMissionRtkQuickStart({
        connected: connectionState === "connected",
        activeProfileId: view.activeProfileId,
        correctionSource: view.correctionSource,
        loraConfigured: view.loraConfigured,
      });

      if (decision === "offline") {
        Alert.alert(
          "Rover Offline",
          "Connect to the rover before starting RTK.",
        );
        return;
      }

      if (decision === "open_config") {
        openRTKInjection();
        return;
      }

      // A running/transitional/error lifecycle is status-only here.
      // Mission Progress must never issue a duplicate start.
      if (!view.canStart) {
        return;
      }

      const intent = await startRtk();

      if (intent?.persisted?.desired_state === "RUNNING") {
        setQuickRtkState("start_requested");
      }

      showNotification(
        "success",
        "RTK Start Requested",
        intent.message ||
          "Desired RUNNING accepted. Waiting for backend status.",
      );
    } catch (err) {
      const message = getRtkFailureMessage(err, "Failed to start RTK.");
      showNotification("error", "RTK Start Failed", message, 5000);
      Alert.alert("RTK Start Failed", message);
    } finally {
      setIsQuickNtripStarting(false);
      void refreshQuickNtripStatus();
    }
  };

  const handleOpenManualDrive = async () => {
    if (isManualPreparing) return;

    if (JOYSTICK_OFFLINE_UI_PREVIEW_BYPASS && isOfflineMode()) {
      openManualDrivePanel();
      return;
    }

    setIsManualPreparing(true);
    try {
      const liveTelemetry = liveStore.getSnapshot().telemetry;
      const currentMode = String(liveTelemetry.state?.mode || "").toUpperCase();
      if (currentMode !== "MANUAL") {
        console.log(
          "[ManualDrive] Setting mode to MANUAL from",
          currentMode || "UNKNOWN",
        );
        const modeResponse = await setManualMode();
        if (!modeResponse.success) {
          const message =
            modeResponse.message || "Unable to switch vehicle to MANUAL mode.";
          showNotification("error", "Manual Mode Failed", message, 5000);
          Alert.alert("Manual Mode Failed", message);
          return;
        }
      }

      if (!liveTelemetry.state?.armed) {
        console.log("[ManualDrive] Arming vehicle before opening joystick");
        const armResponse = await armVehicle();
        if (!armResponse.success) {
          const message = armResponse.message || "Unable to arm vehicle.";
          showNotification("error", "Arm Failed", message, 5000);
          Alert.alert("Arm Failed", message);
          return;
        }
      }

      openManualDrivePanel();
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Unable to prepare manual control.";
      console.error("[ManualDrive] Prepare failed", err);
      showNotification("error", "Manual Control Failed", message, 5000);
      Alert.alert("Manual Control Failed", message);
    } finally {
      setIsManualPreparing(false);
    }
  };

  // Check for missing Block/Row/Pile fields in waypoints
  const checkMissingFields = (): string[] => {
    const missing: string[] = [];
    let hasRow = false;
    let hasBlock = false;
    let hasPile = false;

    waypoints.forEach((wp) => {
      if (wp.row) hasRow = true;
      if (wp.block) hasBlock = true;
      if (wp.pile) hasPile = true;
    });

    if (!hasRow) missing.push("Row");
    if (!hasBlock) missing.push("Block");
    if (!hasPile) missing.push("Pile");

    return missing;
  };

  // Auto-assign sequence numbers to missing fields
  const handleAutoAssignSequence = () => {
    setShowAutoAssignDialog(false);

    try {
      const updatedWaypoints = waypoints.map((wp, idx) => ({
        ...wp,
        row: wp.row || `R${idx + 1}`,
        block: wp.block || "B1",
        pile: wp.pile || `${idx + 1}`,
      }));

      setMissionWaypoints(updatedWaypoints);
      showNotification(
        "success",
        "Success",
        "Sequence numbers auto-assigned successfully!",
      );

      if (mountedRef.current) {
        setShowWaypointPreviewDialog(true);
      }
    } catch (error) {
      console.error("[MissionReportScreen] Auto-assign error:", error);
      showNotification(
        "error",
        "Error",
        "Failed to auto-assign sequence numbers",
      );
    }
  };

  // Proceed without auto-assignment
  const handleProceedWithoutAssign = () => {
    setShowAutoAssignDialog(false);
    setShowWaypointPreviewDialog(true);
  };

  // Confirm and upload through the canonical backend mission flow.
  const handleConfirmUpload = async () => {
    setShowWaypointPreviewDialog(false);
    setIsUploadingMission(true);
    invalidateForUpload();

    try {
      console.log("[MissionReportScreen] Uploading mission through the canonical CSV endpoint...");
      const csvEscape = (value: unknown) => {
        const text = String(value ?? "");
        return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
      };
      const csv = [
        "latitude,longitude,alt,block,row,pile",
        ...waypoints.map((wp) =>
          [wp.lat, wp.lon, wp.alt, wp.block, wp.row, wp.pile]
            .map(csvEscape)
            .join(","),
        ),
        "",
      ].join("\n");
      const cacheDirectory = FileSystem.cacheDirectory;
      if (!cacheDirectory) throw new Error("Temporary storage is unavailable.");
      const temporaryFileUri = `${cacheDirectory}mission-progress-${Date.now()}.csv`;
      await FileSystem.writeAsStringAsync(temporaryFileUri, csv, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      let result: Awaited<ReturnType<typeof uploadMissionCsv>>;
      try {
        result = await uploadMissionCsv({
          file: { uri: temporaryFileUri, name: "mission.csv", mimeType: "text/csv", lastModified: Date.now() },
          extensionMode: "DISABLE",
        });
      } finally {
        await FileSystem.deleteAsync(temporaryFileUri, { idempotent: true }).catch(() => undefined);
      }

      if (result.success) {
        console.log("[MissionReportScreen] Mission uploaded successfully");
        // The canonical mission is now owned by MissionContext/backend status.
        setIsMissionActive(false);
        setStatusMap({});
        setMissionStartTime(null);
        setMissionEndTime(null);
        setCurrentIndex(null);
        // Defensive redundancy: the progress hook also resets on mission-id
        // change, but clear here too so a replacement upload can never show the
        // previous mission's target progress.
        resetVerifiedProgress();
        clearVerifiedTerminal();
        showNotification(
          "success",
          "Success",
          "Mission uploaded successfully!",
        );

        await refreshBackendMission();
        await refreshNow();
      } else {
        resumePreviewAfterFailedUpload();
        void refreshNow();
        console.error("[MissionReportScreen] Upload failed:", result.message);
        showNotification(
          "error",
          "Upload Failed",
          result.message ?? "Failed to upload mission",
        );
      }
    } catch (error) {
      resumePreviewAfterFailedUpload();
      void refreshNow();
      console.error("[MissionReportScreen] Upload Error:", error);
      const message = error instanceof Error && error.message.trim()
        ? error.message
        : "The rover did not accept the mission upload.";
      showNotification("error", "Upload Failed", message, 6000);
    } finally {
      setIsUploadingMission(false);
    }
  };

  // Debug waypoints setup
  React.useEffect(() => {
    missionLog("[MissionReportScreen] Waypoints updated:", {
      count: waypoints.length,
      waypoints: waypoints.map((wp) => ({ sn: wp.sn, status: wp.status })),
    });
  }, [waypoints]);

  // Debug current waypoint tracking
  React.useEffect(() => {
    const currentWaypointNumber =
      currentIndex !== null ? currentIndex + 1 : null;
    missionLog("[MissionReportScreen] Current waypoint tracking:", {
      currentIndex,
      currentWaypointNumber,
      waypoints_count: waypoints.length,
      target_waypoint: currentWaypointNumber
        ? waypoints.find((wp) => wp.sn === currentWaypointNumber)
        : null,
    });
  }, [currentIndex, waypoints]);

  // LIVE UPDATE FIX: Fetch fresh statusMap when component mounts or focus returns (handles tab switching)
  // This ensures table shows live data instead of stale/memorized data
  useEffect(() => {
    console.log(
      "[MissionReportScreen] 🔄 Component mounted/focused - verifying live data",
    );
    // StatusMap is updated via real-time socket events
    // No explicit fetch needed - socket listener will update it
    // This useEffect serves as a lifecycle marker for debugging
  }, []);

  // STALE STATUS CLEANUP: Clear old waypoint statuses that are no longer current
  // When rover moves from point 5 to point 9, clear marks from points that won't be revisited
  useEffect(() => {
    if (!isMissionActive || waypoints.length === 0 || currentIndex === null)
      return;

    // Only clean up old statuses during active missions
    const currentWaypointSn = currentIndex + 1; // Convert 0-based index to 1-based SN

    // Use ref to read latest statusMap without it being a dependency (prevents self-triggering loop)
    const currentStatusMap = statusMapRef.current;
    const newStatusMap = { ...currentStatusMap };
    let hasChanges = false;

    Object.keys(currentStatusMap).forEach((snStr) => {
      const sn = parseInt(snStr, 10);
      const status = currentStatusMap[sn];

      // Keep statuses that are completed or skipped (mission history)
      if (status?.status === "completed" || status?.status === "skipped") {
        return; // Keep this entry
      }

      // Only clean up 'loading' status for waypoints that are no longer current
      // IMPORTANT: Never delete 'reached' or 'marked' — waypoint_marked fires AFTER currentIndex
      // advances, so deleting 'reached' before 'waypoint_marked' arrives loses accuracy data
      if (sn !== currentWaypointSn && sn !== currentWaypointSn + 1) {
        if (status?.status === "loading") {
          delete newStatusMap[sn];
          hasChanges = true;
          console.log(
            `[MissionReportScreen] 🗑️ Cleaned up stale "loading" status for waypoint ${sn}`,
          );
        }
      }
    });

    // Update statusMap only if we removed old statuses
    if (hasChanges) {
      setStatusMap(newStatusMap);
    }
  }, [currentIndex, isMissionActive, waypoints]);

  // PRESERVE STATUS ON MISSION COMPLETION: Keep statusMap after mission ends for export and review
  // Previously this was clearing statusMap, but that prevented proper export of skipped waypoints
  // The statusMap should only be cleared when a new mission is started or user manually clears data
  useEffect(() => {
    // This effect is intentionally disabled - statusMap is preserved after mission completion
    // It will be cleared when:
    // 1. New mission is started (handleStartMission clears it)
    // 2. User manually clears mission data
    // 3. Mission is uploaded (PathPlanScreen clears it)
  }, []);

  const handleReorder = (fromIndex: number, direction: "up" | "down") => {
    // Only allow reordering of indices >= PINNED_COUNT and keep them >= PINNED_COUNT
    if (fromIndex < PINNED_COUNT) return;
    const toIndex = direction === "up" ? fromIndex - 1 : fromIndex + 1;
    if (toIndex < PINNED_COUNT || toIndex >= waypoints.length) return;
    const next = waypoints.slice();
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    // Recompute S/N if desired (optional)
    setMissionWaypoints(next.map((wp, i) => ({ ...wp, sn: i + 1 })));
  };

  // Vehicle status and map pose are rendered by LiveVehicleStatusCard and
  // LiveMissionMap, which subscribe to live telemetry themselves.

  const missionProgressStats = useMemo(() => {
    const totalPoints = waypoints.length;

    if (totalPoints === 0) {
      return {
        markedPoints: 0,
        currentPoint: 0,
        totalPoints: 0,
      };
    }

    const markedPoints = waypoints.reduce((count, waypoint) => {
      const pointStatus = reportStatusMap[waypoint.sn]?.status;

      const isMarked = pointStatus === "completed" || pointStatus === "marked";

      return isMarked ? count + 1 : count;
    }, 0);

    const safeMarkedPoints = Math.min(markedPoints, totalPoints);

    if (safeMarkedPoints >= totalPoints) {
      return {
        markedPoints: totalPoints,
        currentPoint: totalPoints,
        totalPoints,
      };
    }

    const currentFromBackend =
      effectiveCurrentIndex !== null && effectiveCurrentIndex >= 0
        ? effectiveCurrentIndex + 1
        : 1;

    const currentFromMarked = safeMarkedPoints + 1;

    const currentPoint = Math.min(
      totalPoints,
      Math.max(1, currentFromBackend, currentFromMarked),
    );

    return {
      markedPoints: safeMarkedPoints,
      currentPoint,
      totalPoints,
    };
  }, [waypoints, reportStatusMap, effectiveCurrentIndex]);

  // Automatically derive currentIndex from statusMap to keep UI in sync
  // This fixes the issue where currentIndex gets stuck even though statusMap updates correctly
  useEffect(() => {
    if (POINT_MISSION_ENABLED) return;
    if (waypoints.length === 0 || !isMissionActive) return;

    // Find the first waypoint that is NOT completed or skipped
    // This represents the current active waypoint
    let derivedIndex: number | null = null;

    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      const wpStatus = statusMap[wp.sn];

      // If no status exists, this is the current waypoint (not yet reached)
      if (!wpStatus) {
        derivedIndex = i;
        break;
      }

      // If status is not completed/skipped, this is the current waypoint
      if (wpStatus.status !== "completed" && wpStatus.status !== "skipped") {
        derivedIndex = i;
        break;
      }
    }

    // If all waypoints are completed/skipped, set to null (mission complete)
    if (derivedIndex === null && waypoints.length > 0) {
      const allCompleted = waypoints.every((wp) => {
        const wpStatus = statusMap[wp.sn];
        return (
          wpStatus &&
          (wpStatus.status === "completed" || wpStatus.status === "skipped")
        );
      });

      if (!allCompleted) {
        // Mission not started yet, keep currentIndex as is
        return;
      }
    }

    // Only update if the derived index is different from current
    setCurrentIndex((prev) => {
      if (prev !== derivedIndex) {
        // Forward-guard: do not advance past a non-terminal waypoint
        // This mirrors the guard in the socket event handler (lines 1828-1837)
        if (derivedIndex !== null && prev !== null && derivedIndex > prev) {
          const leavingWp = waypoints[prev];
          if (leavingWp) {
            const leavingStatus = statusMap[leavingWp.sn];
            if (
              !leavingStatus ||
              (leavingStatus.status !== "completed" &&
                leavingStatus.status !== "skipped")
            ) {
              // The waypoint we're leaving is not yet terminal — hold position
              return prev;
            }
          }
        }
        missionLog(
          `[MissionReportScreen] 🔄 Auto-derived currentIndex from statusMap: ${prev} -> ${derivedIndex} (waypoint #${derivedIndex !== null ? derivedIndex + 1 : "null"})`,
        );
        return derivedIndex;
      }
      return prev;
    });
  }, [statusMap, waypoints, isMissionActive]);

  // Separate effect to handle mission completion detection without circular dependencies
  // Using refs to avoid infinite loops - only triggers when currentIndex becomes null
  useEffect(() => {
    // Check for mission completion: currentIndex is null, all waypoints completed, and mission is active
    if (
      currentIndex === null &&
      waypointsRef.current.length > 0 &&
      isMissionActiveRef.current
    ) {
      const allCompleted = waypointsRef.current.every((wp) => {
        const wpStatus = statusMapRef.current[wp.sn];
        return (
          wpStatus &&
          (wpStatus.status === "completed" || wpStatus.status === "skipped")
        );
      });

      if (allCompleted && !missionEndTimeRef.current) {
        console.log(
          "[MissionReportScreen] 🏁 Mission completion detected - all waypoints processed!",
        );

        // Set mission start time if not set (fallback)
        if (!missionStartTimeRef.current) {
          console.log(
            "[MissionReportScreen] ⚠️ Mission start time missing, using fallback (1 minute ago)",
          );
          setMissionStartTime(new Date(Date.now() - 60000));
        }

        const completionTime = new Date();
        setMissionEndTime(completionTime);

        // CRITICAL: Mark mission as inactive to reset START/STOP button
        setIsMissionActive(false);
        console.log(
          "[MissionReportScreen] ✅ isMissionActive set to false - button should reset to START",
        );

        // Preserve mission data for export access
        preserveCurrentMission.current();

        // Show completion notification
        showNotification(
          "success",
          "Mission Completed",
          "All marking points have been processed!",
        );

        if (mountedRef.current) {
          setShowCompletionDialog(true);
        }
      }
    }
  }, [currentIndex]);

  // Preserve current mission data as previous mission (for export access)
  // Using a stable ref callback that always has access to current values
  const preserveCurrentMission = useRef(() => {
    const wps = waypointsRef.current;
    const sMap = reportStatusMapRef.current;
    if (wps.length > 0 || Object.keys(sMap).length > 0) {
      console.log(
        "[MissionReportScreen] Preserving current mission data for export access",
      );
      setPreviousMissionData({
        waypoints: [...wps],
        statusMap: { ...sMap },
        missionMode: missionModeRef.current,
        startTime: missionStartTimeRef.current,
        endTime: missionEndTimeRef.current,
      });
    }
  });

  // PX4 point journal terminal events (point_completed / point_failed / point_aborted)
  useEffect(() => {
    // Flow isolation: when a verified GPS mission is loaded, the PX4 point
    // terminal handler must NOT fire — the verified handler owns terminal state.
    // This prevents duplicate completion dialogs across the two flows.
    if (verifiedCtx.isLoaded) return;
    if (!POINT_MISSION_ENABLED || !px4MissionTerminal) return;

    const { outcome, event } = px4MissionTerminal;
    console.log(
      "[MissionReportScreen] PX4 point mission terminal:",
      outcome,
      event.event_type,
    );

    setIsMissionActive(false);
    preserveCurrentMission.current();

    if (!missionEndTimeRef.current) {
      const endTime = event.timestamp ? new Date(event.timestamp) : new Date();
      setMissionEndTime(endTime);
    }

    if (outcome === "completed") {
      showNotification(
        "success",
        "Mission Completed",
        "All marking points have been processed!",
      );
      if (mountedRef.current) {
        setShowCompletionDialog(true);
      }
      clearMissionTerminal();
      return;
    }

    const detail = event.message || event.reason || `Mission ${outcome}`;
    showNotification("error", "Mission Ended", detail);
    clearMissionTerminal();
  }, [px4MissionTerminal, clearMissionTerminal, verifiedCtx.isLoaded]);

  // 4WD verified mission terminal handler
  useEffect(() => {
    // Flow isolation: only handle verified terminal state for a verified mission.
    if (!verifiedCtx.isLoaded) return;
    if (!verifiedTerminal) return;

    setIsMissionActive(false);
    preserveCurrentMission.current();

    if (!missionEndTimeRef.current) {
      const endTime = verifiedTerminal.event.timestamp
        ? new Date(verifiedTerminal.event.timestamp)
        : new Date();
      setMissionEndTime(endTime);
    }

    if (verifiedTerminal.outcome === "completed") {
      showNotification(
        "success",
        "Mission Completed",
        "All marking points processed!",
      );
      if (mountedRef.current) setShowCompletionDialog(true);
      clearVerifiedTerminal();
      return;
    }

    const detail =
      verifiedTerminal.event.message ??
      verifiedTerminal.event.reason ??
      `Mission ${verifiedTerminal.outcome}`;
    showNotification("error", "Mission Ended", detail);
    clearVerifiedTerminal();
  }, [verifiedTerminal, clearVerifiedTerminal, verifiedCtx.isLoaded]);

  // Get mission data for display (current or previous) — memoized to avoid
  // creating new object references on every telemetry-driven re-render
  const displayData = useMemo(() => {
    // If there is no current mission data, keep the completed mission available
    // for report/export review. Once new waypoints are loaded, they are the
    // authoritative mission and must replace the previous display immediately.
    if (
      previousMissionData &&
      !isMissionActive &&
      Object.keys(statusMap).length === 0 &&
      waypoints.length === 0
    ) {
      return {
        waypoints: previousMissionData.waypoints,
        statusMap: previousMissionData.statusMap,
        missionMode: previousMissionData.missionMode,
        startTime: previousMissionData.startTime,
        endTime: previousMissionData.endTime,
      };
    }
    // Otherwise show current mission data
    return {
      waypoints,
      statusMap: reportStatusMap,
      missionMode,
      startTime: missionStartTime,
      endTime: missionEndTime,
    };
  }, [
    previousMissionData,
    isMissionActive,
    statusMap,
    reportStatusMap,
    waypoints,
    missionMode,
    missionStartTime,
    missionEndTime,
  ]);

  const [editDraftWaypoints, setEditDraftWaypoints] = useState<Waypoint[] | null>(null);
  const [moveModeState, setMoveModeState] = useState<{
    active: boolean;
    selectedIndex: number | null;
    livePreviewPoints?: Waypoint[] | null;
  }>({ active: false, selectedIndex: null, livePreviewPoints: null });

  useEffect(() => {
    const statusMap: Record<number, { status?: string }> = {};
    Object.entries(displayData.statusMap ?? {}).forEach(([key, value]) => {
      const sn = Number(key);
      if (!Number.isFinite(sn)) return;
      const raw =
        value && typeof value === "object" && "status" in value
          ? String((value as { status?: string }).status ?? "")
          : "";
      statusMap[sn] = { status: raw.toLowerCase() };
    });
    const currentPoints =
      moveModeState.livePreviewPoints ?? editDraftWaypoints ?? displayData.waypoints;
    const isDraft =
      editDraftWaypoints !== null || Boolean(moveModeState.livePreviewPoints);
    const trajectoryPoints = isDraft
      ? (currentPoints ?? []).map((wp) => ({
          latitude: wp.lat,
          longitude: wp.lon,
        }))
      : preview.points;

    setMissionSnapshot({
      waypoints: (currentPoints ?? []).map((wp) => ({
        lat: wp.lat,
        lon: wp.lon,
        sn: wp.sn,
      })),
      statusMap,
      activeWaypointIndex: effectiveCurrentIndex,
      trajectoryPoints,
      isDraft,
      isMovePointMode: moveModeState.active,
      selectedMoveIndex: moveModeState.selectedIndex,
    });
  }, [
    displayData.waypoints,
    displayData.statusMap,
    editDraftWaypoints,
    moveModeState,
    effectiveCurrentIndex,
    preview.points,
    setMissionSnapshot,
  ]);

  const missionProgressRef = useMemo(
    () =>
      getMissionProgressRef(
        displayData.waypoints,
        effectiveCurrentIndex,
        effectiveMissionActive,
      ),
    [displayData.waypoints, effectiveCurrentIndex, effectiveMissionActive],
  );

  // Calculate mission statistics for completion dialog
  const getMissionStats = () => {
    const totalWaypoints = displayData.waypoints.length;
    const completedWaypoints = displayData.waypoints.filter((wp) => {
      const wpStatus = displayData.statusMap[wp.sn];
      return wpStatus && wpStatus.status === "completed";
    }).length;
    const skippedWaypoints = displayData.waypoints.filter((wp) => {
      const wpStatus = displayData.statusMap[wp.sn];
      return wpStatus && wpStatus.status === "skipped";
    }).length;

    const formatTime = (date: Date | null) => {
      if (!date) return "N/A";
      return date.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
      });
    };

    const formatDuration = () => {
      const authoritativeClock = formatMissionClock(
        canonicalMissionReport?.mission_time_s ?? backendMissionTimeSec,
      );
      if (authoritativeClock !== null) return authoritativeClock;
      const startTime = displayData.startTime;
      const endTime = displayData.endTime;
      if (!startTime || !endTime) return "N/A";
      const durationMs = endTime.getTime() - startTime.getTime();
      const minutes = Math.floor(durationMs / 60000);
      const seconds = Math.floor((durationMs % 60000) / 1000);
      return `${minutes}m ${seconds}s`;
    };

    return {
      totalWaypoints,
      completedWaypoints,
      skippedWaypoints,
      missionDuration: formatDuration(),
      startTime: formatTime(displayData.startTime),
      endTime: formatTime(displayData.endTime),
    };
  };

  // DEBUG: Manual function to test completion dialog
  const testCompletionDialog = () => {
    console.log(
      "[MissionReportScreen] 🧪 TEST: Manually opening completion dialog",
    );
    console.log("[MissionReportScreen] 🧪 Current state:", {
      showCompletionDialog,
      isMissionActive,
      missionStartTime,
      missionEndTime,
      waypointCount: waypoints.length,
      statusMapKeys: Object.keys(statusMap).length,
    });
    setShowCompletionDialog(true);
  };

  // Check if there's existing mission data that would be cleared
  const hasExistingMissionData = () => {
    const hasWaypoints = waypoints.length > 0;
    const hasProgress = Object.keys(statusMap).length > 0;
    const hasPreviousData = previousMissionData !== null;
    return hasWaypoints || hasProgress || hasPreviousData;
  };

  // Get existing mission info for confirmation dialog
  const getExistingMissionInfo = () => {
    return {
      waypointCount: waypoints.length,
      hasProgress: Object.keys(statusMap).length > 0,
    };
  };

  // Clear current mission data when starting new mission
  const clearCurrentMissionData = () => {
    console.log(
      "[MissionReportScreen] Clearing current mission data for new mission",
    );
    setStatusMap({});
    resetPointStatusMap();
    resetVerifiedProgress();
    setSocketPointResults(EMPTY_POINT_RESULTS);
    setPreviousMissionData(null);
    resetFrontendRunCounters();
    const currentBackendMission = backendMissionRef.current;
    const nextBackendMission = currentBackendMission
      ? { ...currentBackendMission, point_results: {}, run_end: undefined }
      : null;
    backendMissionRef.current = nextBackendMission;
    setBackendMissionState(nextBackendMission);
    // Do not let terminal rows from the prior mission bridge into a new run.
    previousReportStatusMapRef.current = null;

    /*
     * Never allow terminal accuracy from the
     * previous mission run to leak into the next run.
     */
    clearTerminalRppAccuracyFallback();
    const previousReport = canonicalMissionReportRef.current;
    const previousRunId = previousReport?.mission_run_id ?? null;
    if (previousRunId && isPriorTerminalReport(previousReport)) {
      staleMissionRunIdRef.current = previousRunId;
      holdingForNewReportRunRef.current = true;
    } else if (staleMissionRunIdRef.current == null) {
      holdingForNewReportRunRef.current = false;
    }
    canonicalMissionReportRef.current = null;
    setCanonicalMissionReport(null);
    setCurrentIndex(null);
    setMissionStartTime(null);
    setMissionEndTime(null);
    setWaitingForManual(false);

    PersistentStorage.saveStatusMap({}).catch(() => undefined);
    PersistentStorage.saveMissionEndTime(null).catch(() => undefined);

    setMissionSnapshot({
      waypoints: (waypoints ?? []).map((wp) => ({ lat: wp.lat, lon: wp.lon, sn: wp.sn })),
      statusMap: {},
      activeWaypointIndex: null,
      isDraft: false,
    });
  };

  const handleSetExecutionMode = async (newMode: "AUTO" | "MANUAL") => {
    try {
      console.log("[MissionReportScreen] Setting execution mode:", newMode);

      const response = await setMissionExecutionMode(newMode);

      if (!response.success || response.mission?.execution_mode !== newMode) {
        const message =
          response.success
            ? "The rover did not confirm the requested execution mode."
            : response.mission?.message || response.message || "Backend rejected execution mode.";
        showNotification("error", "Mode Change Failed", message, 5000);
        return {
          success: false,
          message,
        };
      }

      setBackendMission(response.mission);

      setMode(newMode);

      setWaitingForManual(
        String(response.mission?.state ?? "")
          .trim()
          .toUpperCase() === "WAITING_FOR_NEXT",
      );

      console.log("[MissionReportScreen] Execution mode accepted:", {
        executionMode: response.mission?.execution_mode,

        state: response.mission?.state,
      });

      return response;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Failed to set mission execution mode.";

      console.error("[MissionReportScreen] Execution mode failed:", error);

      void refreshBackendMission();

      showNotification("error", "Mode Change Failed", message, 5000);

      return {
        success: false,
        message,
      };
    }
  };

  // START is a request for the currently LOADed, signed mission on Jetson.
  // The backend owns readiness, RPP installation and PX4 authorization. Neither
  // locally edited waypoints nor stale trajectory-preview flags can grant or
  // veto motion. Do not PREPARE, RESTORE, LOAD or change mode inside START.
  const handleStart = async (startOptions?: StartMissionOptions) => {
    if (!mountedRef.current) {
      return { success: false, message: "Mission screen is not active." };
    }
    if (connectionState !== "connected") {
      const message = "Connect to the rover before starting.";
      showNotification("error", "Connect Rover", message, 5000);
      return { success: false, message };
    }
    if (startInFlightRef.current) {
      return { success: false, message: "Mission start is already in progress." };
    }

    startInFlightRef.current = true;
    setIsStartingMission(true);

    // Immediately clear all previous mission badges, statuses, and accuracies
    // when start is pressed again.
    clearCurrentMissionData();
    const generation = commandGenerationRef.current;
    const superseded = () => generation !== commandGenerationRef.current;
    const stoppedDuringStart = () => ({
      success: false,
      message: "Stop superseded the pending Start.",
    });
    const attemptId = createMissionStartAttemptId();
    startTimingAttemptRef.current = attemptId;
    lastLoggedStartPhaseRef.current = null;
    firstMotionLoggedRef.current = false;
    logMissionStartTiming(attemptId, "handle_enter");

    try {
      // Never start a retained/archived mission or a route drawn only in the
      // editor. Re-read status immediately before sending the control request.
      // The backend will revalidate the identity atomically at POST START.
      const displayedRunId = String(backendMissionRef.current?.mission_id ?? "").trim();
      const status = await getMissionStatus();
      if (superseded()) return stoppedDuringStart();
      if (!status?.success || !status.mission) {
        throw new Error("Could not confirm the rover's currently loaded mission.");
      }

      const loadedMission = status.mission;
      const missionId = String(loadedMission.mission_id ?? "").trim();
      const runId = String(loadedMission.mission_run_id ?? missionId).trim();
      const state = String(loadedMission.state ?? "").trim().toUpperCase();
      setBackendMission({ ...loadedMission, point_results: {} }, { fresh: true });
      if (loadedMission.execution_mode === "AUTO" ||
          loadedMission.execution_mode === "MANUAL") {
        // Display only. Execution mode was selected after LOAD; START must
        // never mutate the installed signed mission's execution mode.
        setMode(loadedMission.execution_mode);
      }

      // Backend owns START authorization. Only verify the acknowledged
      // mission identity and the backend-provided START availability.
      if (!missionId || !runId || missionId !== runId ||
          loadedMission.accepted_for_start !== true ||
          loadedMission.start_available !== true) {
        const message = loadedMission.start_blocker_message ||
          loadedMission.error || loadedMission.message ||
          "The rover has not confirmed a loaded READY mission. Press LOAD first.";
        showNotification("info", "Mission Not Ready", message, 5000);
        return { success: false, message };
      }

      // If the backend changed mission since this screen last displayed one,
      // update the UI first. Do not silently execute a different signed path.
      // This is a backend ID check, NOT a local waypoint/authoring gate.
      if (displayedRunId && displayedRunId !== missionId) {
        const message = "The rover's loaded mission changed. Review its updated " +
          "mission ID and path before pressing START again.";
        showNotification("info", "Mission Changed", message, 6000);
        void refreshNow();
        return { success: false, message };
      }

      // START is the only control request here. PX4, RTK, STOP state and RPP
      // install acknowledgement are checked on Jetson, not in React state.
      logMissionStartTiming(attemptId, "backend_phase", "loaded_ready");
      logMissionStartTiming(attemptId, "start_post_sent");
      console.log("[MissionReportScreen] START for Jetson loaded mission", missionId);
      const response = await startMission(
        startOptions
          ? { mission_id: missionId, ...startOptions }
          : missionId,
      );
      if (superseded()) return stoppedDuringStart();
      logMissionStartTiming(
        attemptId,
        "start_post_returned",
        `success=${String(response.success)} state=${String(
          response.mission?.state ?? "",
        )} pause=${String(response.mission?.pause_reason ?? "")}`,
      );

      if (!response.success) {
        const message = response.mission?.message || response.message ||
          "The Jetson backend refused START.";
        showNotification("error", "START Refused", message, 6000);
        void refreshBackendMission();
        return { success: false, message };
      }

      const startedMission = response.mission;
      if (startedMission?.mission_id && startedMission.mission_id !== missionId) {
        const message = "START response mission identity differs from the loaded path.";
        showNotification("error", "Mission Identity Changed", message, 6000);
        void refreshBackendMission();
        return { success: false, message };
      }

      // A 200 can acknowledge an accepted ROS command while a subsequent
      // status tick is still READY. Do not call it a START failure, or claim
      // movement before OFFBOARD/ARM/RPP progress is actually reported.
      const startOutcome = classifyMissionStartOutcome({
        state: startedMission?.state,
        pauseReason: startedMission?.pause_reason,
      });
      logMissionStartTiming(attemptId, "backend_phase",
        `start_outcome=${startOutcome.kind}`);
      if (startOutcome.kind === "other") {
        const returnedState = String(startedMission?.state ?? "").trim().toUpperCase();
        if (!returnedState || returnedState === "READY") {
          showNotification("info", "START Accepted",
            "Jetson accepted START. Waiting for PX4 OFFBOARD/ARM and RPP status.", 6000);
          void refreshBackendMission();
          return response;
        }
        const message = startedMission?.error || startedMission?.message ||
          `START did not reach an executable phase (rover state: ${returnedState}).`;
        showNotification("error", "START Not Confirmed", message, 6000);
        void refreshBackendMission();
        return { success: false, message };
      }

      // Only a backend-confirmed STARTING/RUNNING/PAUSED/WAITING state updates
      // the live progress UI. Retained reports stay display-only.
      clearCurrentMissionData();
      if (startedMission) setBackendMission({ ...startedMission, point_results: {} }, { fresh: true });
      setIsMissionActive(true);
      setMissionStartTime(new Date());
      setMissionEndTime(null);
      // Point index must come from Jetson, not an optimistic START tap.
      setCurrentIndex(null);
      const startPosition = liveStore.getSnapshot().roverPosition;
      startOriginRef.current = {
        lat: startPosition?.lat ?? 0,
        lon: startPosition?.lng ?? 0,
      };

      if (startOutcome.kind === "starting") {
        showNotification("info", "Mission Starting",
          "START accepted. Waiting for PX4 OFFBOARD and ARM confirmations.", 5000);
      } else if (startOutcome.kind === "paused") {
        showNotification("info", "Mission Started — Paused",
          startOutcome.pauseReason
            ? `Rover paused (${startOutcome.pauseReason}). Resume only when permitted.`
            : "Rover paused. Resume only when permitted.", 6000);
      } else if (startOutcome.kind === "waiting") {
        showNotification("info", "Waiting for Operator",
          "The rover is waiting for the NEXT command.", 6000);
      } else {
        showNotification("success", "Mission Started",
          "Jetson reports RUNNING; mission progress is now live.");
      }
      return response;
    } catch (error) {
      if (superseded()) return stoppedDuringStart();
      const message = error instanceof Error ? error.message :
        "Jetson rejected START or its status could not be retrieved.";
      console.error("[MissionReportScreen] START request failed:", error);
      void refreshBackendMission();
      showNotification("error", "START Refused", message, 8000);
      Alert.alert("START Refused", message, [{ text: "OK" }]);
      return { success: false, message };
    } finally {
      startInFlightRef.current = false;
      setIsPreparingMission(false);
      setIsStartingMission(false);
    }
  };

  const handlePause = async () => {
    const generation = commandGenerationRef.current;
    recordFrontendPauseClick();
    try {
      console.log("[MissionReportScreen] Pausing mission...");

      const response = await pauseMission();
      if (generation !== commandGenerationRef.current) return { success: false, message: "Stop superseded Pause." };

      if (response.mission) setBackendMission(response.mission);

      if (response.success && String(response.mission?.state ?? "").trim().toUpperCase() === "PAUSED") {
        // A paused mission is still an active mission.
        setIsMissionActive(true);

        showNotification(
          "success",
          "Mission Paused",
          response.mission.message || "Mission paused successfully.",
        );
      } else {
        const message = response.message || response.mission?.message || "Pause was not confirmed by the rover.";
        showNotification("error", "Pause Not Confirmed", message, 5000);
        void refreshBackendMission();
        return { success: false, message };
      }

      return response;
    } catch (error) {
      if (generation !== commandGenerationRef.current) return { success: false, message: "Stop superseded Pause." };
      const message =
        error instanceof Error ? error.message : "Failed to pause mission.";

      console.error("[MissionReportScreen] Pause failed:", error);

      void refreshBackendMission();

      showNotification("error", "Pause Failed", message, 5000);

      return {
        success: false,
        message,
      };
    }
  };

  const handleResume = async () => {
    const generation = commandGenerationRef.current;
    if (!backendResumeAvailable) {
      const reason = pauseReasonText(backendPauseReason, backendRtkReason).blockedMessage;

      showNotification("info", "Resume Blocked", reason, 4500);

      return {
        success: false,
        message: reason,
      };
    }

    try {
      console.log("[MissionReportScreen] Resuming mission...");

      const response = await resumeMission();
      if (generation !== commandGenerationRef.current) return { success: false, message: "Stop superseded Resume." };

      if (response.mission) setBackendMission(response.mission);

      if (response.success && ["RUNNING", "WAITING_FOR_NEXT"].includes(String(response.mission?.state ?? "").trim().toUpperCase())) {
        setIsMissionActive(true);

        showNotification(
          "success",
          "Mission Resumed",
          response.mission.message || "Mission resumed successfully.",
        );
      } else {
        const message = response.message || response.mission?.message || "Resume was not confirmed by the rover.";
        showNotification("error", "Resume Not Confirmed", message, 5000);
        void refreshBackendMission();
        return { success: false, message };
      }

      return response;
    } catch (error) {
      if (generation !== commandGenerationRef.current) return { success: false, message: "Stop superseded Resume." };
      const message =
        error instanceof Error ? error.message : "Failed to resume mission.";

      console.error("[MissionReportScreen] Resume failed:", error);

      void refreshBackendMission();

      showNotification("error", "Resume Failed", message, 5000);

      return {
        success: false,
        message,
      };
    }
  };

  const handleStop = async () => {
    setStopAwaitingTerminal(true);
    console.log("[MissionReportScreen] Stopping mission...");

    const { result } = await runStopCommand({
      generationRef: commandGenerationRef,
      phaseRef: stopFencePhaseRef,
      stop: stopMission,
      fetchStatus: getMissionStatus,
      applyFreshStatus: (mission: MissionRuntimeState) => {
        setBackendMission(mission, { fresh: true });
      },
      shouldContinue: () => mountedRef.current,
      onRecorded: () => {
        showNotification("info", "Stop recorded", "Stop request recorded. Physical stop is not confirmed.", 6000);
      },
      onRefused: (response) => {
        showNotification("error", "Stop Not Confirmed", response.message || response.mission?.message || "The rover refused Stop.", 6000);
      },
      onFailed: (error) => {
        const message =
          error instanceof Error ? error.message : "Failed to stop mission.";

        console.error("[MissionReportScreen] Stop failed:", error);

        showNotification("error", "Stop Failed", message, 5000);

        return {
          success: false,
          message,
        };
      },
    });

    if (result.success) {
      void refreshCanonicalMissionReport();
    }

    return result;
  };

  const handleNext = async () => {
    const generation = commandGenerationRef.current;
    try {
      console.log("[MissionReportScreen] Moving to next marking point...");

      const response = await nextMissionPoint();
      if (generation !== commandGenerationRef.current) return { success: false, message: "Stop superseded Next." };

      if (response.mission) setBackendMission(response.mission);

      if (response.success) {
        if (response.mission?.state) {
          setWaitingForManual(String(response.mission.state).trim().toUpperCase() === "WAITING_FOR_NEXT");
        }

        showNotification(
          "info",
          "Next request recorded",
          response.mission?.message || response.message || "The rover recorded the Next request.",
        );
      }

      return response;
    } catch (error) {
      if (generation !== commandGenerationRef.current) return { success: false, message: "Stop superseded Next." };
      const message =
        error instanceof Error
          ? error.message
          : "Failed to move to the next marking point.";

      console.error("[MissionReportScreen] Next point failed:", error);

      void refreshBackendMission();

      showNotification("error", "Next Failed", message, 5000);

      return {
        success: false,
        message,
      };
    }
  };

  const handleSkip = async () => {
    const generation = commandGenerationRef.current;
    try {
      console.log("[MissionReportScreen] Skipping current marking point...");

      const response = await skipMissionPoint();
      if (generation !== commandGenerationRef.current) return { success: false, message: "Stop superseded Skip." };

      if (response.mission) setBackendMission(response.mission);

      if (response.success) {
        showNotification(
          "info",
          "Skip current goal",
          response.mission?.message || response.message || "The rover recorded the Skip request.",
        );
      }

      return response;
    } catch (error) {
      if (generation !== commandGenerationRef.current) return { success: false, message: "Stop superseded Skip." };
      const message =
        error instanceof Error
          ? error.message
          : "Failed to skip the marking point.";

      console.error("[MissionReportScreen] Skip point failed:", error);

      void refreshBackendMission();

      showNotification("error", "Skip Failed", message, 5000);

      return {
        success: false,
        message,
      };
    }
  };

  const effectiveAskingNotRun = backendMission?.asking_not_run === true;
  const effectiveNotRun = backendMission?.not_run ?? null;
  const effectiveStartChoiceAvailable =
    backendMission?.start_choice_available === true;
  const effectiveStartSuggestion = backendMission?.start_suggestion ?? null;

  const [showStartChoice, setShowStartChoice] = useState(false);
  const [startChoiceError, setStartChoiceError] = useState<string | null>(null);
  const [isSendingNotRun, setIsSendingNotRun] = useState(false);
  const [notRunError, setNotRunError] = useState<string | null>(null);

  const handleNotRunDecision = useCallback(
    async (mark: boolean) => {
      if (isSendingNotRun) return;
      setIsSendingNotRun(true);
      setNotRunError(null);
      try {
        const response = await sendNotRunDecision(mark);
        if (response?.mission) {
          setBackendMission(response.mission, { fresh: true });
        } else {
          void refreshBackendMission();
        }
        if (!response?.success) {
          setNotRunError(
            response?.message || "Could not send not-run decision.",
          );
        }
      } catch (err: any) {
        setNotRunError(
          err?.message || "Failed to send not-run decision.",
        );
      } finally {
        setIsSendingNotRun(false);
      }
    },
    [isSendingNotRun, refreshBackendMission, setBackendMission],
  );

  const [isSendingFailDecision, setIsSendingFailDecision] = useState(false);
  const handleFailDecision = useCallback(
    async (action: FailDecisionAction) => {
      if (isSendingFailDecision) {
        return { success: false, message: "Decision request in progress." };
      }
      if (action === "retry") {
        recordFrontendRetryClick();
      } else if (action === "pause_rc") {
        recordFrontendRcClick();
      }
      setIsSendingFailDecision(true);
      try {
        const response = await sendFailDecision(action);
        if (response.mission) {
          setBackendMission(response.mission, { fresh: true });
        }
        if (response.success) {
          const title =
            action === "retry"
              ? "Retrying Point"
              : action === "pause_rc"
                ? "Remote Unlocked"
                : "Point Skipped";
          const detail =
            response.message ||
            (action === "pause_rc"
              ? "Move the rover with the remote, then press RESUME."
              : action === "retry"
                ? "Re-approaching failed point."
                : "Point stayed failed; continuing mission.");
          showNotificationRef.current("info", title, detail, 5000);
        } else {
          showNotificationRef.current(
            "error",
            "Action Refused",
            response.message || "The rover refused that action.",
            5000,
          );
        }
        void refreshBackendMission();
        return response;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Failed to send failed-point decision.";
        console.error("[MissionReportScreen] Fail decision failed:", error);
        void refreshBackendMission();
        showNotificationRef.current("error", "Decision Failed", message, 5000);
        return { success: false, message };
      } finally {
        setIsSendingFailDecision(false);
      }
    },
    [isSendingFailDecision, refreshBackendMission, setBackendMission],
  );

  const [isAnsweringMarking, setIsAnsweringMarking] = useState(false);
  const handleAnswerMarking = useCallback(
    async (mark: boolean) => {
      setIsAnsweringMarking(true);
      try {
        console.log(
          `[MissionReportScreen] Answering marking tolerance question: mark=${mark}`,
        );
        const response = await answerMarking(mark);
        if (response.success) {
          showNotification(
            "info",
            mark ? "Mark Approved" : "Point Skipped",
            response.message ||
              (mark
                ? "The rover will mark this point."
                : "The point will be skipped."),
          );
        } else {
          showNotification(
            "error",
            "Marking Answer Refused",
            response.message || "The rover refused the marking answer.",
          );
        }
        void refreshBackendMission();
        return response;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Failed to send marking answer.";
        console.error("[MissionReportScreen] Answer marking failed:", error);
        void refreshBackendMission();
        showNotification("error", "Answer Failed", message, 5000);
        return { success: false, message };
      } finally {
        setIsAnsweringMarking(false);
      }
    },
    [refreshBackendMission],
  );

  // Save the mission currently shown in the app (including any applied edits)
  // as a CSV the rover can accept again, prompting for the desired filename first.
  const exportInFlightRef = useRef(false);
  const [showCsvFilenameModal, setShowCsvFilenameModal] = useState(false);
  const [csvFilenameInitial, setCsvFilenameInitial] = useState("mission");

  const handleExportMissionFile = (): void => {
    if (waypoints.length === 0) {
      showNotification("error", "Nothing to export", "Upload a mission first.");
      return;
    }
    if (exportInFlightRef.current) return;
    const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, "")
      .replace("T", "-")
      .slice(0, 15);
    setCsvFilenameInitial(`mission-${stamp}`);
    setShowCsvFilenameModal(true);
  };

  const executeExportMissionCsv = async (chosenName: string): Promise<void> => {
    setShowCsvFilenameModal(false);
    if (waypoints.length === 0) {
      showNotification("error", "Nothing to export", "Upload a mission first.");
      return;
    }
    if (exportInFlightRef.current) return;
    exportInFlightRef.current = true;

    let temporaryFileUri: string | null = null;
    try {
      const csv = buildMissionCsvFromWaypoints(waypoints);
      const cacheDirectory = FileSystem.cacheDirectory;
      if (!cacheDirectory) throw new Error("Temporary storage is unavailable.");

      const filename = normalizeExportFilename(chosenName, "csv", "mission");
      temporaryFileUri = `${cacheDirectory}${filename}`;

      await FileSystem.writeAsStringAsync(temporaryFileUri, csv, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      const saved = await downloadFileToDevice(
        temporaryFileUri,
        filename,
        getMimeType(filename),
      );
      if (saved) {
        showNotification(
          "success",
          "Mission exported",
          `${waypoints.length} points saved as ${filename}`,
        );
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not export the mission.";
      console.error("[MissionReportScreen] Mission export failed:", error);
      showNotification("error", "Export failed", message, 5000);
    } finally {
      exportInFlightRef.current = false;
      if (temporaryFileUri) {
        await FileSystem.deleteAsync(temporaryFileUri, { idempotent: true }).catch(
          () => undefined,
        );
      }
    }
  };

  // Same two routes as the planner: change the rover's mission in place when it
  // reports extension settings, otherwise send the mission again with the choice.
  const handleApplyHomeExtension = async (choice: ExtensionChoice): Promise<void> => {
    if (homeMissionRequestRef.current) return;
    homeMissionRequestRef.current = true;
    setIsApplyingHomeExtension(true);
    let temporaryFileUri: string | null = null;
    try {
      if (missionExtension.availability === "error" ||
          (preview.missionId && missionExtension.availability !== "available")) {
        showNotification("error", "Row Extension", missionExtension.message ?? "Wait for the rover's row extension settings.", 6000);
        return;
      }
      if (missionExtension.settings) {
        const outcome = await missionExtension.apply(choice);
        if (outcome.status === "applied") {
          if (outcome.changed) {
            invalidateForUpload();
            void refreshNow();
          }
          setHeldExtensionChoice(choice);
          showNotification(
            outcome.changed ? "success" : "info",
            "Row Extension",
            outcome.message,
            5000,
          );
        } else {
          if (outcome.status === "restored") { invalidateForUpload(); void refreshNow(); }
          if (outcome.status === "cleared") clearTrajectory();
          showNotification(
            outcome.status === "conflict" ? "info" : "error",
            "Row Extension",
            outcome.message,
            6000,
          );
        }
        return;
      }

      if (connectionState !== "connected") {
        showNotification("error", "Connect Rover", "Connect to the rover first.", 5000);
        return;
      }
      if (effectiveMissionActive) {
        showNotification("error", "Row Extension", "Stop the mission before changing the extension.", 5000);
        return;
      }
      if (waypoints.length < 2) {
        showNotification("error", "Row Extension", "Upload a mission with at least 2 points first.", 5000);
        return;
      }

      const uploadChoice: ExtensionChoice = choice;
      const cacheDirectory = FileSystem.cacheDirectory;
      if (!cacheDirectory) throw new Error("Temporary storage is unavailable.");
      temporaryFileUri = `${cacheDirectory}mission-extension-${Date.now()}.csv`;
      await FileSystem.writeAsStringAsync(
        temporaryFileUri,
        buildMissionCsvFromWaypoints(waypoints),
        { encoding: FileSystem.EncodingType.UTF8 },
      );

      invalidateForUpload();
      const result = await uploadMissionCsv({
        file: {
          uri: temporaryFileUri,
          name: "mission.csv",
          mimeType: "text/csv",
        } as any,
        extensionMode: uploadChoice.enabled ? "ENABLE" : "DISABLE",
        dummyPointDistanceM: uploadChoice.enabled ? uploadChoice.distanceM : undefined,
        triggerDistanceM: uploadChoice.enabled ? uploadChoice.triggerDistanceM : undefined,
      });

      if (!result.success) {
        resumePreviewAfterFailedUpload();
        void refreshNow().catch(() => undefined);
        showNotification(
          "error",
          "Row Extension",
          result.message ?? "The rover rejected the mission.",
          6000,
        );
        return;
      }

      setHeldExtensionChoice(uploadChoice);
      setStatusMap({});
      setMissionStartTime(null);
      setMissionEndTime(null);
      setCurrentIndex(null);
      resetVerifiedProgress();
      clearVerifiedTerminal();
      setEditDraftWaypoints(null);
      await refreshBackendMission();
      await refreshNow();
      showNotification(
        "success",
        "Row Extension",
        uploadChoice.enabled
          ? "The rover is preparing the extended path. Load it once it is ready."
          : "Extension off. The rover is preparing the path. Load it once it is ready.",
        5000,
      );
    } catch (error) {
      resumePreviewAfterFailedUpload();
      void refreshNow().catch(() => undefined);
      showNotification(
        "error",
        "Row Extension",
        error instanceof Error ? error.message : "Could not update the mission on the rover.",
        6000,
      );
    } finally {
      if (temporaryFileUri) {
        await FileSystem.deleteAsync(temporaryFileUri, { idempotent: true }).catch(
          () => undefined,
        );
      }
      homeMissionRequestRef.current = false;
      setIsApplyingHomeExtension(false);
    }
  };

  const mapPressHandlerRef = useRef<((coord: { latitude: number; longitude: number }) => void) | null>(null);

  const handleMapPress = useCallback((coord: { latitude: number; longitude: number }) => {
    mapPressHandlerRef.current?.(coord);
  }, []);

  const handleRegisterMapPress = useCallback(
    (handler: ((coord: { latitude: number; longitude: number }) => void) | null) => {
      mapPressHandlerRef.current = handler;
      if (missionPressRef) {
        missionPressRef.current = handler;
      }
    },
    [missionPressRef],
  );

  const handleRegisterMoveHandlers = useCallback(
    (handlers: MissionMoveHandlers | null) => {
      if (missionMoveHandlersRef) {
        missionMoveHandlersRef.current = handlers;
      }
    },
    [missionMoveHandlersRef],
  );

  useEffect(() => {
    return () => {
      if (missionPressRef) {
        missionPressRef.current = null;
      }
      if (missionMoveHandlersRef) {
        missionMoveHandlersRef.current = null;
      }
    };
  }, [missionPressRef, missionMoveHandlersRef]);

  // Push an edited point list to the rover. The rover only ever sees a normal
  // CSV upload, so every backend safety rule (not while a mission is active,
  // validation, trajectory preparation) applies unchanged.
  const handleCommitMissionEdit = async (
    edited: Waypoint[],
  ): Promise<{ success: boolean; message?: string }> => {
    if (connectionState !== "connected") {
      return { success: false, message: "Connect to the rover first." };
    }
    if (effectiveMissionActive) {
      return { success: false, message: "Stop the mission before editing it." };
    }
    if (edited.length < 2) {
      return { success: false, message: "A mission needs at least 2 points." };
    }

    let temporaryFileUri: string | null = null;
    try {
      // Keep the row-extension choice the rover currently holds. If it cannot
      // be read, stop: guessing would silently change the mission.
      let extension;
      try {
        extension = await getMissionExtension();
      } catch {
        return {
          success: false,
          message:
            "Could not read the rover's row-extension settings. Nothing was changed.",
        };
      }
      if (!extension.available || !extension.mission_id) {
        return { success: false, message: "The rover has no staged mission to edit. Upload the mission again." };
      }
      if (extension.mission_id !== preview.missionId) {
        void refreshNow();
        return { success: false, message: "The mission changed on the rover. Wait for the current path before editing it." };
      }
      const choice = choiceFromSettings(
        extension.extension ?? null,
        extension.limits,
      );

      const csv = buildMissionCsvFromWaypoints(edited);
      const cacheDirectory = FileSystem.cacheDirectory;
      if (!cacheDirectory) throw new Error("Temporary storage is unavailable.");
      temporaryFileUri = `${cacheDirectory}mission-edit-${Date.now()}.csv`;
      await FileSystem.writeAsStringAsync(temporaryFileUri, csv, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      invalidateForUpload();
      const result = await uploadMissionCsv({
        file: {
          uri: temporaryFileUri,
          name: "mission.csv",
          mimeType: "text/csv",
        } as any,
        extensionMode: choice.enabled ? "ENABLE" : "DISABLE",
        dummyPointDistanceM: choice.enabled ? choice.distanceM : undefined,
        triggerDistanceM: choice.enabled ? choice.triggerDistanceM : undefined,
      });

      if (!result.success) {
        resumePreviewAfterFailedUpload();
        void refreshNow();
        return {
          success: false,
          message: result.message ?? "The rover rejected the edited mission.",
        };
      }

      // Only now, with the rover's confirmation, does the app show the edit.
      setMissionWaypoints(edited);
      setIsMissionActive(false);
      setStatusMap({});
      setMissionStartTime(null);
      setMissionEndTime(null);
      setCurrentIndex(null);
      resetVerifiedProgress();
      clearVerifiedTerminal();
      setEditDraftWaypoints(null);
      await refreshBackendMission();
      await refreshNow();

      return {
        success: true,
        message: "The rover has the edited mission. Load it again before starting.",
      };
    } catch (error) {
      resumePreviewAfterFailedUpload();
      void refreshNow();
      return {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Could not update the mission on the rover.",
      };
    } finally {
      if (temporaryFileUri) {
        await FileSystem.deleteAsync(temporaryFileUri, { idempotent: true }).catch(
          () => undefined,
        );
      }
    }
  };

  const handleExport = () => {
    console.log("[MissionReportScreen] Export report triggered");
  };

  // The export window asks for the report's points and its timing together.
  // One short-lived request serves both, so the rover is not asked twice.
  const exportReportRef = useRef<{
    at: number;
    request: ReturnType<typeof getMissionReport>;
  } | null>(null);
  const getReportForExport = useCallback(() => {
    const cached = exportReportRef.current;
    if (cached && Date.now() - cached.at < 3000) return cached.request;
    const request = getMissionReport();
    exportReportRef.current = { at: Date.now(), request };
    request.catch(() => {
      if (exportReportRef.current?.request === request) {
        exportReportRef.current = null;
      }
    });
    return request;
  }, []);

  const fetchCanonicalExportData = useCallback(async () => {
    const response = await getReportForExport();
    if (!response?.success || response.available !== true || !response.report) {
      const currentRows = reportStatusMapRef.current;
      return Object.keys(currentRows).length > 0 ? currentRows : null;
    }
    const projected = projectCanonicalReportForExport(response.report);
    return mergeFrontendCountersIntoStatusMap(
      projected,
      frontendRunCountersRef.current,
      waypointsRef.current,
      "sequence",
    );
  }, [getReportForExport]);

  const fetchCanonicalExportTiming = useCallback(async () => {
    const response = await getReportForExport();
    const counters = frontendRunCountersRef.current;
    const textVal = (value: unknown) =>
      typeof value === "string" && value.trim() !== "" ? value : null;
    const boolVal = (value: unknown) =>
      typeof value === "boolean" ? value : null;
    const numVal = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) ? value : null;

    if (!response?.success || response.available !== true || !response.report) {
      const hasBackendOrFrontendData =
        Boolean(backendMission?.mission_id) ||
        Object.keys(reportStatusMapRef.current).length > 0 ||
        counters.pauseCount > 0 ||
        counters.retryCount > 0 ||
        counters.rcUsedCount > 0;
      if (!hasBackendOrFrontendData) {
        return null;
      }
      return mergeFrontendCountersIntoTiming(
        {
          missionId: textVal(backendMission?.mission_id),
          startedAt: null,
          finishedAt: null,
          runEnd: textVal(backendMission?.run_end),
          statement: null,
          missionTimeSec: numVal(backendMission?.mission_time_s),
          retryEnabled: boolVal(backendMission?.retry_enabled),
          retryCount: 0,
          slopeTiltEnabled: boolVal(backendMission?.slope_tilt_enabled),
          alongTiltEnabled: boolVal(backendMission?.along_tilt_enabled),
          pauseCount:
            numVal((backendMission as { pause_count?: unknown } | null)?.pause_count) ?? 0,
          pauseReasons: Array.isArray(
            (backendMission as { pause_reasons?: unknown } | null)?.pause_reasons,
          )
            ? (backendMission as { pause_reasons: unknown[] }).pause_reasons.filter(
                (r): r is string => typeof r === "string" && r.trim().length > 0,
              )
            : null,
          rcUsed: backendMission?.remote_state === "ON",
          rcUsedCount: 0,
        },
        counters,
      );
    }

    const report = response.report;
    const mission = (report as { mission?: unknown }).mission as
      | { started_at?: unknown; completed_at?: unknown }
      | undefined;
    const ptRetries = Array.isArray(report.points)
      ? report.points.reduce(
          (sum, pt) =>
            sum +
            (typeof pt.retry_count === "number" && Number.isFinite(pt.retry_count)
              ? pt.retry_count
              : 0),
          0,
        )
      : 0;
    const ptRcCount = Array.isArray(report.points)
      ? report.points.filter((pt) => pt.rc_used === true).length
      : 0;
    const rcUsedCount = Math.max(numVal(report.rc_used_count) ?? 0, ptRcCount);
    const retryCount = Math.max(numVal(report.retry_count) ?? 0, ptRetries);
    return mergeFrontendCountersIntoTiming(
      {
        missionId:
          textVal(report.mission_id) ??
          textVal(report.mission_run_id) ??
          textVal(backendMission?.mission_id),
        startedAt: textVal(mission?.started_at),
        finishedAt: textVal(mission?.completed_at),
        runEnd:
          textVal(report.run_end) ??
          textVal((report as { termination?: unknown }).termination) ??
          textVal(backendMission?.run_end),
        statement: textVal(report.statement),
        missionTimeSec: numVal(report.mission_time_s) ?? numVal(backendMission?.mission_time_s),
        retryEnabled:
          boolVal(report.retry_enabled) ??
          boolVal(backendMission?.retry_enabled) ??
          (retryCount > 0 ? true : null),
        retryCount,
        slopeTiltEnabled:
          boolVal(report.slope_tilt_enabled) ??
          boolVal(backendMission?.slope_tilt_enabled),
        alongTiltEnabled:
          boolVal(report.along_tilt_enabled) ??
          boolVal(backendMission?.along_tilt_enabled),
        pauseCount:
          numVal(report.pause_count) ??
          numVal((backendMission as { pause_count?: unknown } | null)?.pause_count),
        pauseReasons: Array.isArray(report.pause_reasons)
          ? report.pause_reasons.filter(
              (r): r is string => typeof r === "string" && r.trim().length > 0,
            )
          : Array.isArray((backendMission as { pause_reasons?: unknown } | null)?.pause_reasons)
            ? ((backendMission as { pause_reasons: unknown[] }).pause_reasons.filter(
                (r): r is string => typeof r === "string" && r.trim().length > 0,
              ))
            : null,
        rcUsed:
          boolVal(report.rc_used) === true ||
          rcUsedCount > 0 ||
          backendMission?.remote_state === "ON",
        rcUsedCount,
      },
      counters,
    );
  }, [backendMission, getReportForExport]);

  // Handle export completion - prompt user to clear logs or keep for review
  const handleExportComplete = () => {
    console.log(
      "[MissionReportScreen] 📤 Export completed - showing clear logs prompt",
    );
    // Show dialog asking if user wants to clear mission logs
    setClearLogsAfterExport(true);
    setShowClearLogsDialog(true);
  };

  // Export sheet -> open the Excel / PDF report exporter (hidden trigger below).
  const [reportExportSignal, setReportExportSignal] = useState(0);
  const handleRequestExportReport = useCallback(() => {
    setReportExportSignal((value) => value + 1);
  }, []);

  // Logs belong to the running mission, so they cannot be cleared mid-run.
  const clearLogsBlockedReason = effectiveMissionActive
    ? "Stop the mission before clearing its logs."
    : null;

  const handleRequestClearLogs = useCallback(() => {
    if (clearLogsBlockedReason) {
      showNotification("error", "Cannot Clear Logs", clearLogsBlockedReason);
      return;
    }
    setClearLogsAfterExport(false);
    setShowClearLogsDialog(true);
  }, [clearLogsBlockedReason]);

  // User confirmed to clear logs after export
  const handleClearLogsAfterExport = async () => {
    if (clearLogsBlockedReason) {
      // A mission started while the confirm dialog was open.
      setShowClearLogsDialog(false);
      showNotification("error", "Cannot Clear Logs", clearLogsBlockedReason);
      return;
    }
    try {
      console.log(
        "[MissionReportScreen] 🗑️ User confirmed - clearing mission logs after export",
      );
      if (!(await PersistentStorage.clearMissionLogs())) {
        throw new Error("The app could not clear the saved mission logs.");
      }

      // Clear local state
      setStatusMap({});
      setPreviousMissionData(null);
      setCurrentIndex(null);
      setMissionStartTime(null);
      setMissionEndTime(null);
      resetFrontendRunCounters();
      setShowClearLogsDialog(false);

      showNotification(
        "success",
        "Logs Cleared",
        "Mission logs cleared successfully",
      );
      console.log("[MissionReportScreen] ✅ Mission logs cleared after export");
    } catch (error) {
      console.error("[MissionReportScreen] ❌ Failed to clear logs:", error);
      showNotification("error", "Clear Failed", "Failed to clear mission logs");
    }
  };

  // User declined to clear logs - keep for review
  const handleKeepLogsAfterExport = () => {
    console.log(
      "[MissionReportScreen] 📋 User declined - keeping mission logs for review",
    );
    setShowClearLogsDialog(false);
    showNotification("info", "Logs Kept", "Mission logs preserved for review");
  };

  // Debug function to test mission events (for development/testing)
  const simulateWaypointReached = (wpSn: number) => {
    console.log(`[MissionReportScreen] 🧪 Simulating waypoint ${wpSn} reached`);
    setStatusMap((prev) => ({
      ...prev,
      [wpSn]: {
        ...(prev[wpSn] || {}),
        reached: true,
        status: "reached",
        timestamp: new Date().toISOString(),
      },
    }));
  };

  const simulateWaypointCompleted = (wpSn: number) => {
    console.log(
      `[MissionReportScreen] 🧪 Simulating waypoint ${wpSn} completed`,
    );
    setStatusMap((prev) => ({
      ...prev,
      [wpSn]: {
        ...(prev[wpSn] || {}),
        marked: true,
        status: "completed",
        timestamp: new Date().toISOString(),
        remark: "Test completion",
      },
    }));
  };

  // Test mission events by triggering them manually
  const testMissionEvents = () => {
    console.log(
      "[MissionReportScreen] 🧪 Testing mission events with waypoints:",
      waypoints.length,
    );

    if (waypoints.length === 0) {
      showNotification(
        "error",
        "No Marking Points",
        "Please load marking points first to test mission events",
      );
      return;
    }

    // Test waypoint 1 reached
    setTimeout(() => {
      console.log("[MissionReportScreen] 🧪 Simulating waypoint 1 reached...");
      simulateWaypointReached(1);
    }, 1000);

    // Test waypoint 1 completed
    setTimeout(() => {
      console.log(
        "[MissionReportScreen] 🧪 Simulating waypoint 1 completed...",
      );
      simulateWaypointCompleted(1);
    }, 3000);

    // Test current waypoint change
    setTimeout(() => {
      console.log(
        "[MissionReportScreen] 🧪 Simulating current waypoint change to 2...",
      );
      setCurrentIndex(1); // Waypoint 2 (0-based index)
    }, 5000);

    showNotification(
      "info",
      "Test Started",
      "Mission event simulation started - check console logs",
    );
  };

  // Add to window for debugging in development
  React.useEffect(() => {
    if (__DEV__) {
      (global as any).simulateWaypointReached = simulateWaypointReached;
      (global as any).simulateWaypointCompleted = simulateWaypointCompleted;
      (global as any).testMissionEvents = testMissionEvents;
      console.log(
        "[MissionReportScreen] Debug functions added to global scope:",
      );
      console.log("  - simulateWaypointReached(wpSn)");
      console.log("  - simulateWaypointCompleted(wpSn)");
      console.log("  - testMissionEvents() - runs full test sequence");
    }
  }, [waypoints.length]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;

      // Clear notification timeout on unmount to prevent memory leaks
      if (notificationTimeoutRef.current) {
        clearTimeout(notificationTimeoutRef.current);
        notificationTimeoutRef.current = null;
      }

      console.log(
        "[MissionReportScreen] Component unmounting - cleaned up timers",
      );
    };
  }, []);

  // Load persisted mission state on mount — single batch read for speed
  useEffect(() => {
    const loadPersistedState = async () => {
      try {
        // BATCH READ: Single AsyncStorage.multiGet instead of 6 separate reads
        const data = await PersistentStorage.loadAllMissionReportData();
        if (!data) return;

        if (data.statusMap && Object.keys(data.statusMap).length > 0) {
          setStatusMap(data.statusMap);
          console.log(
            "[MissionReportScreen] 📂 Restored status map with",
            Object.keys(data.statusMap).length,
            "entries",
          );
        }

        if (data.startTime) {
          setMissionStartTime(data.startTime);
          console.log("[MissionReportScreen] 📂 Restored mission start time");
        }

        if (data.endTime) {
          setMissionEndTime(data.endTime);
          console.log("[MissionReportScreen] 📂 Restored mission end time");
        }

        if (data.isActive) {
          // 🔧 FIX: Only restore mission active state if backend telemetry confirms mission is actually running
          // This prevents showing STOP button when backend mission is not running
          const currentBackendStatus = liveStore.getSnapshot().telemetry?.mission?.status
            ?.toString()
            .toLowerCase();
          const isBackendActuallyRunning =
            currentBackendStatus === "running" ||
            currentBackendStatus === "active";

          if (isBackendActuallyRunning) {
            setIsMissionActive(data.isActive);
            console.log(
              "[MissionReportScreen] 📂 Restored mission active state:",
              data.isActive,
              "(confirmed by backend)",
            );
          } else if (
            currentBackendStatus === undefined ||
            currentBackendStatus === ""
          ) {
            // If no telemetry yet, temporarily restore but will be corrected by MissionControlCard sync
            setIsMissionActive(data.isActive);
            console.log(
              "[MissionReportScreen] 📂 Restored mission active state temporarily (no telemetry yet):",
              data.isActive,
            );
          } else {
            setIsMissionActive(false);
            console.log(
              "[MissionReportScreen] 📂 Skipped restoring mission active state - backend shows:",
              currentBackendStatus || "no status",
            );
          }
        }

        if (data.mode) {
          setMissionMode(data.mode);
          console.log(
            "[MissionReportScreen] 📂 Restored mission mode:",
            data.mode,
          );
        } else {
          // Ensure mode is set to default if no saved mode
          setMissionMode("DGPS Mark");
        }

        // Restore UI state
        if (data.uiState) {
          if (data.uiState.currentIndex !== undefined) {
            setCurrentIndex(data.uiState.currentIndex);
            console.log(
              "[MissionReportScreen] 📂 Restored current waypoint index:",
              data.uiState.currentIndex,
            );
          }
          if (data.uiState.mode) {
            setMode(data.uiState.mode);
            console.log(
              "[MissionReportScreen] 📂 Restored mode:",
              data.uiState.mode,
            );
          }
          const migratedPanels = migrateLegacyPanelVisibility(data.uiState);
          if (Object.keys(migratedPanels).length > 0) {
            setPanelVisibility((prev) => ({ ...prev, ...migratedPanels }));
          }
          // Always start collapsed. Restoring expanded mounts LegendList
          // before waypoint coords are normalized and crashes on launch.
        }
      } catch (error) {
        console.error(
          "[MissionReportScreen] Failed to load persisted state:",
          error,
        );
      }
    };

    loadPersistedState();
  }, []);

  // Auto-save statusMap changes
  useEffect(() => {
    if (Object.keys(statusMap).length > 0) {
      PersistentStorage.saveStatusMap(statusMap).catch((error) => {
        console.error(
          "[MissionReportScreen] Failed to persist statusMap:",
          error,
        );
      });
    }
  }, [statusMap]);

  // Auto-save mission times and active state
  useEffect(() => {
    if (missionStartTime) {
      PersistentStorage.saveMissionStartTime(missionStartTime).catch(
        (error) => {
          console.error(
            "[MissionReportScreen] Failed to persist start time:",
            error,
          );
        },
      );
    }
  }, [missionStartTime]);

  useEffect(() => {
    if (missionEndTime) {
      PersistentStorage.saveMissionEndTime(missionEndTime).catch((error) => {
        console.error(
          "[MissionReportScreen] Failed to persist end time:",
          error,
        );
      });
    }
  }, [missionEndTime]);

  useEffect(() => {
    PersistentStorage.saveMissionActive(isMissionActive).catch((error) => {
      console.error(
        "[MissionReportScreen] Failed to persist active state:",
        error,
      );
    });
  }, [isMissionActive]);

  useEffect(() => {
    if (missionMode) {
      PersistentStorage.saveMissionMode(missionMode).catch((error) => {
        console.error(
          "[MissionReportScreen] Failed to persist mission mode:",
          error,
        );
      });
    }
  }, [missionMode]);

  // Auto-save UI state changes
  useEffect(() => {
    PersistentStorage.saveMissionReportUIState({
      currentIndex,
      mode,
      isRobotStatusVisible,
      isMissionProgressVisible,
      isDistanceToTargetVisible,
      isAccuracyMonitorVisible,
      isMissionControlsVisible,
      isBottomTableVisible,
      isBottomTableExpanded,
    });
  }, [
    currentIndex,
    mode,
    isRobotStatusVisible,
    isMissionProgressVisible,
    isAccuracyMonitorVisible,
    isDistanceToTargetVisible,
    isMissionControlsVisible,
    isBottomTableVisible,
    isBottomTableExpanded,
  ]);
  useEffect(() => {
    if (!isVisible) {
      return undefined;
    }

    // Subscribe to mission events from backend
    const unsubscribe = onMissionEvent((event: any) => {
      if (!mountedRef.current) return;
      // Only meaningful report changes may request a canonical read; a
      // steady 50 Hz mission_status stream must not (and cannot) postpone it.
      const classification = classifyMissionEventForReport(
        event,
        missionReportSignatureRef.current,
      );
      missionReportSignatureRef.current = classification.signature;
      if (classification.refresh) refreshLiveMarkingPoints();

      const rawEventType = event.type || event.event || event.event_type;
      const eventType = (() => {
        if (rawEventType) {
          const raw = String(rawEventType);
          if (raw.startsWith("point_")) return "point_mission_event";
          return raw;
        }
        if (
          event.state !== undefined &&
          (event.dist_to_goal !== undefined || event.rpp_state !== undefined)
        ) {
          return "mission_status";
        }
        if (
          event.mission_state !== undefined ||
          event.mission_mode !== undefined ||
          event.current_waypoint !== undefined ||
          event.total_waypoints !== undefined
        ) {
          return "mission_status";
        }
        return "unknown";
      })();

      // NRP_ROS LEGACY DISABLED — ignore old mission_event types (use point_mission_event on PX4)
      const NRP_ROS_LEGACY_EVENTS = new Set([
        "bulk_skip",
        "waypoint_reached",
        "waypoint_marked",
        "waypoint_completed",
        "waiting_for_manual",
        "mission_event",
        "failsafe_resumed",
        "failsafe_restarted",
        "obstacle_detection_changed",
        "led_controller_changed",
      ]);
      if (NRP_ROS_LEGACY_EVENTS.has(eventType)) {
        return;
      }
      // NRP_ROS LEGACY DISABLED — nested NRP mission_status shape (mission_state + current_waypoint)
      if (
        event.mission_state !== undefined &&
        event.current_waypoint !== undefined &&
        event.state === undefined
      ) {
        return;
      }

      // WORKAROUND: Check if this is a spray suppressed message from SERVER_ACTIVITY
      // Backend logs "Mission: Spray suppressed: accuracy XXmm > YYmm" but doesn't send proper events
      // Match only the full "Mission: Spray suppressed" pattern to avoid duplicates
      if (
        event.message &&
        typeof event.message === "string" &&
        event.message.includes("Mission: Spray suppressed")
      ) {
        console.log(
          "[MissionReportScreen] 🚫 Detected spray suppression message:",
          event.message,
        );
        // Mark the most recent waypoint as skipped — read prev inside functional updater
        setStatusMap((prev) => {
          const currentWpIndex = Object.keys(prev).length;
          const allWps = waypointsRef.current;
          if (currentWpIndex > 0 && currentWpIndex <= allWps.length) {
            const wpId = allWps[currentWpIndex - 1]?.sn;
            if (wpId && prev[wpId]) {
              console.log(
                `[MissionReportScreen] ⏭️ Marking waypoint ${wpId} as SKIPPED (spray suppressed)`,
              );
              return {
                ...prev,
                [wpId]: {
                  ...prev[wpId],
                  status: "skipped",
                  remark: "Skipped - GPS accuracy too low",
                },
              };
            }
          }
          return prev;
        });
      }

      // Handle bulk skip events (backend emits event_type: 'bulk_skip')
      if (
        eventType === "bulk_skip" ||
        event.event_type === "bulk_skip" ||
        (event.data && event.data.event_type === "bulk_skip")
      ) {
        try {
          const skipFrom =
            event.skip_from ??
            event.data?.skip_from ??
            event.skipped_from ??
            event.data?.skipped_from;
          const skipTo =
            event.skip_to ??
            event.data?.skip_to ??
            event.skipped_to ??
            event.data?.skipped_to;
          const nextWp =
            event.next_waypoint ??
            event.data?.next_waypoint ??
            event.next_waypoint_id ??
            null;
          console.log("[MissionReportScreen] ⏭️ Bulk skip event received", {
            skipFrom,
            skipTo,
            nextWp,
          });

          if (
            typeof skipFrom === "number" &&
            typeof skipTo === "number" &&
            skipTo >= skipFrom
          ) {
            const timestamp = event.timestamp
              ? typeof event.timestamp === "string"
                ? event.timestamp
                : new Date(event.timestamp).toISOString()
              : new Date().toISOString();

            // Capture previous statuses for audit/undo and mark as skipped —
            // both read prev inside the functional updater to avoid stale refs
            setStatusMap((prev) => {
              const copy = { ...prev };
              const prevStatuses: Record<number, WpStatus | null> = {};
              waypointsRef.current.forEach((wp) => {
                if (wp.sn >= skipFrom && wp.sn <= skipTo) {
                  prevStatuses[wp.sn] = prev[wp.sn] ?? null;
                  copy[wp.sn] = {
                    ...(copy[wp.sn] || {}),
                    status: "skipped",
                    timestamp,
                    remark: "Skipped (bulk)",
                  } as WpStatus;
                }
              });

              // Fire-and-forget: persist audit then update UI history
              const recordId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
              const auditRecord: any = {
                id: recordId,
                skipFrom,
                skipTo,
                timestamp,
                previousStatuses: prevStatuses,
              };
              PersistentStorage.saveSkipAuditRecord(auditRecord).catch((err) =>
                console.warn(
                  "[MissionReportScreen] Failed to save skip audit",
                  err,
                ),
              );
              setSkipHistory((h) => [auditRecord as any].concat(h));
              setUndoPrompt({ visible: true, id: recordId });
              if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
              undoTimerRef.current = setTimeout(() => {
                setUndoPrompt({ visible: false, id: null });
                undoTimerRef.current = null;
              }, 8000);

              return copy;
            });

            // Advance current index to next waypoint if provided
            if (typeof nextWp === "number" && nextWp > 0) {
              const newIndex = Math.max(0, nextWp - 1);
              setCurrentIndex(newIndex);
            }
          }
        } catch (err) {
          console.error(
            "[MissionReportScreen] Error processing bulk_skip event",
            err,
          );
        }
      }

      // DEBUG: Log distance-to-next-waypoint from backend
      const distToNext =
        event.wp_dist_cm ??
        event.distance_to_next ??
        event.dist_to_wp ??
        event.data?.wp_dist_cm ??
        event.data?.distance_to_next ??
        telemetryRef.current.wp_dist_cm;
      if (distToNext != null) {
        console.log(
          `[MissionReportScreen] 📏 Distance to next WP: ${distToNext} cm (${(distToNext / 100).toFixed(2)} m) [eventType: ${eventType}]`,
        );
      }

      // Skip high-frequency events (mission_status, unknown telemetry updates)
      if (eventType === "mission_status" || eventType === "unknown") {
        // Process state updates silently without logging
        if (
          eventType === "unknown" &&
          event.data?.message === "Telemetry update"
        ) {
          return; // Ignore telemetry update events
        }
      }

      // Handle waypoint reached events (multiple possible event formats)
      if (
        eventType === "waypoint_reached" ||
        event.event_type === "waypoint_reached" ||
        (event.data && event.data.event_type === "waypoint_reached")
      ) {
        const wpId =
          event.waypoint_id ??
          event.waypointId ??
          event.id ??
          event.data?.waypoint_id ??
          event.data?.waypointId ??
          event.data?.id ??
          0;
        const timestamp = event.timestamp
          ? typeof event.timestamp === "string"
            ? event.timestamp
            : new Date(event.timestamp).toISOString()
          : new Date().toISOString();

        console.log(
          `[MissionReportScreen] 🎯 Processing waypoint_reached: wpId=${wpId}, mode=${modeRef.current}, waypoints.length=${waypointsRef.current.length}`,
        );

        // Find the corresponding waypoint by waypoint_id to get the correct sn
        const targetWaypoint = waypointsRef.current.find(
          (wp) => wp.sn === wpId,
        );
        const statusKey = targetWaypoint ? targetWaypoint.sn : wpId;
        const currentMode = modeRef.current;

        // CONTINUOUS / DASH modes — simplified status, no accuracy tracking
        if (currentMode === "CONTINUOUS" || currentMode === "DASH") {
          let status: WpStatus["status"];
          let remark: string;

          if (currentMode === "CONTINUOUS") {
            if (event.is_first) {
              status = "spray_on";
              remark = "Spray ON";
            } else if (event.is_last) {
              status = "spray_off";
              remark = "Spray OFF";
            } else {
              status = "passed";
              remark = "Passed";
            }
          } else {
            // DASH mode
            if (event.is_first) {
              status = "spray_on";
              remark = "Dash Started";
            } else {
              status = "passed";
              remark = "Passed";
            }
          }

          // Move downgrade guard and nextEntry construction inside functional updater
          // so they read fresh state from `prev` instead of stale `statusMapRef.current`
          setStatusMap((prev) => {
            const prevEntry = prev[statusKey];
            if (isStatusDowngrade(prevEntry?.status, status)) {
              console.log(
                `[MissionReportScreen] 🛡️ Blocked status downgrade for WP ${statusKey}: ${prevEntry?.status} → ${status}`,
              );
              return prev;
            }
            const nextEntry = {
              ...(prevEntry || {}),
              reached: true,
              status,
              timestamp,
              remark,
              pile: event.pile ?? prevEntry?.pile,
              rowNo: event.rowNo ?? event.row_no ?? prevEntry?.rowNo,
            } as WpStatus;

            if (!prevEntry || prevEntry.status !== nextEntry.status) {
              console.log(
                `[MissionReportScreen] ✅ [${currentMode}] Waypoint ${statusKey} → ${status} at ${timestamp}`,
              );
              return { ...prev, [statusKey]: nextEntry };
            }
            return prev;
          });
        } else {
          // AUTO / MANUAL modes — existing logic with accuracy tracking
          const roverLat =
            event.position?.lat ?? telemetryRef.current.global?.lat;
          const roverLon =
            event.position?.lng ?? telemetryRef.current.global?.lon;
          const hrms = telemetryRef.current.hrms;
          const vrms = telemetryRef.current.vrms;

          const rawBackendAccuracyMm =
            event.radial_error_mm ??
            event.accuracy_error_mm ??
            event.data?.radial_error_mm ??
            event.data?.accuracy_error_mm ??
            telemetryRef.current.radial_error_mm ??
            telemetryRef.current.accuracy?.radial_error_mm ??
            null;

          const parsedBackendAccuracyMm =
            rawBackendAccuracyMm !== null ? Number(rawBackendAccuracyMm) : null;

          const backendAccuracyMm =
            parsedBackendAccuracyMm !== null &&
            Number.isFinite(parsedBackendAccuracyMm) &&
            parsedBackendAccuracyMm >= 0
              ? parsedBackendAccuracyMm
              : null;

          let accuracyData: {
            accuracy_level?: string;
            position_error_cm?: number;
          } = {};
          if (backendAccuracyMm != null) {
            const accuracy = getAccuracyLevel(backendAccuracyMm);
            accuracyData = {
              accuracy_level: accuracy.level,
              position_error_cm: backendAccuracyMm / 10,
            };
            console.log(
              `[MissionReportScreen] 📊 Backend accuracy for WP ${statusKey}: ${backendAccuracyMm.toFixed(1)}mm (${accuracy.label})`,
            );
          } else {
            console.log(
              `[MissionReportScreen] ⚠️ No backend accuracy for WP ${statusKey}, sources checked:`,
              {
                event_accuracy_error_mm: event.accuracy_error_mm,
              },
            );
          }

          // Move downgrade guard and nextEntry inside functional updater
          // to read fresh state from `prev` instead of stale `statusMapRef.current`
          setStatusMap((prev) => {
            const prevEntry = prev[statusKey];

            // GUARD: Don't downgrade a completed/skipped waypoint back to reached
            if (isStatusDowngrade(prevEntry?.status, "reached")) {
              console.log(
                `[MissionReportScreen] 🛡️ Blocked status downgrade for WP ${statusKey}: ${prevEntry?.status} → reached`,
              );
              return prev;
            }

            const nextEntry = {
              ...(prevEntry || {}),
              reached: true,
              status: "reached",
              timestamp,
              pile: event.pile ?? prevEntry?.pile,
              rowNo: event.rowNo ?? event.row_no ?? prevEntry?.rowNo,
              hrms: hrms ?? prevEntry?.hrms,
              vrms: vrms ?? prevEntry?.vrms,
              lat_achieved: roverLat ?? prevEntry?.lat_achieved,
              lon_achieved: roverLon ?? prevEntry?.lon_achieved,
              ...accuracyData,
            } as WpStatus;

            const changed =
              !prevEntry ||
              prevEntry.status !== nextEntry.status ||
              prevEntry.reached !== nextEntry.reached ||
              prevEntry.pile !== nextEntry.pile ||
              prevEntry.rowNo !== nextEntry.rowNo ||
              prevEntry.accuracy_level !== nextEntry.accuracy_level;

            if (changed) {
              console.log(
                `[MissionReportScreen] ✅ Waypoint ${statusKey} reached at ${timestamp}`,
              );
              return { ...prev, [statusKey]: nextEntry };
            }
            return prev;
          });
        }
      }

      // Handle waypoint marked/completed events (multiple possible event formats)
      if (
        eventType === "waypoint_marked" ||
        eventType === "waypoint_completed" ||
        event.event_type === "waypoint_marked" ||
        event.event_type === "waypoint_completed" ||
        (event.data &&
          (event.data.event_type === "waypoint_marked" ||
            event.data.event_type === "waypoint_completed"))
      ) {
        const wpId =
          event.waypoint_id ??
          event.waypointId ??
          event.id ??
          event.data?.waypoint_id ??
          event.data?.waypointId ??
          event.data?.id ??
          0;
        const timestamp = event.timestamp
          ? typeof event.timestamp === "string"
            ? event.timestamp
            : new Date(event.timestamp).toISOString()
          : new Date().toISOString();
        const markingStatus =
          event.marking_status ??
          event.markingStatus ??
          event.status ??
          event.data?.marking_status ??
          "completed";

        // DEBUG: Log the full event to see what backend is sending
        console.log(
          "[MissionReportScreen] 📦 Full waypoint event:",
          JSON.stringify(event, null, 2),
        );
        console.log(
          `[MissionReportScreen] ✅ Processing waypoint_marked/completed: wpId=${wpId}, status=${markingStatus}`,
        );
        console.log("[MissionReportScreen] 🔍 Event fields:", {
          marking_status: event.marking_status,
          markingStatus: event.markingStatus,
          status: event.status,
          servo_suppressed: event.servo_suppressed,
          gps_failsafe: event.gps_failsafe,
        });

        // Find the corresponding waypoint by waypoint_id to get the correct sn
        const targetWaypoint = waypointsRef.current.find(
          (wp) => wp.sn === wpId,
        );
        const statusKey = targetWaypoint ? targetWaypoint.sn : wpId;

        // Get hrms from telemetry for accuracy fallback
        const hrms = telemetryRef.current.hrms;

        const rawAccuracyMm =
          event.accuracy_error_mm ?? event.data?.accuracy_error_mm ?? null;

        const parsedAccuracyMm =
          rawAccuracyMm !== null ? Number(rawAccuracyMm) : null;

        const backendAccuracyMm =
          parsedAccuracyMm !== null &&
          Number.isFinite(parsedAccuracyMm) &&
          parsedAccuracyMm >= 0
            ? parsedAccuracyMm
            : null;

        const isSkipped = String(markingStatus).toLowerCase() === "skipped";

        setStatusMap((prev) => {
          const prevEntry = prev[statusKey];

          /**
           * Once a completed point has a valid accuracy,
           * later events must not replace it.
           */
          const hasFrozenAccuracy =
            prevEntry?.status === "completed" &&
            typeof prevEntry.position_error_cm === "number" &&
            Number.isFinite(prevEntry.position_error_cm);

          const accuracyData:
            | {
                accuracy_level: string;
                position_error_cm: number;
              }
            | Record<string, never> =
            !isSkipped && !hasFrozenAccuracy && backendAccuracyMm !== null
              ? {
                  accuracy_level: getAccuracyLevel(backendAccuracyMm).level,

                  /**
                   * Mission Report currently stores this
                   * field in centimetres.
                   */
                  position_error_cm: backendAccuracyMm / 10,
                }
              : {};

          const nextEntry: WpStatus = {
            ...(prevEntry ?? {}),

            marked: !isSkipped,

            status: isSkipped ? "skipped" : "completed",

            timestamp,

            pile: event.pile ?? event.data?.pile ?? prevEntry?.pile,

            rowNo:
              event.rowNo ??
              event.row_no ??
              event.data?.rowNo ??
              event.data?.row_no ??
              prevEntry?.rowNo,

            remark:
              event.remark ??
              event.data?.remark ??
              (isSkipped ? "Skipped" : "Marked"),

            ...accuracyData,

            survey: pickBestRawGnssSurvey(
              prevEntry?.survey,
              extractRawGnssSurvey(event),
              extractRawGnssSurvey(event.data),
              extractRawGnssSurvey(event.accuracy),
            ),
          };

          const changed =
            !prevEntry ||
            prevEntry.status !== nextEntry.status ||
            prevEntry.marked !== nextEntry.marked ||
            prevEntry.timestamp !== nextEntry.timestamp ||
            prevEntry.pile !== nextEntry.pile ||
            prevEntry.rowNo !== nextEntry.rowNo ||
            prevEntry.remark !== nextEntry.remark ||
            prevEntry.accuracy_level !== nextEntry.accuracy_level ||
            prevEntry.position_error_cm !== nextEntry.position_error_cm ||
            prevEntry.survey !== nextEntry.survey;

          if (!changed) {
            return prev;
          }

          return {
            ...prev,
            [statusKey]: nextEntry,
          };
        });

        const statusEmoji = markingStatus === "skipped" ? "⏭️" : "✅";
        console.log(
          `[MissionReportScreen] ${statusEmoji} Waypoint ${statusKey} ${markingStatus} at ${timestamp}`,
        );
      }

      // waypoint_hold_complete — hold period done, servo sequence about to run (AUTO + MANUAL)
      // No statusMap update needed here — waypoint_marked/waypoint_skipped follows immediately
      if (
        eventType === "waypoint_hold_complete" ||
        event.event_type === "waypoint_hold_complete"
      ) {
        const wpId =
          event.waypoint_id ?? event.waypointId ?? event.current_waypoint ?? 0;
        console.log(
          `[MissionReportScreen] ⏱️ Hold complete for WP ${wpId}, should_mark=${event.should_mark}`,
        );
        // Intentionally no statusMap change — waypoint_marked or waypoint_skipped fires next
      }

      // DASH MODE: dash_completed — overwrite last waypoint with final summary
      if (
        eventType === "dash_completed" ||
        event.event_type === "dash_completed"
      ) {
        const allWps = waypointsRef.current;
        if (allWps.length > 0) {
          const lastWpSn = allWps[allWps.length - 1].sn;
          const timestamp = event.timestamp
            ? typeof event.timestamp === "string"
              ? event.timestamp
              : new Date(event.timestamp).toISOString()
            : new Date().toISOString();
          const distance =
            event.cumulative_distance ?? event.total_distance ?? "";
          const distanceDisplay = distance
            ? ` | ${Number(distance).toFixed(1)}m`
            : "";

          setStatusMap((prev) => ({
            ...prev,
            [lastWpSn]: {
              ...(prev[lastWpSn] || {}),
              status: "mission_end",
              remark: `Done${distanceDisplay}`,
              timestamp,
            } as WpStatus,
          }));
          console.log(
            `[MissionReportScreen] 🏁 [DASH] dash_completed: last WP ${lastWpSn} → mission_end${distanceDisplay}`,
          );
        }
      }

      // MANUAL MODE ONLY: waypoint_completed_manual — WP is done, mission paused waiting for user NEXT
      if (
        eventType === "waypoint_completed_manual" ||
        event.event_type === "waypoint_completed_manual"
      ) {
        const wpId =
          event.waypoint_id ?? event.waypointId ?? event.current_waypoint ?? 0;
        const timestamp = event.timestamp
          ? typeof event.timestamp === "string"
            ? event.timestamp
            : new Date(event.timestamp).toISOString()
          : new Date().toISOString();

        console.log(
          `[MissionReportScreen] 🖐️ MANUAL waypoint_completed_manual: wpId=${wpId}, waiting_for_manual=${event.waiting_for_manual}`,
        );

        if (wpId > 0) {
          const targetWaypoint = waypointsRef.current.find(
            (wp) => wp.sn === wpId,
          );
          const statusKey = targetWaypoint ? targetWaypoint.sn : wpId;

          // Move downgrade guard inside functional updater for fresh state
          setStatusMap((prev) => {
            const prevEntry = prev[statusKey];
            if (isStatusDowngrade(prevEntry?.status, "completed")) {
              console.log(
                `[MissionReportScreen] 🛡️ Blocked status downgrade for WP ${statusKey}: ${prevEntry?.status} → completed`,
              );
              return prev;
            }
            return {
              ...prev,
              [statusKey]: {
                ...(prevEntry || {}),
                marked: true,
                status: "completed",
                timestamp,
              } as WpStatus,
            };
          });
        }

        // Signal UI that NEXT button needs to be pressed to continue
        if (event.waiting_for_manual) {
          setWaitingForManual(true);
          console.log(
            "[MissionReportScreen] 🖐️ MANUAL mode: waiting for user to press NEXT",
          );
        }
      }

      // PX4 point_mission_event — consumed by usePointMissionEvents; skip duplicate handling here
      if (
        eventType === "point_mission_event" ||
        (event.event_type && String(event.event_type).startsWith("point_"))
      ) {
        return;
      }

      // Handle mission completed event - including mission_state: completed
      if (
        eventType === "mission_completed" ||
        event.event_type === "mission_completed" ||
        event.mission_state === "completed" ||
        event.state === "completed" ||
        (event.data && event.data.event_type === "mission_completed") ||
        (event.data && event.data.mission_state === "completed")
      ) {
        console.log(
          "[MissionReportScreen] 🏁 Mission completed event received from backend",
        );
        console.log("[MissionReportScreen] Completion event details:", {
          eventType,
          mission_state: event.mission_state,
          completion_time: event.completion_time,
          mission_duration: event.mission_duration,
        });

        // Set mission start time if not set (fallback for missed start event)
        if (!missionStartTimeRef.current) {
          console.log(
            "[MissionReportScreen] ⚠️ Mission start time was not set! Using fallback.",
          );
          // Calculate start time from completion_time and mission_duration if available
          if (event.completion_time && event.mission_duration) {
            const completionDate = new Date(event.completion_time);
            const startDate = new Date(
              completionDate.getTime() - event.mission_duration * 1000,
            );
            setMissionStartTime(startDate);
            console.log(
              "[MissionReportScreen] ✅ Calculated mission start time from duration:",
              startDate,
            );
          } else {
            // Fallback: use current time minus 1 minute as approximate start
            setMissionStartTime(new Date(Date.now() - 60000));
            console.log(
              "[MissionReportScreen] ⚠️ Using fallback start time (1 minute ago)",
            );
          }
        }

        // Set mission end time if not already set
        if (!missionEndTimeRef.current) {
          const completionTime = event.completion_time
            ? new Date(event.completion_time)
            : new Date();
          setMissionEndTime(completionTime);
          console.log(
            "[MissionReportScreen] ✅ Mission end time set:",
            completionTime,
          );
        }

        // Mark mission as inactive
        setIsMissionActive(false);
        console.log(
          "[MissionReportScreen] ✅ isMissionActive set to false - button will reset to START",
        );

        // Preserve mission data for export
        preserveCurrentMission.current();

        // Show completion notification
        showNotification(
          "success",
          "Mission Completed",
          "All marking points have been processed!",
        );

        // Show completion dialog immediately after confirmed backend completion.
        if (mountedRef.current) {
          setShowCompletionDialog(true);
        }
        return;
      }

      // Handle mission status updates (high frequency - no notifications)
      if (eventType === "mission_status") {
        const px4State = event.state ?? event.mission_state;
        if (px4State === "running" || px4State === "paused") {
          setIsMissionActive(true);
        } else if (
          px4State === "completed" ||
          px4State === "stopped" ||
          px4State === "idle"
        ) {
          setIsMissionActive(false);
        }

        if (
          POINT_MISSION_ENABLED &&
          typeof event.point_index === "number" &&
          event.point_index >= 0
        ) {
          setCurrentIndex(event.point_index);
        }

        // Check if mission was paused (by GPS failsafe or manual action)
        if (px4State === "paused" || px4State === "PAUSED") {
          console.log(
            "[MissionReportScreen] 🔴 MISSION STATE CHANGED TO PAUSED",
          );
          console.log(
            "[MissionReportScreen] 📋 Pause reason:",
            event.pause_reason || event.reason || "Unknown",
          );
          console.log(
            "[MissionReportScreen] 📋 GPS Failsafe mode:",
            telemetryRef.current.gps_failsafe?.mode,
          );
          console.log(
            "[MissionReportScreen] 📋 Full pause event:",
            JSON.stringify(event),
          );
        }

        let statusUpdated = false;

        if (event.current_waypoint != null) {
          const newIndex = event.current_waypoint - 1; // Convert from 1-based to 0-based
          const currentWaypointNumber = event.current_waypoint;
          setCurrentIndex((prev) => {
            if (prev === newIndex) return prev;

            // Guard: only advance forward when the waypoint being left is terminal.
            // Backend can send current_waypoint:N before waypoint_marked for N-1 arrives,
            // which would jump the indicator ahead. Auto-derive corrects it once the
            // waypoint_marked event arrives and statusMap updates.
            if (newIndex > (prev ?? -1)) {
              const leavingWp =
                prev !== null ? waypointsRef.current[prev] : null;
              if (leavingWp) {
                const leavingStatus = statusMapRef.current[leavingWp.sn];
                if (
                  !leavingStatus ||
                  (leavingStatus.status !== "completed" &&
                    leavingStatus.status !== "skipped")
                ) {
                  console.log(
                    `[MissionReportScreen] ⏸ Holding indicator at index ${prev} — WP${leavingWp.sn} not yet terminal (${leavingStatus?.status ?? "no status"})`,
                  );
                  return prev;
                }
              }
            }

            console.log(
              `[MissionReportScreen] ✦ Current waypoint changed: index ${prev} -> ${newIndex} (waypoint #${currentWaypointNumber})`,
            );
            console.log(
              `[MissionReportScreen] ✦ Looking for waypoint with sn=${currentWaypointNumber} in ${waypointsRef.current.length} waypoints`,
            );

            const targetWaypoint = waypointsRef.current.find(
              (wp) => wp.sn === currentWaypointNumber,
            );
            if (targetWaypoint) {
              console.log(`[MissionReportScreen] ✦ Found target waypoint:`, {
                sn: targetWaypoint.sn,
                block: targetWaypoint.block,
                row: targetWaypoint.row,
                pile: targetWaypoint.pile,
              });
            } else {
              console.log(
                `[MissionReportScreen] ⚠️ Target waypoint sn=${currentWaypointNumber} not found in waypoints array`,
              );
            }

            statusUpdated = true;
            return newIndex;
          });
        }

        if (event.mission_mode) {
          const backendMode = String(event.mission_mode).toLowerCase();
          const nextMode = mapBackendMissionModeToUiMode(event.mission_mode);

          if (nextMode && nextMode !== modeRef.current) {
            console.log(
              `[MissionReportScreen] Syncing Mission Control mode from backend: ${modeRef.current} -> ${nextMode}`,
            );
            modeRef.current = nextMode;
            setMode(nextMode);
            statusUpdated = true;
          }
        }

        // Check if mission_status contains waypoint completion info
        if (event.waypoint_status && event.current_waypoint) {
          const wpId = event.current_waypoint;
          const targetWaypoint = waypointsRef.current.find(
            (wp) => wp.sn === wpId,
          );
          const statusKey = targetWaypoint ? targetWaypoint.sn : wpId;

          const incomingStatus =
            event.waypoint_status === "completed"
              ? "completed"
              : event.waypoint_status === "reached"
                ? "reached"
                : event.waypoint_status;

          console.log(
            `[MissionReportScreen] 📊 Mission status contains waypoint info: wpId=${wpId}, status=${incomingStatus}`,
          );

          // Move downgrade guard and nextEntry inside functional updater
          setStatusMap((prev) => {
            const prevEntry = prev[statusKey];

            if (isStatusDowngrade(prevEntry?.status, incomingStatus)) {
              console.log(
                `[MissionReportScreen] 🛡️ Blocked status downgrade for WP ${statusKey}: ${prevEntry?.status} → ${incomingStatus}`,
              );
              return prev;
            }

            const nextEntry = {
              ...(prevEntry || {}),
              status: incomingStatus,
              timestamp: event.timestamp
                ? typeof event.timestamp === "string"
                  ? event.timestamp
                  : new Date(event.timestamp).toISOString()
                : new Date().toISOString(),
              reached:
                event.waypoint_status === "reached" ||
                event.waypoint_status === "completed",
              marked: event.waypoint_status === "completed",
              pile: event.pile ?? prevEntry?.pile,
              rowNo: event.rowNo ?? event.row_no ?? prevEntry?.rowNo,
              remark: event.remark ?? prevEntry?.remark,
              accuracy_level: event.accuracy_level ?? prevEntry?.accuracy_level,
              position_error_cm:
                event.position_error_cm ?? prevEntry?.position_error_cm,
            } as WpStatus;

            const changed =
              !prevEntry ||
              prevEntry.status !== nextEntry.status ||
              prevEntry.reached !== nextEntry.reached ||
              prevEntry.marked !== nextEntry.marked ||
              prevEntry.pile !== nextEntry.pile ||
              prevEntry.rowNo !== nextEntry.rowNo ||
              prevEntry.remark !== nextEntry.remark ||
              prevEntry.accuracy_level !== nextEntry.accuracy_level ||
              prevEntry.position_error_cm !== nextEntry.position_error_cm;

            if (changed) {
              return { ...prev, [statusKey]: nextEntry };
            }
            return prev;
          });
          statusUpdated = true;
        }

        // Only log mission_status when something actually changed to reduce noise
        if (statusUpdated) {
          console.log("[MissionReportScreen] Mission status updated:", {
            current_waypoint: event.current_waypoint,
            mission_mode: event.mission_mode,
            waypoint_status: event.waypoint_status,
            waypoints_count: waypointsRef.current.length,
          });
        }
        return;
      }

      // Handle mission errors
      if (eventType === "mission_error") {
        const errorMsg =
          event.message || event.error || "Unknown mission error";
        console.error(
          `[MissionReportScreen] ❌ Mission error: ${errorMsg}`,
          event,
        );
        showNotification("error", "Mission Error", errorMsg);
      }

      // Handle mission state changes (show notifications only for important events)
      if (eventType === "mission_started") {
        console.log("[MissionReportScreen] 🚀 Mission started");
        setMissionStartTime(new Date());
        setMissionEndTime(null); // Reset end time for new mission
        setIsMissionActive(true); // Mark mission as active
      }

      if (
        eventType === "mission_paused" ||
        event.mission_state === "paused" ||
        (event.data && event.data.mission_state === "paused")
      ) {
        console.log("[MissionReportScreen] ⏸️ Mission paused");
        console.log("[MissionReportScreen] 📋 Pause event details:", {
          eventType,
          mission_state: event.mission_state,
          gps_failsafe_triggered: event.gps_failsafe_triggered,
          reason: event.reason,
          current_waypoint: event.current_waypoint,
          wp_dist_cm: event.wp_dist_cm,
          full_event: JSON.stringify(event),
        });
        // Show notification to user
        showNotification(
          "info",
          "Mission Paused",
          event.reason || "Mission paused by system",
        );
      }

      if (eventType === "mission_resumed") {
        console.log("[MissionReportScreen] ▶️ Mission resumed");
      }

      // Note: mission_completed is handled earlier in the event handler (line ~848)

      // Catch-all handler for any other mission events that might contain waypoint updates
      // Exclude mission_progress - it's a high-frequency status ping, not a waypoint state change
      if (
        eventType !== "mission_status" &&
        eventType !== "unknown" &&
        eventType !== "mission_progress" &&
        eventType !== "waypoint_hold_complete" &&
        eventType !== "waypoint_completed_manual" &&
        (event.waypoint_id || event.id || event.current_waypoint)
      ) {
        console.log(
          `[MissionReportScreen] 🔍 Unhandled mission event with waypoint info:`,
          {
            eventType,
            waypoint_id: event.waypoint_id,
            id: event.id,
            current_waypoint: event.current_waypoint,
            status: event.status,
            event_type: event.event_type,
          },
        );

        // Try to extract waypoint status updates from any unhandled events
        const wpId =
          event.waypoint_id ??
          event.waypointId ??
          event.id ??
          event.current_waypoint ??
          0;
        if (wpId > 0 && waypointsRef.current.length > 0) {
          const targetWaypoint = waypointsRef.current.find(
            (wp) => wp.sn === wpId,
          );
          const statusKey = targetWaypoint ? targetWaypoint.sn : wpId;

          // Check for any status indicators in the event
          if (
            event.status === "completed" ||
            event.status === "reached" ||
            event.status === "marked" ||
            event.status === "skipped"
          ) {
            // Move all reads inside functional updater to avoid stale statusMapRef
            setStatusMap((prev) => {
              const prevEntry = prev[statusKey];

              // GUARD: Don't downgrade a completed/skipped waypoint
              if (isStatusDowngrade(prevEntry?.status, event.status)) {
                console.log(
                  `[MissionReportScreen] 🛡️ Blocked status downgrade for WP ${statusKey}: ${prevEntry?.status} → ${event.status}`,
                );
                return prev;
              }

              console.log(
                `[MissionReportScreen] 📝 Extracting status from unhandled event: wpId=${wpId}, status=${event.status}`,
              );

              const nextEntry = {
                ...(prevEntry || {}),
                status: event.status,
                timestamp: event.timestamp
                  ? typeof event.timestamp === "string"
                    ? event.timestamp
                    : new Date(event.timestamp).toISOString()
                  : new Date().toISOString(),
                reached:
                  event.status === "reached" || event.status === "completed",
                marked:
                  event.status === "completed" || event.status === "marked",
                remark: event.remark ?? prevEntry?.remark ?? "—",
              } as WpStatus;

              const changed =
                !prevEntry ||
                prevEntry.status !== nextEntry.status ||
                prevEntry.reached !== nextEntry.reached ||
                prevEntry.marked !== nextEntry.marked ||
                prevEntry.remark !== nextEntry.remark;

              if (changed) {
                return { ...prev, [statusKey]: nextEntry };
              }
              return prev;
            });
          }
        }
      }
    });

    return () => {
      // Cleanup subscription
      unsubscribe();
    };
  }, [isVisible, onMissionEvent, refreshLiveMarkingPoints]);

  const offlineRemotePreview =
    JOYSTICK_OFFLINE_UI_PREVIEW_BYPASS && isOfflineMode();
  const showNotificationRef = useRef(showNotification);
  showNotificationRef.current = showNotification;

  const handleRemoteError = useCallback((title: string, message: string) => {
    showNotificationRef.current("error", title, message, 4500);
    Alert.alert(title, message);
  }, []);

  const handleRemoteMissionUpdate = useCallback(
    (mission: MissionRuntimeState) => {
      setBackendMission(mission, { fresh: true });
    },
    [setBackendMission],
  );

  const getLiveRoverCoord = useCallback(() => {
    const rp = liveStore.getSnapshot().roverPosition;
    if (!rp || typeof rp.lat !== "number" || typeof rp.lng !== "number") {
      return null;
    }
    return { latitude: rp.lat, longitude: rp.lng };
  }, [liveStore]);

  const remoteDrive = useRemoteDrive({
    socket,
    socketConnected:
      isVisible &&
      connectionState === "connected" &&
      Boolean(socket) &&
      socketTransport !== null,
    remoteState: backendMission?.remote_state,
    remoteAvailable: backendMission?.remote_available === true,
    missionState: effectiveLifecycle.state ?? backendMission?.state ?? "EMPTY",
    askingFailDecision,
    stopLatched: backendMission?.emergency_stop === true,
    offlinePreview: offlineRemotePreview,
    getRoverPosition: getLiveRoverCoord,
    onMissionUpdate: handleRemoteMissionUpdate,
    onError: handleRemoteError,
  });

  useEffect(() => {
    remoteFollowHandlersRef.current = {
      onDragStart: remoteDrive.startIconFollow,
      onDragMove: remoteDrive.updateIconFollow,
      onDragEnd: remoteDrive.endIconFollow,
    };
    setRemoteFollowState({
      enabled: isVisible && remoteDrive.isRemoteOn,
      isFollowing: remoteDrive.isFollowingIcon,
      drawnMeters: remoteDrive.followDrawnMeters,
      minDrawMeters: remoteDrive.followMinDrawMeters,
      thresholdMet: remoteDrive.isFollowThresholdMet,
    });
  }, [
    isVisible,
    remoteDrive.endIconFollow,
    remoteDrive.followDrawnMeters,
    remoteDrive.followMinDrawMeters,
    remoteDrive.isFollowThresholdMet,
    remoteDrive.isFollowingIcon,
    remoteDrive.isRemoteOn,
    remoteDrive.startIconFollow,
    remoteDrive.updateIconFollow,
    remoteFollowHandlersRef,
    setRemoteFollowState,
  ]);

  useEffect(() => {
    return () => {
      remoteFollowHandlersRef.current = null;
      setRemoteFollowState({ enabled: false, isFollowing: false });
    };
  }, [remoteFollowHandlersRef, setRemoteFollowState]);

  // Mission mode is now managed by RoverContext and synced with Mission Ops Panel
  // Initial mode is set to 'DGPS Mark' by default in context

  // Mission waypoints come from context (uploaded via PathPlan tab)
  // No need to fetch from backend as PathPlan handles upload and syncs to context

  return (
    <SafeAreaView
      style={[styles.container, !embedMap && styles.containerOverMap]}
      edges={["left", "right", "bottom"]}
      pointerEvents={embedMap ? "auto" : "box-none"}
    >
      <StatusBar backgroundColor={colors.headerBlue} barStyle="light-content" />

      <View style={styles.absoluteMapContainer}>
        {embedMap && (
        <LiveMissionMap
          waypoints={
            moveModeState.livePreviewPoints ??
            editDraftWaypoints ??
            displayData.waypoints
          }
          extensionPreviewPath={extensionMapPreview}
          extensionPoints={extensionMapPoints}
          activeWaypointIndex={effectiveCurrentIndex}
          statusMap={displayData.statusMap}
          edgeToEdge
          isVisible={isVisible}
          onMapPress={handleMapPress}
          remoteFollowEnabled={remoteDrive.isRemoteOn}
          isFollowingRemote={remoteDrive.isFollowingIcon}
          onRemoteFollowDragStart={remoteDrive.startIconFollow}
          onRemoteFollowDragMove={remoteDrive.updateIconFollow}
          onRemoteFollowDragEnd={remoteDrive.endIconFollow}
        />
        )}
      </View>

      <MissionExtensionDistanceDialog
        visible={showExtensionDialog}
        initialChoice={extensionDialogChoice}
        bounds={missionExtension.bounds}
        settings={missionExtension.settings}
        rowEnds={missionExtension.rowEnds}
        editable={missionExtension.editable}
        lockedReason={missionExtension.lockedReason}
        lockMessage={missionExtension.message}
        blockedReason={effectiveMissionActive
          ? "A mission is running. Change the row extension after it stops."
          : preview.missionId && missionExtension.availability !== "available"
            ? missionExtension.message ?? "Wait for the rover's row extension settings."
            : null}
        previewState={missionExtension.previewState}
        previewError={missionExtension.previewError}
        previewPending={missionExtension.previewPending}
        onPreview={missionExtension.preview}
        onClearPreview={missionExtension.clearPreview}
        applying={missionExtension.applying || isApplyingHomeExtension}
        onCancel={() => setShowExtensionDialog(false)}
        onApply={(choice) => {
          void handleApplyHomeExtension(choice);
        }}
      />

      <MissionActivityExperience
          waypoints={displayData.waypoints}
          statusMap={displayData.statusMap as PointStatusMap}
          currentIndex={effectiveCurrentIndex}
          missionStartTime={displayData.startTime}
          missionEndTime={displayData.endTime}
          isMissionActive={effectiveMissionActive}
          hasMissionLoaded={effectiveHasMissionLoaded}
          onClearMission={handleClearMission}
          canClearMission={canClearMission}
          isClearingMission={isClearingMission}
          onOpenPlan={onOpenPlan ?? (() => undefined)}
          onOpenExtension={() => setShowExtensionDialog(true)}
          runEnd={canonicalMissionReport?.run_end || backendMission?.run_end}
          statement={canonicalMissionReport?.statement}
          onStart={() => {
            if (effectiveStartChoiceAvailable) {
              setStartChoiceError(null);
              setShowStartChoice(true);
              return Promise.resolve({ success: true });
            }
            return handleStart();
          }}
          onPause={() => handlePause()}
          onResume={() => handleResume()}
          onStop={() => handleStop()}
          canStart={canStartMission}
          isPreparing={isPreparingMission}
          isMissionPaused={isBackendMissionPaused}
          missionState={effectiveLifecycle.state}
          isStarting={isStartingMission || stopAwaitingTerminal}
          pauseAvailable={effectiveLifecycle.pauseAvailable}
          skipAvailable={effectiveLifecycle.skipAvailable}
          nextAvailable={backendNextAvailable}
          nextLabel={backendNextLabel}
          nextFinishesMission={backendNextFinishesMission}
          autoLaserOnSec={backendAutoLaserOnSec}
          cruiseMps={backendMission?.cruise_mps ?? null}
          missionTimeSec={canonicalMissionReport?.mission_time_s ?? backendMissionTimeSec}
          askingFailDecision={askingFailDecision}
          failRedoOnResume={failRedoOnResume}
          canChangeMode={(effectiveLifecycle.state ?? backendMissionState) === "READY" && backendMission?.accepted_for_start === true}
          stopLatched={backendMission?.emergency_stop === true}
          onEmergencyStopRecorded={() => { void refreshBackendMission(); }}
          mode={mode === "MANUAL" ? "manual" : "auto"}
          markingTool={backendMission?.marking_tool === "LASER" ? "LASER" : "SPRAY"}
          laserHoldMode={backendMission?.laser_hold_mode ?? null}
          laserHoldPointId={backendMission?.laser_hold_point_id ?? null}
          laserOn={backendMission?.laser_on === true}
          onSetMode={(nextMode) =>
            handleSetExecutionMode(nextMode === "manual" ? "MANUAL" : "AUTO")
          }
          onSkip={() => handleSkip()}
          onNext={() => handleNext()}
          waitingForManual={effectiveWaitingForManual}
          onExport={handleExportMissionFile}
          onExportReport={handleRequestExportReport}
          onClearLogs={handleRequestClearLogs}
          clearLogsBlockedReason={clearLogsBlockedReason}
          startBlockerMessage={
            (typeof backendMission?.start_blocker_message === "string" &&
             backendMission.start_blocker_message.trim().length > 0
              ? backendMission.start_blocker_message.trim()
              : null) ||
            (!canStartMission && !hasUploadedMission
              ? "Upload a mission first."
              : !backendMission?.ready && backendMission?.loaded
              ? "The rover is preparing. Wait for READY."
              : null)
          }
          pauseReason={backendPauseReason}
          rtkReason={backendRtkReason}
          resumeAvailable={backendResumeAvailable}
          onCommitEdit={handleCommitMissionEdit}
          editBlockedReason={
            connectionState !== "connected" ? "Connect to the rover to edit the mission." : null
          }
          onDraftChange={setEditDraftWaypoints}
          onRegisterMapPress={handleRegisterMapPress}
          onMoveModeChange={setMoveModeState}
          onRegisterMoveHandlers={handleRegisterMoveHandlers}
          onNotify={(type, title, message) => showNotification(type, title, message, 4500)}
          remoteVisible={remoteDrive.isRemoteVisible}
          remoteState={remoteDrive.effectiveRemoteState}
          remoteOn={remoteDrive.isRemoteOn}
          remoteCanEnable={remoteDrive.canEnableRemote}
          remoteBlockedReason={remoteDrive.blockedReason}
          remotePending={remoteDrive.isRequestPending}
          remoteMaxSpeedMps={backendMission?.remote_max_speed_mps ?? null}
          remoteOfflinePreview={offlineRemotePreview}
          remoteCommand={remoteDrive.activeCommand}
          onToggleRemote={() => {
            if (!remoteDrive.isRemoteOn) {
              recordFrontendRcClick();
            }
            void remoteDrive.toggleRemote(!remoteDrive.isRemoteOn);
          }}
          onDisableRemote={() => {
            void remoteDrive.disableRemote();
          }}
          onRemoteStickCommand={remoteDrive.updateStickCommand}
          onRemoteStickRelease={remoteDrive.releaseStick}
          onCapturePoint={async () => {
            if (isOfflineMode()) {
              return {
                success: false,
                message: "Capture is unavailable in offline preview.",
              };
            }
            const res = await captureWaypoint();
            if (res.mission) {
              setBackendMission(res.mission, { fresh: true });
            }
            if (res.success && res.point) {
              const p = res.point;
              const nextWaypoints: Waypoint[] = [
                ...displayData.waypoints,
                {
                  sn: displayData.waypoints.length + 1,
                  block: "",
                  row: "",
                  pile: "",
                  lat: p.lat,
                  lon: p.lon,
                  alt: typeof p.altitude_msl_m === "number" ? p.altitude_msl_m : 0,
                  status: "Pending",
                  time: "",
                  remark: "",
                },
              ];
              setMissionWaypoints(nextWaypoints);
              setIsMissionActive(false);
              await Promise.all([refreshBackendMission(), refreshNow()]);
              return {
                success: true,
                message: res.message ?? `${p.point_id} added.`,
                laserOn: res.laser?.on === true,
                laserMessage: res.laser?.message,
                waypoints: nextWaypoints,
              };
            }
            return {
              success: false,
              message: res.message || res.error || "Could not capture waypoint.",
            };
          }}
      />

      <Toast
        visible={notification.visible}
        type={notification.type}
        title={notification.title}
        message={notification.message}
        onDismiss={dismissNotification}
      />

      {/* Undo prompt for recent bulk-skip */}
      {undoPrompt.visible && (
        <View style={styles.undoBanner}>
          <Text style={styles.undoText}>Bulk skip performed — </Text>
          <TouchableOpacity
            style={styles.undoButton}
            onPress={async () => {
              const id = undoPrompt.id;
              if (!id) return;
              // Find record
              const rec = skipHistory.find((r) => r.id === id);
              if (!rec) return;

              // Restore previous statuses
              setStatusMap((prev) => {
                const copy = { ...prev };
                Object.keys(rec.previousStatuses).forEach((k) => {
                  const sn = parseInt(k, 10);
                  const prevEntry = rec.previousStatuses[sn];
                  if (!prevEntry) {
                    delete copy[sn];
                  } else {
                    copy[sn] = prevEntry;
                  }
                });
                return copy;
              });

              // Mark audit record undone in persistent storage
              await PersistentStorage.markSkipAuditUndone(id).catch((err) =>
                console.warn(
                  "[MissionReportScreen] Failed to mark audit undone",
                  err,
                ),
              );

              // Remove prompt and record
              setSkipHistory((prev) => prev.filter((r) => r.id !== id));
              setUndoPrompt({ visible: false, id: null });
              if (undoTimerRef.current) {
                clearTimeout(undoTimerRef.current);
                undoTimerRef.current = null;
              }

              showNotification("info", "Undo", "Bulk skip undone locally");
            }}
          >
            <Text style={styles.undoButtonText}>Undo</Text>
          </TouchableOpacity>
        </View>
      )}

      <RTKInjectionScreen
        visible={showRTKInjection}
        onClose={closeRTKInjection}
        services={services}
        isConnected={connectionState === "connected"}
      />

      {/* Auto-Assign Dialog */}
      <AutoAssignDialog
        visible={showAutoAssignDialog}
        missingFields={missingFields}
        onAutoAssign={handleAutoAssignSequence}
        onProceedWithout={handleProceedWithoutAssign}
        onCancel={() => setShowAutoAssignDialog(false)}
      />

      {/* Waypoint Preview Dialog */}
      <WaypointPreviewDialog
        visible={showWaypointPreviewDialog}
        waypoints={waypoints}
        onConfirm={handleConfirmUpload}
        onCancel={() => setShowWaypointPreviewDialog(false)}
        isUploading={isUploadingMission}
      />

      {/* Mission Completion Dialog */}
      <MissionCompletionDialog
        visible={showCompletionDialog}
        onDismiss={() => {
          console.log(
            "[MissionReportScreen] Closing mission completion dialog",
          );

          setShowCompletionDialog(false);
        }}
        onExport={handleExport}
        missionStats={getMissionStats()}
        waypoints={displayData.waypoints}
        statusMap={displayData.statusMap}
        missionMode={displayData.missionMode}
        fetchExportData={fetchCanonicalExportData}
        fetchExportTiming={fetchCanonicalExportTiming}
      />

      {/* Mission report exporter (Excel / PDF), opened from the Export sheet */}
      <MissionReportExport
        hideTrigger
        openSignal={reportExportSignal}
        waypoints={displayData.waypoints}
        statusMap={displayData.statusMap}
        missionMode={displayData.missionMode}
        onExport={handleExport}
        onExportComplete={handleExportComplete}
        fetchExportData={fetchCanonicalExportData}
        fetchExportTiming={fetchCanonicalExportTiming}
      />

      {/* Custom Filename Prompt for Mission CSV Export */}
      <FilenamePromptModal
        visible={showCsvFilenameModal}
        title="Export Mission File"
        formatLabel="Format: Mission CSV (.csv)"
        initialFilename={csvFilenameInitial}
        confirmLabel="Export CSV"
        onConfirm={(chosen) => {
          void executeExportMissionCsv(chosen);
        }}
        onCancel={() => setShowCsvFilenameModal(false)}
      />

      {/* Clear Logs After Export Dialog */}
      <LogClearDialog
        visible={showClearLogsDialog}
        onConfirm={handleClearLogsAfterExport}
        onCancel={handleKeepLogsAfterExport}
        message={
          clearLogsAfterExport
            ? undefined
            : "Clear the saved point status and timing for this mission? The mission plan stays loaded."
        }
      />

      {/* 31–35 mm Question Decision Banner */}
      <MarkingQuestionBanner
        visible={backendMission?.asking_operator === true}
        pointId={backendMission?.ask_point_id}
        radialMm={backendMission?.ask_radial_mm}
        onAnswer={handleAnswerMarking}
        isSubmitting={isAnsweringMarking}
      />

      {/* Failed Point Recovery Dialog (RETRY / PAUSE RC / SKIP) */}
      <FailedPointDialog
        visible={askingFailDecision && activeFailDecision !== null}
        failDecision={activeFailDecision}
        fallbackPointId={
          typeof backendMission?.active_point_id === "string"
            ? backendMission.active_point_id
            : null
        }
        onDecide={handleFailDecision}
        isSubmitting={isSendingFailDecision}
      />

      {/* Start Point Selection Modal (Nearest / P1 / Pile # / Pick on map) */}
      <MissionStartChoiceModal
        visible={showStartChoice && effectiveStartChoiceAvailable}
        suggestion={effectiveStartSuggestion}
        busy={isStartingMission}
        errorMessage={startChoiceError}
        onStart={async (options) => {
          setStartChoiceError(null);
          const result = await handleStart(options);
          if (result?.success) {
            setShowStartChoice(false);
          } else if (result?.message) {
            setStartChoiceError(result.message);
          }
        }}
        onPickOnMap={() => {
          setShowStartChoice(false);
          setStartChoiceError(null);
          showNotification(
            "info",
            "Pick Start Pile",
            "Tap a pile on the map or enter its name/number in START.",
            5000,
          );
        }}
        onCancel={() => {
          setShowStartChoice(false);
          setStartChoiceError(null);
        }}
      />

      {/* NOT_RUN summary badge shown when earlier points were not run */}
      {(effectiveNotRun?.count ?? 0) > 0 && !effectiveAskingNotRun ? (
        <View
          style={{
            position: "absolute",
            top: 12,
            right: 12,
            backgroundColor: "rgba(109, 40, 217, 0.92)",
            borderColor: "#A78BFA",
            borderWidth: 1,
            borderRadius: 999,
            paddingHorizontal: 12,
            paddingVertical: 5,
          }}
        >
          <Text style={{ color: "#F5F3FF", fontSize: 11, fontWeight: "700" }}>
            NOT_RUN: {effectiveNotRun?.count}
          </Text>
        </View>
      ) : null}

      {/* End-of-Run Not-Run Points Question */}
      <NotRunQuestionModal
        visible={effectiveAskingNotRun}
        notRun={effectiveNotRun}
        busy={isSendingNotRun}
        errorMessage={notRunError}
        onAnswer={handleNotRunDecision}
        onStop={async () => {
          await handleStop();
        }}
      />
    </SafeAreaView>
  );
}

const bottomTableInsets = getMissionProgressBottomTableInsets();

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.primary,
    position: "relative",
  },
  containerOverMap: {
    backgroundColor: "transparent",
  },
  absoluteMapContainer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  floatingRobotStatusPanel: {
    position: "absolute",
    top: MISSION_PROGRESS_LAYOUT.HEADER_CLEARANCE,
    left: MISSION_PROGRESS_LAYOUT.EDGE,
    width: MISSION_PROGRESS_LAYOUT.LEFT_PANEL_WIDTH,
    zIndex: 1000,
  },
  floatingMissionProgressPanel: {
    position: "absolute",
    left: MISSION_PROGRESS_LAYOUT.EDGE,
    width: MISSION_PROGRESS_LAYOUT.LEFT_PANEL_WIDTH,
    zIndex: 1000,
  },

  floatingQuickNtripPanel: {
    position: "absolute",
    left: MISSION_PROGRESS_LAYOUT.EDGE,
    width: MISSION_PROGRESS_LAYOUT.LEFT_PANEL_WIDTH,
    bottom: MISSION_PROGRESS_LAYOUT.BOTTOM_INSET,
    zIndex: 1001,
  },

  floatingAccuracyMonitorPanel: {
    position: "absolute",
    left: MISSION_PROGRESS_LAYOUT.EDGE,
    width: MISSION_PROGRESS_LAYOUT.LEFT_PANEL_WIDTH,

    /**
     * Initial position only.
     * The operator can long-press and drag
     * it anywhere after rendering.
     */
    bottom: MISSION_PROGRESS_LAYOUT.BOTTOM_INSET + 390,

    zIndex: 1000,
  },

  floatingDistanceToTargetPanel: {
    position: "absolute",
    left: MISSION_PROGRESS_LAYOUT.EDGE,
    width: MISSION_PROGRESS_LAYOUT.LEFT_PANEL_WIDTH,
    bottom: MISSION_PROGRESS_LAYOUT.BOTTOM_INSET + 260,
    zIndex: 1000,
  },
  floatingMissionControlsPanel: {
    position: "absolute",
    top: MISSION_PROGRESS_LAYOUT.HEADER_CLEARANCE,
    right: MISSION_PROGRESS_LAYOUT.EDGE,
    width: MISSION_PROGRESS_LAYOUT.RIGHT_PANEL_WIDTH,
    zIndex: 1000,
  },
  floatingBottomTable: {
    position: "absolute",
    bottom: MISSION_PROGRESS_LAYOUT.BOTTOM_INSET,
    left: bottomTableInsets.left,
    right: bottomTableInsets.right,
    zIndex: 1000,
    elevation: 6,
    backgroundColor: PATH_PLAN_GLASS.panelBg,
    borderRadius: PATH_PLAN_GLASS.borderRadius,
    borderWidth: 1,
    borderColor: PATH_PLAN_GLASS.border,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  floatingBottomTableBody: {
    height: MISSION_PROGRESS_LAYOUT.BOTTOM_TABLE_BODY_HEIGHT,
    overflow: "hidden",
  },
  previousMissionBanner: {
    backgroundColor: "#FFF3CD",
    borderBottomWidth: 1,
    borderBottomColor: "#FDBF47",
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  previousMissionText: {
    color: "#856404",
    fontSize: 14,
    fontWeight: "500",
    textAlign: "center",
  },
  undoBanner: {
    position: "absolute",
    left: 20,
    right: 20,
    bottom: 110,
    backgroundColor: "#072334",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
  },
  undoText: {
    color: "#E6F7FF",
    fontSize: 13,
  },
  undoButton: {
    marginLeft: 10,
    backgroundColor: "#0ea5a5",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  undoButtonText: {
    color: "#001219",
    fontWeight: "700",
  },
});

// -----------------------------------------------------------------------------
// Field command presentation
// Kept in this screen intentionally: it is a visual layer over the existing
// mission state and handlers, rather than a second mission implementation.

type DeckAction = () => Promise<unknown> | void;

interface MissionActivityExperienceProps {
  waypoints: Waypoint[];
  /** Per-point report status incl. recorded accuracy (position_error_cm). */
  statusMap: PointStatusMap;
  /** Backend-confirmed active point index, when the rover reports one. */
  currentIndex?: number | null;
  missionStartTime?: Date | null;
  missionEndTime?: Date | null;
  isMissionActive: boolean;
  hasMissionLoaded: boolean;
  onClearMission?: () => void;
  canClearMission?: boolean;
  isClearingMission?: boolean;
  onOpenPlan: (intent?: PlanOpenIntent) => void;
  onLoadMission?: () => void;
  loadBusy?: boolean;
  onOpenExtension: () => void;
  runEnd?: "COMPLETED" | "OPERATOR_STOP" | string | null;
  statement?: string | null;
  onStart: DeckAction;
  onPause: DeckAction;
  onResume: DeckAction;
  onStop: DeckAction;
  canStart: boolean;
  isPreparing: boolean;
  isMissionPaused: boolean;
  missionState?: string | null;
  isStarting?: boolean;
  pauseAvailable?: boolean;
  skipAvailable?: boolean;
  nextAvailable?: boolean;
  nextLabel?: string | null;
  nextFinishesMission?: boolean;
  autoLaserOnSec?: number | null;
  cruiseMps?: number | null;
  missionTimeSec?: number | null;
  askingFailDecision?: boolean;
  failRedoOnResume?: boolean;
  canChangeMode?: boolean;
  stopLatched?: boolean;
  onEmergencyStopRecorded?: () => void;
  mode?: "auto" | "manual";
  markingTool?: "SPRAY" | "LASER";
  laserHoldMode?: "STEADY" | "BLINK" | null;
  laserHoldPointId?: string | null;
  laserOn?: boolean;
  onSetMode?: (mode: "auto" | "manual") => Promise<unknown> | void;
  onSkip?: DeckAction;
  onNext?: DeckAction;
  waitingForManual?: boolean;
  /** Save the (modified) uploaded mission to the device as a CSV file. */
  onExport?: () => Promise<void> | void;
  /** Open the Excel / PDF mission report exporter. */
  onExportReport?: () => void;
  /** Ask to clear the mission logs (the screen shows the confirm dialog). */
  onClearLogs?: () => void;
  /** Why clearing logs is blocked right now, or null when it is allowed. */
  clearLogsBlockedReason?: string | null;
  /** Exact reason START is currently disabled, shown in notice and tool banner. */
  startBlockerMessage?: string | null;
  /** Rover-reported pause reason / RTK reason / resume flag, for the deck notice. */
  pauseReason?: string | null;
  rtkReason?: string | null;
  resumeAvailable?: boolean;
  /** Push an edited point list to the rover (re-upload). */
  onCommitEdit?: (
    points: Waypoint[],
  ) => Promise<{ success: boolean; message?: string }>;
  /** Why editing is currently not allowed (offline, ...), or null. */
  editBlockedReason?: string | null;
  /** Callback fired whenever the local edit draft changes or ends, so the map updates live. */
  onDraftChange?: (draft: Waypoint[] | null) => void;
  /** Register a callback for map clicks during Add Point / Move Point modes. */
  onRegisterMapPress?: (
    handler: ((coord: { latitude: number; longitude: number }) => void) | null,
  ) => void;
  /** Sync Move Point mode, selected index, and live drag preview to the map host. */
  onMoveModeChange?: (state: {
    active: boolean;
    selectedIndex: number | null;
    livePreviewPoints?: Waypoint[] | null;
  }) => void;
  /** Register callbacks for dragging/selecting waypoints on the map. */
  onRegisterMoveHandlers?: (handlers: MissionMoveHandlers | null) => void;
  onNotify?: (
    type: "success" | "error" | "info",
    title: string,
    message: string,
  ) => void;
  remoteVisible?: boolean;
  remoteState?: RemoteState;
  remoteOn?: boolean;
  remoteCanEnable?: boolean;
  remoteBlockedReason?: string | null;
  remotePending?: boolean;
  remoteMaxSpeedMps?: number | null;
  remoteOfflinePreview?: boolean;
  remoteCommand?: RemoteDriveVector;
  onToggleRemote?: () => void;
  onDisableRemote?: () => void;
  onRemoteStickCommand?: (forward: number, turn: number) => void;
  onRemoteStickRelease?: () => void;
  onCapturePoint?: () => Promise<{
    success: boolean;
    message?: string;
    laserOn?: boolean;
    laserMessage?: string;
    waypoints?: Waypoint[];
  }>;
}

// UI preview only. These points are never written to mission state, shown on
// the map, or sent to the backend. Real uploaded points replace them instantly.
const COMMAND_DEMO_WAYPOINTS: Waypoint[] = [
  { sn: 9001, block: "DEMO", row: "01", pile: "01", lat: 12.971599, lon: 77.594566, alt: 0, status: "Pending", time: "", remark: "UI preview" },
  { sn: 9002, block: "DEMO", row: "01", pile: "02", lat: 12.971734, lon: 77.594642, distance: 17.1, alt: 0, status: "Pending", time: "", remark: "UI preview" },
  { sn: 9003, block: "DEMO", row: "01", pile: "03", lat: 12.971861, lon: 77.594721, distance: 16.5, alt: 0, status: "Pending", time: "", remark: "UI preview" },
  { sn: 9004, block: "DEMO", row: "02", pile: "01", lat: 12.971982, lon: 77.594808, distance: 16.3, alt: 0, status: "Pending", time: "", remark: "UI preview" },
  { sn: 9005, block: "DEMO", row: "02", pile: "02", lat: 12.972104, lon: 77.594894, distance: 16.4, alt: 0, status: "Pending", time: "", remark: "UI preview" },
  { sn: 9006, block: "DEMO", row: "02", pile: "03", lat: 12.972229, lon: 77.594978, distance: 16.7, alt: 0, status: "Pending", time: "", remark: "UI preview" },
  { sn: 9007, block: "DEMO", row: "03", pile: "01", lat: 12.972351, lon: 77.595063, distance: 16.4, alt: 0, status: "Pending", time: "", remark: "UI preview" },
  { sn: 9008, block: "DEMO", row: "03", pile: "02", lat: 12.972474, lon: 77.595149, distance: 16.5, alt: 0, status: "Pending", time: "", remark: "UI preview" },
];

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Top-bar / progress-deck telemetry. Display-only cached readings are labelled
 * stale until they expire; connectionState remains the real socket state.
 */
function selectCommandTelemetry(snapshot: LiveTelemetrySnapshot) {
  const telemetry = snapshot.displayTelemetry ?? snapshot.telemetry;
  const connected = snapshot.connectionState === "connected";
  const displayState = snapshot.displayState ?? (connected ? "live" : "offline");

  if (displayState === "offline") {
    return {
      connected,
      displayState,
      battery: null as number | null,
      voltage: null as number | null,
      current: null as number | null,
      speed: null as number | null,
      heading: null as number | null,
      fixType: null as number | null,
      satellites: null as number | null,
      hrms: null as number | null,
      vrms: null as number | null,
      distToNext: null as number | null,
      along: null as number | null,
      cross: null as number | null,
      radial: null as number | null,
      distToGoal: null as number | null,
      elevation: null as number | null,
      headingError: null as number | null,
      mode: "—",
      rppControlMode: null as string | null,
    };
  }

  const percentage = finiteOrNull(telemetry.battery?.percentage);
  const voltageRaw = finiteOrNull(telemetry.battery?.voltage);
  // 0 V / 0 % with no cell voltage means "no reading yet", not an empty pack.
  const voltage = voltageRaw !== null && voltageRaw > 0 ? voltageRaw : null;

  return {
    connected,
    displayState,
    battery:
      percentage !== null && (percentage > 0 || voltage !== null)
        ? percentage
        : null,
    voltage,
    current: voltage !== null ? finiteOrNull(telemetry.battery?.current) : null,
    speed: finiteOrNull(
      telemetry.global?.vel ?? telemetry.rpp_actual_speed_mps,
    ),
    heading: finiteOrNull(telemetry.attitude?.yaw_deg),
    // Connected but no packet yet is "no reading", not "No Fix".
    fixType: telemetry.lastMessageTs ? finiteOrNull(telemetry.rtk?.fix_type) : null,
    satellites: finiteOrNull(telemetry.global?.satellites_visible),
    hrms: finiteOrNull(telemetry.hrms),
    vrms: finiteOrNull(telemetry.vrms),
    distToNext: finiteOrNull(telemetry.distance_to_next_m),
    along: finiteOrNull(telemetry.rpp_along_remaining_mm),
    cross: finiteOrNull(telemetry.rpp_cross_track_error_mm),
    radial: finiteOrNull(telemetry.radial_error_mm),
    distToGoal: finiteOrNull(telemetry.rpp_distance_to_goal_m ?? telemetry.distance_to_next_m),
    elevation: finiteOrNull(telemetry.global?.alt_rel),
    headingError: finiteOrNull(telemetry.rpp_heading_error_deg),
    mode: modeDisplayLabel(telemetry.state?.mode ?? "UNKNOWN"),
    rppControlMode:
      typeof telemetry.rpp_control_mode === "string"
        ? telemetry.rpp_control_mode
        : null,
  };
}

function commandValue(value: number | null, suffix: string, digits = 1): string {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value.toFixed(digits)}${suffix}`
    : "—";
}

function commandHeadingDirection(value: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const labels = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const normalized = ((value % 360) + 360) % 360;
  return labels[Math.round(normalized / 45) % labels.length] ?? "—";
}

function commandRouteKm(waypoints: Waypoint[]): number {
  if (waypoints.length < 2) return 0;
  const radiusKm = 6371;
  return waypoints.slice(1).reduce((total, point, index) => {
    const previous = waypoints[index];
    if (Number.isFinite(point.distance)) return total + Number(point.distance) / 1000;
    const lat1 = previous.lat * (Math.PI / 180);
    const lat2 = point.lat * (Math.PI / 180);
    const dLat = lat2 - lat1;
    const dLon = (point.lon - previous.lon) * (Math.PI / 180);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return total + radiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }, 0);
}

function commandSegmentDistanceM(previous: Waypoint | undefined, point: Waypoint): number | null {
  if (!previous || !Number.isFinite(previous.lat) || !Number.isFinite(previous.lon) || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) {
    return null;
  }
  if (Number.isFinite(point.distance)) return Number(point.distance);
  const radiusM = 6371000;
  const lat1 = previous.lat * (Math.PI / 180);
  const lat2 = point.lat * (Math.PI / 180);
  const dLat = lat2 - lat1;
  const dLon = (point.lon - previous.lon) * (Math.PI / 180);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return radiusM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function commandCoordinate(value: number): string {
  return Number.isFinite(value) ? value.toFixed(6) : "—";
}

function commandDistanceLabel(distanceM: number | null): string {
  if (distanceM == null) return "Distance unavailable";
  return distanceM >= 1000 ? `${(distanceM / 1000).toFixed(2)} km from previous` : `${distanceM.toFixed(1)} m from previous`;
}

function CommandMeta({ icon, text }: { icon: React.ComponentProps<typeof MaterialCommunityIcons>["name"]; text: string }) {
  return <View style={fieldExperienceStyles.meta}><MaterialCommunityIcons name={icon} size={15} color="#5C78A8" /><Text style={fieldExperienceStyles.metaText}>{text}</Text></View>;
}

function commandAccuracyTier(accMm: number | null): { label: string; color: string; solidBg: string; bg: string; border: string } | null {
  if (accMm == null) return null;
  if (accMm <= 20) {
    return { label: "Excellent", color: "#16B980", solidBg: "#16B980", bg: "#ECFDF5", border: "#148263" };
  } else if (accMm <= 35) {
    return { label: "Good", color: "#1475EE", solidBg: "#1475EE", bg: "#F0F9FF", border: "#1162C9" };
  } else if (accMm <= 60) {
    return { label: "Poor", color: "#F08A24", solidBg: "#F08A24", bg: "#FFFBEB", border: "#C86412" };
  } else {
    return { label: "Failed", color: "#D94A42", solidBg: "#D94A42", bg: "#FEF2F2", border: "#C43C34" };
  }
}

function MissionActivityExperience({
  waypoints, statusMap, currentIndex, missionStartTime, missionEndTime,
  isMissionActive,
  hasMissionLoaded, onClearMission, canClearMission, isClearingMission, onOpenPlan, onOpenExtension,
  runEnd, statement,
  onStart, onPause, onResume, onStop,
  canStart, isPreparing, isMissionPaused, missionState, isStarting,
  pauseAvailable, skipAvailable, nextAvailable,
  nextLabel = null,
  nextFinishesMission = false,
  autoLaserOnSec = null,
  cruiseMps = null,
  missionTimeSec = null,
  askingFailDecision = false,
  failRedoOnResume = false,
  canChangeMode, stopLatched, onEmergencyStopRecorded,
  mode,
  markingTool = "SPRAY",
  laserHoldMode = null,
  laserHoldPointId = null,
  laserOn = false,
  onSetMode, onSkip, onNext, waitingForManual,
  onExport, onExportReport, onClearLogs, clearLogsBlockedReason,
  startBlockerMessage,
  pauseReason, rtkReason, resumeAvailable,
  onCommitEdit, editBlockedReason, onDraftChange, onRegisterMapPress, onMoveModeChange, onRegisterMoveHandlers, onNotify,
  remoteVisible = false,
  remoteState = "OFF",
  remoteOn = false,
  remoteCanEnable = false,
  remoteBlockedReason = null,
  remotePending = false,
  remoteMaxSpeedMps = null,
  remoteOfflinePreview = false,
  remoteCommand = { forward: 0, turn: 0 },
  onToggleRemote,
  onDisableRemote,
  onRemoteStickCommand,
  onRemoteStickRelease,
  onCapturePoint,
}: MissionActivityExperienceProps) {
  const telemetry = useLiveTelemetrySelector(selectCommandTelemetry, shallowEqual);
  const { width: viewportWidth } = useWindowDimensions();
  const timelineAvailableWidth = Math.max(viewportWidth - 232, 250);
  const stepWidth = Math.max(85, Math.floor((timelineAvailableWidth - 28) / 5));
  const snapInterval = (stepWidth + 7) * 5;
  const [showSettings, setShowSettings] = useState(false);
  const [isLightHeader, setIsLightHeader] = useState(true);
  const [isPointsExpanded, setIsPointsExpanded] = useState(false);
  const [isExportSheetOpen, setIsExportSheetOpen] = useState(false);
  const editHistory = useDraftHistory<Waypoint[]>();
  const isEditingPoints = editHistory.isEditing;
  const [isAddPointMode, setIsAddPointMode] = useState(false);
  const [isMovePointMode, setIsMovePointMode] = useState(false);
  const [selectedMoveIndex, setSelectedMoveIndex] = useState<number | null>(null);
  const [dragPreviewWaypoints, setDragPreviewWaypoints] = useState<Waypoint[] | null>(null);
  const [isDraggingPoint, setIsDraggingPoint] = useState(false);
  const isDraggingPointRef = useRef(false);
  const selectedMoveIndexRef = useRef<number | null>(null);
  selectedMoveIndexRef.current = selectedMoveIndex;
  const [isDeleteSelectMode, setIsDeleteSelectMode] = useState(false);
  const [selectedDeleteIndices, setSelectedDeleteIndices] = useState<number[]>([]);
  const [isLaserMenuOpen, setIsLaserMenuOpen] = useState(false);
  const [isCapturingPoint, setIsCapturingPoint] = useState(false);
  const [isManualLaserOn, setIsManualLaserOn] = useState(false);
  const [isLaserToggleBusy, setIsLaserToggleBusy] = useState(false);

  useEffect(() => {
    if (!isPointsExpanded) {
      setIsLaserMenuOpen(false);
      return;
    }
    let cancelled = false;
    getSprayConfig()
      .then((res) => {
        if (!cancelled && res?.config) {
          setIsManualLaserOn(res.config.laser_manual_on === true);
        }
      })
      .catch(() => {
        // Ignore transient status read failures when opening the editor
      });
    return () => {
      cancelled = true;
    };
  }, [isPointsExpanded]);

  const handleCapturePointPress = useCallback(async () => {
    if (isCapturingPoint) return;
    if (isMissionActive) {
      onNotify?.("info", "Capture Unavailable", "Stop the mission before capturing a waypoint.");
      return;
    }
    if (editHistory.draft !== null && !sameMissionRoute(editHistory.draft, waypoints)) {
      onNotify?.(
        "info",
        "Unsaved Point Edits",
        "Apply or discard your unsaved point edits before capturing a waypoint.",
      );
      return;
    }
    if (!onCapturePoint) return;

    setIsCapturingPoint(true);
    try {
      const result = await onCapturePoint();
      if (result.success) {
        if (Array.isArray(result.waypoints)) {
          const synced = result.waypoints.map((wp) => ({ ...wp }));
          draftRef.current = synced;
          editHistory.begin(synced);
        }
        if (typeof result.laserOn === "boolean") {
          setIsManualLaserOn(result.laserOn);
        }
        onNotify?.(
          "success",
          "Waypoint Captured",
          result.laserOn
            ? `${result.message ?? "Point added."} Laser is ON — tap Laser OFF when done.`
            : result.laserMessage
              ? `${result.message ?? "Point added."} (${result.laserMessage})`
              : (result.message ?? "Waypoint added to mission."),
        );
      } else {
        onNotify?.(
          "error",
          "Not Captured",
          result.message ?? "Could not capture waypoint.",
        );
      }
    } catch (error) {
      onNotify?.(
        "error",
        "Capture Failed",
        error instanceof Error ? error.message : "Could not capture waypoint.",
      );
    } finally {
      setIsCapturingPoint(false);
    }
  }, [editHistory, isCapturingPoint, isMissionActive, onCapturePoint, onNotify, waypoints]);

  const handleToggleManualLaser = useCallback(async () => {
    if (isLaserToggleBusy) return;
    setIsLaserToggleBusy(true);
    try {
      if (isManualLaserOn) {
        const res = await turnLaserOff();
        if (res.success) {
          setIsManualLaserOn(false);
          onNotify?.("info", "Laser OFF", "Ground laser switched off.");
        } else {
          onNotify?.("error", "Laser OFF Failed", res.message ?? "Could not turn laser off.");
        }
      } else {
        const res = await turnLaserOn();
        if (res.success) {
          setIsManualLaserOn(true);
          onNotify?.("success", "Laser ON", "Ground laser switched on.");
        } else {
          onNotify?.("error", "Laser ON Failed", res.message ?? "Could not turn laser on.");
        }
      }
    } catch (error) {
      onNotify?.("error", "Laser Refused", formatLaserErrorMessage(error));
    } finally {
      setIsLaserToggleBusy(false);
    }
  }, [isLaserToggleBusy, isManualLaserOn, onNotify]);

  useEffect(() => {
    onDraftChange?.(editHistory.draft);
  }, [editHistory.draft, onDraftChange]);

  useEffect(() => {
    if (!isEditingPoints) {
      setIsAddPointMode(false);
      setIsMovePointMode(false);
      setSelectedMoveIndex(null);
      setDragPreviewWaypoints(null);
      setIsDraggingPoint(false);
      isDraggingPointRef.current = false;
    }
  }, [isEditingPoints]);

  // Guard: engaging REMOTE on Home or Progress immediately clears waypoint
  // edit/move interactions so rover-icon drag never conflicts with point editing.
  useEffect(() => {
    if (remoteOn) {
      setIsAddPointMode(false);
      setIsMovePointMode(false);
      setIsDeleteSelectMode(false);
      setSelectedDeleteIndices([]);
      setSelectedMoveIndex(null);
      setDragPreviewWaypoints(null);
      setIsDraggingPoint(false);
      isDraggingPointRef.current = false;
    }
  }, [remoteOn]);

  useEffect(() => {
    onMoveModeChange?.({
      active: isEditingPoints && isMovePointMode,
      selectedIndex: selectedMoveIndex,
      livePreviewPoints: dragPreviewWaypoints,
    });
  }, [
    isEditingPoints,
    isMovePointMode,
    selectedMoveIndex,
    dragPreviewWaypoints,
    onMoveModeChange,
  ]);

  const draftRef = useRef(editHistory.draft);
  draftRef.current = editHistory.draft;

  const handleAddDraftPoint = useCallback(
    (candidate: { lat: number; lon: number }) => {
      const current = draftRef.current ?? editHistory.draft ?? waypoints;
      if (!current) return;
      const next = addMissionWaypoint(current, candidate);
      if (next === current) return;
      draftRef.current = next;
      editHistory.apply(next);
    },
    [editHistory, waypoints],
  );

  const handleMoveDraftPoint = useCallback(
    (index: number, candidate: { lat: number; lon: number }) => {
      const current = draftRef.current ?? editHistory.draft ?? waypoints;
      if (!current) return;
      const next = moveMissionWaypoint(current, index, candidate);
      if (next === current) return;
      draftRef.current = next;
      editHistory.apply(next);
    },
    [editHistory, waypoints],
  );

  const handleDragPreviewPoint = useCallback(
    (index: number, candidate: { lat: number; lon: number }) => {
      const current = draftRef.current ?? editHistory.draft ?? waypoints;
      if (!current) return;
      const next = moveMissionWaypoint(current, index, candidate);
      if (next === current) return;
      setDragPreviewWaypoints(next);
    },
    [editHistory.draft, waypoints],
  );

  useEffect(() => {
    if (isEditingPoints && isAddPointMode) {
      onRegisterMapPress?.((coord) => {
        handleAddDraftPoint({ lat: coord.latitude, lon: coord.longitude });
      });
    } else if (isEditingPoints && isMovePointMode) {
      onRegisterMapPress?.((coord) => {
        if (isDraggingPointRef.current) return;
        const targetIndex = selectedMoveIndexRef.current;
        if (targetIndex === null) {
          onNotify?.(
            "info",
            "Select a Point",
            "Drag any point directly, or tap a point first then tap its new location.",
          );
          return;
        }
        handleMoveDraftPoint(targetIndex, {
          lat: coord.latitude,
          lon: coord.longitude,
        });
      });
    } else {
      onRegisterMapPress?.(null);
    }
    return () => {
      onRegisterMapPress?.(null);
    };
  }, [
    isEditingPoints,
    isAddPointMode,
    isMovePointMode,
    onRegisterMapPress,
    handleAddDraftPoint,
    handleMoveDraftPoint,
    onNotify,
  ]);

  useEffect(() => {
    if (isEditingPoints && isMovePointMode) {
      onRegisterMoveHandlers?.({
        onSelectPoint: (index) => {
          setSelectedMoveIndex(index);
        },
        onDragStateChange: (dragging) => {
          isDraggingPointRef.current = dragging;
          setIsDraggingPoint(dragging);
          if (!dragging) {
            setDragPreviewWaypoints(null);
          }
        },
        onDragPoint: (index, coord) => {
          handleDragPreviewPoint(index, {
            lat: coord.latitude,
            lon: coord.longitude,
          });
        },
        onDragPointEnd: (index, coord) => {
          setDragPreviewWaypoints(null);
          setSelectedMoveIndex(index);
          handleMoveDraftPoint(index, {
            lat: coord.latitude,
            lon: coord.longitude,
          });
        },
      });
    } else {
      onRegisterMoveHandlers?.(null);
    }
    return () => {
      onRegisterMoveHandlers?.(null);
    };
  }, [
    isEditingPoints,
    isMovePointMode,
    onRegisterMoveHandlers,
    handleDragPreviewPoint,
    handleMoveDraftPoint,
  ]);
  const [isApplyingEdit, setIsApplyingEdit] = useState(false);
  const applyingEditRef = useRef(false);
  const [pendingAction, setPendingAction] = useState<DeckPendingAction>(null);
  const [isStopping, setIsStopping] = useState(false);
  const controlLockRef = useRef(false);
  const stopLockRef = useRef(false);
  const skipConfirmOpenRef = useRef(false);
  const deckMountedRef = useRef(true);
  const [activityCardHeight, setActivityCardHeight] = useState(0);
  const [isTelemetryExpanded, setIsTelemetryExpanded] = useState(false);
  const expandTelemetryAnim = useRef(new Animated.Value(0)).current;
  const [selectedPointIndex, setSelectedPointIndex] = useState<number | null>(null);
  const [middleDeckWidth, setMiddleDeckWidth] = useState<number>(0);
  const pointCardWidth =
    middleDeckWidth > 0
      ? Math.floor((middleDeckWidth - 24 - 48) / 4)
      : Math.max(140, Math.floor((viewportWidth - 32 - 340 - 24 - 48) / 4));

  const [activeHudModal, setActiveHudModal] = useState<"rtk" | "battery" | "dynamics" | "odometer" | "brand" | null>(null);
  const [isLeftCompactOpen, setIsLeftCompactOpen] = useState(false);
  const [isRightCompactOpen, setIsRightCompactOpen] = useState(false);
  const [speedUnitKmh, setSpeedUnitKmh] = useState(false);
  const hudModalAnim = useRef(new Animated.Value(0)).current;

  const openHudModal = useCallback((type: "rtk" | "battery" | "dynamics" | "odometer" | "brand") => {
    setActiveHudModal(type);
    hudModalAnim.setValue(0);
    Animated.spring(hudModalAnim, {
      toValue: 1,
      friction: 8,
      tension: 65,
      useNativeDriver: true,
    }).start();
  }, [hudModalAnim]);

  const closeHudModal = useCallback(() => {
    Animated.timing(hudModalAnim, {
      toValue: 0,
      duration: 200,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(() => setActiveHudModal(null));
  }, [hudModalAnim]);

  const toggleTelemetry = useCallback((expand?: boolean) => {
    setIsTelemetryExpanded((prev) => {
      const next = typeof expand === "boolean" ? expand : !prev;
      Animated.spring(expandTelemetryAnim, {
        toValue: next ? 1 : 0,
        friction: 8,
        tension: 50,
        useNativeDriver: true,
      }).start();
      return next;
    });
  }, [expandTelemetryAnim]);

  const { isActivityScreenOpen: isProgressVisible, setIsActivityScreenOpen: setIsProgressVisible } = useMissionProgressOverlay();
  const progressScreenAnim = useRef(new Animated.Value(0)).current;

  const openProgressScreen = useCallback(() => {
    setIsProgressVisible(true);
    Animated.timing(progressScreenAnim, {
      toValue: 1,
      duration: 350,
      easing: Easing.out(Easing.poly(4)),
      useNativeDriver: false,
    }).start();
  }, [progressScreenAnim]);

  const closeProgressScreen = useCallback(() => {
    onRemoteStickRelease?.();
    Animated.timing(progressScreenAnim, {
      toValue: 0,
      duration: 250,
      easing: Easing.in(Easing.poly(4)),
      useNativeDriver: false,
    }).start(() => setIsProgressVisible(false));
  }, [onRemoteStickRelease, progressScreenAnim]);
  const [activityCardWidth, setActivityCardWidth] = useState(0);
  const pointsPanelProgress = useRef(new Animated.Value(0)).current;
  const isDemoPoints = waypoints.length === 0;
  const editBlocked: string | null = isDemoPoints
    ? "Upload a mission first."
    : isMissionActive
      ? "Stop the mission before editing its points."
      : (editBlockedReason ?? null);
  const activityWaypoints = isDemoPoints ? COMMAND_DEMO_WAYPOINTS : waypoints;
  const listWaypoints = editHistory.draft ?? activityWaypoints;
  // Progress comes from the backend-reported per-point status map, never from
  // the (never-updated) waypoint.status field and never from sample points.
  const realStatusMap: PointStatusMap = isDemoPoints ? {} : statusMap;
  const progress = useMemo(
    () => computeMissionProgress(activityWaypoints, realStatusMap),
    [activityWaypoints, realStatusMap],
  );
  const currentPoint = useMemo(() => {
    const count = activityWaypoints.length;
    if (
      isMissionActive &&
      typeof currentIndex === "number" &&
      currentIndex >= 0 &&
      currentIndex < count
    ) {
      return currentIndex;
    }
    return progress.activeIndex ?? Math.max(0, count - 1);
  }, [activityWaypoints.length, currentIndex, isMissionActive, progress.activeIndex]);
  const routeKm = useMemo(() => commandRouteKm(activityWaypoints), [activityWaypoints]);
  const mapAreaWidth = Math.max(viewportWidth - 410, 0);
  const currentActivityWidth = activityCardWidth || 378;
  const expandedPanelWidth = currentActivityWidth + Math.max(280, Math.round(mapAreaWidth / 2));
  const expandedPointCardWidth = Math.max(240, Math.floor((expandedPanelWidth - 34) / 2));
  // Green only for a true RTK fixed solution. 3D Fix, DGPS or RTK float is not
  // centimetre-grade, so it must not look "good".
  const rtkIsFixed = telemetry.displayState === "live" && telemetry.fixType === 6;
  const headingRotation = typeof telemetry.heading === "number" && Number.isFinite(telemetry.heading)
    ? ((telemetry.heading % 360) + 360) % 360
    : 0;
  const roundedHeading = typeof telemetry.heading === "number" && Number.isFinite(telemetry.heading)
    ? Math.round(headingRotation)
    : null;
  const headingValue = roundedHeading != null
    ? `${roundedHeading}°`
    : "—";
  const headingDirection = commandHeadingDirection(telemetry.heading);

  const cardinalLock = roundedHeading != null
    ? (roundedHeading >= 358 || roundedHeading <= 2
        ? "north"
        : roundedHeading >= 88 && roundedHeading <= 92
        ? "east"
        : roundedHeading >= 178 && roundedHeading <= 182
        ? "south"
        : roundedHeading >= 268 && roundedHeading <= 272
        ? "west"
        : null)
    : null;

  const cardinalTheme = useMemo(() => {
    if (cardinalLock === "north") {
      return {
        badgeBg: "#10B981",
        badgeTextColor: "#FFFFFF",
        badgeText: "N",
        needleColor: "#10B981",
        cardBorderColor: "#10B981",
        dialBorderColor: "#10B981",
        dialTickActive: "north" as const,
      };
    }
    if (cardinalLock === "east") {
      return {
        badgeBg: "#0EA5E9",
        badgeTextColor: "#FFFFFF",
        badgeText: "E",
        needleColor: "#0EA5E9",
        cardBorderColor: "#0EA5E9",
        dialBorderColor: "#0EA5E9",
        dialTickActive: "east" as const,
      };
    }
    if (cardinalLock === "south") {
      return {
        badgeBg: "#F59E0B",
        badgeTextColor: "#000000",
        badgeText: "S",
        needleColor: "#F59E0B",
        cardBorderColor: "#F59E0B",
        dialBorderColor: "#F59E0B",
        dialTickActive: "south" as const,
      };
    }
    if (cardinalLock === "west") {
      return {
        badgeBg: "#8B5CF6",
        badgeTextColor: "#FFFFFF",
        badgeText: "W",
        needleColor: "#8B5CF6",
        cardBorderColor: "#8B5CF6",
        dialBorderColor: "#8B5CF6",
        dialTickActive: "west" as const,
      };
    }
    return {
      badgeBg: isLightHeader ? "#1475EE" : "rgba(255, 255, 255, 0.12)",
      badgeTextColor: "#FFFFFF",
      badgeText: headingDirection || "N",
      needleColor: isLightHeader ? "#1475EE" : "#38BDF8",
      cardBorderColor: isLightHeader ? "#DCE6F2" : "rgba(255, 255, 255, 0.16)",
      dialBorderColor: isLightHeader ? "#CFE0FC" : "rgba(255, 255, 255, 0.16)",
      dialTickActive: null,
    };
  }, [cardinalLock, headingDirection, isLightHeader]);
  const progressPct = progress.pct;
  const doneCount = progress.done;
  const nextWp = activityWaypoints[currentPoint] || activityWaypoints[0];
  // Length of the leg that ends at the current target (not distance-to-go).
  const nextLegM = currentPoint > 0
    ? commandSegmentDistanceM(activityWaypoints[currentPoint - 1], nextWp)
    : (activityWaypoints.length > 1 ? commandSegmentDistanceM(nextWp, activityWaypoints[1]) : null);
  // Live distance to the current target, reported by the rover while it drives.
  const distToTargetM = isMissionActive ? telemetry.distToNext : null;
  const hrmsMm = hrmsToMm(telemetry.hrms);
  const vrmsMm = hrmsToMm(telemetry.vrms);
  const totalKm = routeKm;
  const coveredKm = useMemo(() => {
    if (isDemoPoints || activityWaypoints.length < 2) return 0;
    let meters = 0;
    for (let i = 1; i < currentPoint; i += 1) {
      meters += commandSegmentDistanceM(activityWaypoints[i - 1], activityWaypoints[i]) ?? 0;
    }
    return Math.min(routeKm, meters / 1000);
  }, [activityWaypoints, currentPoint, isDemoPoints, routeKm]);

  const predictedTimeSec = useMemo(() => {
    if (isDemoPoints || activityWaypoints.length === 0) return null;
    return estimateMissionPredictedSec({
      distanceMeters: totalKm * 1000,
      pointCount: activityWaypoints.length,
      cruiseMps,
      markingTool,
      mode: mode ?? "auto",
      autoLaserOnSec,
    });
  }, [activityWaypoints.length, autoLaserOnSec, cruiseMps, isDemoPoints, markingTool, mode, totalKm]);
  const predictedClock = formatMissionClock(predictedTimeSec);

  const runStartWallMsRef = useRef<number | null>(null);
  const prevRunActiveRef = useRef(false);
  const [fallbackRunSec, setFallbackRunSec] = useState<number | null>(null);
  const timerRunningNow = Boolean(isStarting || isMissionActive);

  useEffect(() => {
    if (!hasMissionLoaded) {
      runStartWallMsRef.current = null;
      prevRunActiveRef.current = false;
      setFallbackRunSec(null);
      return;
    }
    if (missionTimeSec !== null) {
      runStartWallMsRef.current = null;
      setFallbackRunSec(null);
      prevRunActiveRef.current = timerRunningNow;
      return;
    }
    if (timerRunningNow) {
      if (!prevRunActiveRef.current || runStartWallMsRef.current === null) {
        runStartWallMsRef.current = Date.now();
        setFallbackRunSec(0);
      }
      prevRunActiveRef.current = true;
      const interval = setInterval(() => {
        if (runStartWallMsRef.current !== null) {
          setFallbackRunSec(
            Math.max(0, Math.floor((Date.now() - runStartWallMsRef.current) / 1000)),
          );
        }
      }, 1000);
      return () => clearInterval(interval);
    }
    if (prevRunActiveRef.current && runStartWallMsRef.current !== null) {
      setFallbackRunSec(
        Math.max(0, Math.floor((Date.now() - runStartWallMsRef.current) / 1000)),
      );
      runStartWallMsRef.current = null;
      prevRunActiveRef.current = false;
    }
  }, [hasMissionLoaded, missionTimeSec, timerRunningNow]);

  const missionClock = formatMissionClock(missionTimeSec ?? fallbackRunSec);

  const missionAreaM2 = useMemo(() => {
    if (!activityWaypoints || activityWaypoints.length < 2) return null;
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const wp of activityWaypoints) {
      if (typeof wp.lat === "number" && typeof wp.lon === "number") {
        if (wp.lat < minLat) minLat = wp.lat;
        if (wp.lat > maxLat) maxLat = wp.lat;
        if (wp.lon < minLon) minLon = wp.lon;
        if (wp.lon > maxLon) maxLon = wp.lon;
      }
    }
    if (!Number.isFinite(minLat) || !Number.isFinite(maxLat)) return null;
    const dLatM = (maxLat - minLat) * 111320;
    const meanLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
    const dLonM = (maxLon - minLon) * 111320 * Math.cos(meanLatRad);
    const area = Math.round(Math.max(dLatM, 1) * Math.max(dLonM, 1));
    return { area, dLatM: Math.round(dLatM), dLonM: Math.round(dLonM) };
  }, [activityWaypoints]);

  const liveElevation = telemetry.elevation ?? ((realStatusMap[activityWaypoints[currentPoint]?.sn] as any)?.survey?.elevation_m ?? null);
  const hasElevation = typeof liveElevation === "number" && Number.isFinite(liveElevation);

  const { end: endEditing } = editHistory;
  const MAX_EDITABLE_WAYPOINTS = 2000;

  const openPointsPanel = useCallback(() => {
    if (!editHistory.isEditing && waypoints.length <= MAX_EDITABLE_WAYPOINTS) {
      editHistory.begin(waypoints.map((point) => ({ ...point })));
    }
    setIsDeleteSelectMode(false);
    setSelectedDeleteIndices([]);
    setIsPointsExpanded(true);
    pointsPanelProgress.setValue(0);
    requestAnimationFrame(() => {
      Animated.timing(pointsPanelProgress, {
        toValue: 1,
        duration: 360,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    });
  }, [pointsPanelProgress, editHistory, waypoints]);

  const closePointsPanel = useCallback(() => {
    setIsDeleteSelectMode(false);
    setSelectedDeleteIndices([]);
    Animated.timing(pointsPanelProgress, {
      toValue: 0,
      duration: 280,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) {
        setIsPointsExpanded(false);
      }
    });
  }, [pointsPanelProgress]);

  const handleStartAddPointMode = useCallback(() => {
    if (editBlocked) {
      onNotify?.("info", "Editing unavailable", editBlocked);
      return;
    }
    if (waypoints.length > MAX_EDITABLE_WAYPOINTS) {
      onNotify?.(
        "info",
        "Large mission",
        `In-app editing is disabled above ${MAX_EDITABLE_WAYPOINTS} points to prevent memory overload.`,
      );
      return;
    }
    if (!editHistory.isEditing) {
      editHistory.begin(waypoints.map((point) => ({ ...point })));
    }
    setIsMovePointMode(false);
    setSelectedMoveIndex(null);
    setDragPreviewWaypoints(null);
    setIsDeleteSelectMode(false);
    setSelectedDeleteIndices([]);
    setIsAddPointMode(true);
    closePointsPanel();
    onNotify?.("info", "Add Point Mode", "Tap anywhere on map to place waypoints, then press APPLY in top right corner.");
  }, [closePointsPanel, editBlocked, editHistory, waypoints, onNotify]);

  const handleStartMovePointMode = useCallback(() => {
    if (editBlocked) {
      onNotify?.("info", "Editing unavailable", editBlocked);
      return;
    }
    if (waypoints.length > MAX_EDITABLE_WAYPOINTS) {
      onNotify?.(
        "info",
        "Large mission",
        `In-app editing is disabled above ${MAX_EDITABLE_WAYPOINTS} points to prevent memory overload.`,
      );
      return;
    }
    if (!editHistory.isEditing) {
      editHistory.begin(waypoints.map((point) => ({ ...point })));
    }
    setIsAddPointMode(false);
    setIsDeleteSelectMode(false);
    setSelectedDeleteIndices([]);
    setDragPreviewWaypoints(null);
    setSelectedMoveIndex(null);
    setIsMovePointMode(true);
    closePointsPanel();
    onNotify?.(
      "info",
      "Move Point Mode",
      "Drag any point on the map, or tap a point then tap its new location. Press APPLY when done.",
    );
  }, [closePointsPanel, editBlocked, editHistory, waypoints, onNotify]);

  const handleToggleDeleteMode = useCallback(() => {
    setIsAddPointMode(false);
    setIsMovePointMode(false);
    setSelectedMoveIndex(null);
    setDragPreviewWaypoints(null);
    if (!isDeleteSelectMode) {
      setIsDeleteSelectMode(true);
      setSelectedDeleteIndices([]);
      onNotify?.("info", "Delete Mode Enabled", "Tap points below to select, then tap Delete again to remove them.");
    } else {
      if (selectedDeleteIndices.length > 0) {
        const current = editHistory.draft ?? waypoints;
        if (!current) return;
        if (current.length - selectedDeleteIndices.length < 2) {
          onNotify?.("info", "Cannot delete", "A mission needs at least 2 points.");
          return;
        }
        const selectedSet = new Set(selectedDeleteIndices);
        const next = current.filter((_, idx) => !selectedSet.has(idx));
        draftRef.current = next;
        editHistory.apply(next);
        onNotify?.("info", "Points Deleted", `Removed ${selectedDeleteIndices.length} point${selectedDeleteIndices.length > 1 ? "s" : ""}.`);
        setSelectedDeleteIndices([]);
        setIsDeleteSelectMode(false);
      } else {
        setIsDeleteSelectMode(false);
        setSelectedDeleteIndices([]);
      }
    }
  }, [isDeleteSelectMode, selectedDeleteIndices, editHistory, waypoints, onNotify]);

  const handleToggleSelectPointForDelete = useCallback((index: number) => {
    setSelectedDeleteIndices((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    );
  }, []);

  useEffect(() => () => pointsPanelProgress.stopAnimation(), [pointsPanelProgress]);
  useEffect(() => {
    deckMountedRef.current = true;
    return () => {
      deckMountedRef.current = false;
    };
  }, []);

  // ── Edit mode (Reverse / Undo / Redo / Delete, applied to the rover) ──────
  const isDraftDirty =
    editHistory.draft !== null && !sameMissionRoute(editHistory.draft, waypoints);

  const changesSummary = useMemo(() => {
    if (!isDraftDirty || !editHistory.draft) return null;
    const originalCount = waypoints.length;
    const draftCount = editHistory.draft.length;
    const countDiff = draftCount - originalCount;

    // Check if reversed
    const isReversed =
      draftCount === originalCount &&
      draftCount > 1 &&
      editHistory.draft.every((pt, i) => {
        const orig = waypoints[originalCount - 1 - i];
        return Math.abs(pt.lat - orig.lat) < 1e-6 && Math.abs(pt.lon - orig.lon) < 1e-6;
      });

    if (isReversed) {
      return "Route reversed";
    }

    if (countDiff > 0) {
      return `+${countDiff} point${countDiff === 1 ? "" : "s"} added`;
    }
    if (countDiff < 0) {
      return `${Math.abs(countDiff)} point${Math.abs(countDiff) === 1 ? "" : "s"} deleted`;
    }
    const movedCount = editHistory.draft.reduce((acc, pt, i) => {
      const orig = waypoints[i];
      if (!orig) return acc;
      return Math.abs(pt.lat - orig.lat) > 1e-9 || Math.abs(pt.lon - orig.lon) > 1e-9
        ? acc + 1
        : acc;
    }, 0);
    if (movedCount > 0) {
      return `${movedCount} point${movedCount === 1 ? "" : "s"} moved`;
    }
    return "Point sequence modified";
  }, [isDraftDirty, editHistory.draft, waypoints]);

  const handleToggleEdit = useCallback(() => {
    if (editHistory.isEditing) {
      if (!isDraftDirty) {
        setIsAddPointMode(false);
        setIsMovePointMode(false);
        setSelectedMoveIndex(null);
        setDragPreviewWaypoints(null);
        editHistory.end();
        return;
      }
      Alert.alert(
        "Unsaved changes",
        "Apply the changes to the rover, or discard them.",
      );
      return;
    }
    if (editBlocked) {
      onNotify?.("info", "Editing unavailable", editBlocked);
      return;
    }
    if (waypoints.length > MAX_EDITABLE_WAYPOINTS) {
      onNotify?.(
        "info",
        "Large mission",
        `In-app editing is disabled above ${MAX_EDITABLE_WAYPOINTS} points to prevent memory overload.`,
      );
      return;
    }
    setIsAddPointMode(false);
    setIsMovePointMode(false);
    setSelectedMoveIndex(null);
    setDragPreviewWaypoints(null);
    editHistory.begin(waypoints.map((point) => ({ ...point })));
  }, [editBlocked, editHistory, isDraftDirty, onNotify, waypoints]);

  const handleDiscardEdit = useCallback(() => {
    setIsAddPointMode(false);
    setIsMovePointMode(false);
    setSelectedMoveIndex(null);
    setDragPreviewWaypoints(null);
    if (!isDraftDirty) {
      editHistory.end();
      return;
    }
    Alert.alert("Discard changes?", "Your edits to the points will be lost.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: () => editHistory.end() },
    ]);
  }, [editHistory, isDraftDirty]);

  const handleReverseDraft = useCallback(() => {
    const current = editHistory.draft;
    if (!current || current.length < 2) return;
    editHistory.apply(reverseMissionWaypoints(current));
  }, [editHistory]);

  const handleDeleteDraftPoint = useCallback(
    (index: number) => {
      const current = editHistory.draft;
      if (!current) return;
      const next = removeMissionWaypoint(current, index);
      if (next === current) {
        onNotify?.("info", "Cannot delete", "A mission needs at least 2 points.");
        return;
      }
      editHistory.apply(next);
    },
    [editHistory, onNotify],
  );

  const handleApplyEdit = useCallback(() => {
    const draft = editHistory.draft;
    if (
      !draft ||
      !isDraftDirty ||
      applyingEditRef.current ||
      isDraggingPointRef.current ||
      !onCommitEdit
    ) {
      return;
    }

    applyingEditRef.current = true;
    setIsApplyingEdit(true);
    void (async () => {
      try {
        const result = await onCommitEdit(draft);
        if (!deckMountedRef.current) return;
        if (result.success) {
          setIsAddPointMode(false);
          setIsMovePointMode(false);
          setSelectedMoveIndex(null);
          setDragPreviewWaypoints(null);
          setIsDeleteSelectMode(false);
          setSelectedDeleteIndices([]);
          // Note: editHistory.end() is deliberately omitted so that draft,
          // past, and future stacks are preserved, enabling Undo and Redo to continue working.
          onNotify?.(
            "success",
            "Mission updated",
            result.message ?? "The rover has the edited mission. Load it again before starting.",
          );
        } else {
          onNotify?.(
            "error",
            "Update failed",
            result.message ?? "The rover did not accept the edited mission. Your changes are kept.",
          );
        }
      } catch (error) {
        onNotify?.(
          "error",
          "Update failed",
          error instanceof Error ? error.message : "Could not update the mission. Your changes are kept.",
        );
      } finally {
        applyingEditRef.current = false;
        if (deckMountedRef.current) setIsApplyingEdit(false);
      }
    })();
  }, [editHistory.draft, isDraftDirty, onCommitEdit, onNotify]);

  // The mission was cleared while editing: there is nothing left to edit.
  useEffect(() => {
    if (isDemoPoints && editHistory.isEditing) editHistory.end();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemoPoints]);

  // A running mission must never be edited under the operator.
  useEffect(() => {
    if (isMissionActive && editHistory.isEditing) {
      editHistory.end();
      onNotify?.("info", "Editing closed", "Editing is closed while the mission runs.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMissionActive]);

  /** Run a home mission action, but never silently throw away an unsaved draft. */
  const runWithoutDraft = useCallback(
    (action: () => void) => {
      if (isDraftDirty) {
        Alert.alert(
          "Unsaved changes",
          "Apply or discard your point edits first.",
        );
        return;
      }
      endEditing();
      action();
    },
    [endEditing, isDraftDirty],
  );

  /** Open the planner, but never silently throw away an unsaved draft. */
  const openPlanGuarded = useCallback(
    (intent?: PlanOpenIntent) => {
      if (isDraftDirty) {
        Alert.alert(
          "Unsaved changes",
          "Apply or discard your point edits first.",
        );
        return;
      }
      endEditing();
      onOpenPlan(intent);
    },
    [endEditing, isDraftDirty, onOpenPlan],
  );

  const handleExportPress = useCallback(() => {
    if (isDraftDirty) {
      Alert.alert(
        "Unsaved changes",
        "Apply or discard your point edits first, so the exported file matches the rover.",
      );
      return;
    }
    void onExport?.();
  }, [isDraftDirty, onExport]);

  // Export tile opens the export & logs sheet; each row closes it first so the
  // next dialog (file save, report modal, clear-logs prompt) is the only one up.
  const closeExportSheet = useCallback(() => setIsExportSheetOpen(false), []);
  const handleSheetExportFile = useCallback(() => {
    setIsExportSheetOpen(false);
    handleExportPress();
  }, [handleExportPress]);
  const handleSheetExportReport = useCallback(() => {
    setIsExportSheetOpen(false);
    onExportReport?.();
  }, [onExportReport]);
  const handleSheetClearLogs = useCallback(() => {
    setIsExportSheetOpen(false);
    onClearLogs?.();
  }, [onClearLogs]);

  // ── Mission control buttons: one request at a time, STOP always available ──
  const runControl = useCallback(
    async (key: Exclude<DeckPendingAction, null>, action?: DeckAction) => {
      if (!action) return;
      const isStop = key === "stop";
      if (isStop ? stopLockRef.current : controlLockRef.current) return;
      if (isStop) {
        stopLockRef.current = true;
        setIsStopping(true);
      } else {
        controlLockRef.current = true;
        setPendingAction(key);
      }
      try {
        await action();
      } catch (error) {
        console.warn(`[MissionActivity] ${key} request failed:`, error);
      } finally {
        if (isStop) {
          stopLockRef.current = false;
          if (deckMountedRef.current) setIsStopping(false);
        } else {
          controlLockRef.current = false;
          if (deckMountedRef.current) setPendingAction(null);
        }
      }
    },
    [],
  );

  const controls = getDeckControlState({
    state: missionState,
    isMissionActive,
    isMissionPaused,
    waitingForManual: Boolean(waitingForManual),
    canStart,
    isPreparing,
    isEditing: isDraftDirty || isAddPointMode || isDeleteSelectMode,
    isBusy: pendingAction !== null,
    isStopping,
    isStarting,
    pauseAvailable,
    skipAvailable,
    nextAvailable,
    resumeAvailable,
    canChangeMode,
    mode: mode ?? "auto",
  });

  const retryPhaseLabel = useMemo(
    () => (isMissionActive ? getRppRetryStatusLabel(telemetry.rppControlMode) : null),
    [isMissionActive, telemetry.rppControlMode],
  );

  const deckNotice = useMemo(() => {
    const isAuto = mode === "auto";
    const laserTimeLabel =
      typeof autoLaserOnSec === "number" && Number.isFinite(autoLaserOnSec)
        ? `${Number(autoLaserOnSec.toFixed(1))} s`
        : "8 s";
    const continueVerb = nextFinishesMission ? "STOP" : "NEXT";
    if (askingFailDecision) {
      return {
        title: "POINT FAILED — ACTION NEEDED",
        detail: "Choose RETRY, PAUSE RC or SKIP in the failed-point dialog.",
        blocking: true,
      };
    }
    if (isMissionPaused && failRedoOnResume) {
      return {
        title: "REPOSITION THEN RESUME",
        detail: "Move the rover with the remote, then press RESUME.",
        blocking: false,
      };
    }
    if (laserHoldMode === "STEADY") {
      return {
        title: "LASER ON — SAFE TO MARK",
        detail: isAuto && !waitingForManual
          ? `Mark at ${laserHoldPointId || "the dot"} (${laserTimeLabel} auto-off).`
          : `Mark at ${laserHoldPointId || "the dot"}. Press ${continueVerb} to turn laser off.`,
        blocking: false,
      };
    }
    if (laserHoldMode === "BLINK") {
      return {
        title: "DO NOT MARK",
        detail: isAuto && !waitingForManual
          ? `Outside 30 mm${laserHoldPointId ? ` at ${laserHoldPointId}` : ""}. Laser blinking (${laserTimeLabel}).`
          : `Outside 30 mm${laserHoldPointId ? ` at ${laserHoldPointId}` : ""}. Laser blinking — press ${continueVerb}.`,
        blocking: true,
      };
    }
    if (markingTool === "LASER" && waitingForManual) {
      return {
        title: "LASER OFF",
        detail: nextFinishesMission
          ? "Last point finished — press STOP to complete mission."
          : "Point finished — press NEXT to continue.",
        blocking: false,
      };
    }
    if (controls.primary === "start" && !controls.primaryEnabled) {
      const detail =
        typeof startBlockerMessage === "string"
          ? startBlockerMessage.trim()
          : "";
      if (detail) {
        return {
          title: "START BLOCKED",
          detail,
          blocking: true,
        };
      }
    }
    if (retryPhaseLabel) {
      return {
        title: "AUTO RETRY",
        detail: retryPhaseLabel,
        blocking: false,
      };
    }
    return null;
  }, [
    askingFailDecision,
    autoLaserOnSec,
    failRedoOnResume,
    isMissionPaused,
    laserHoldMode,
    laserHoldPointId,
    markingTool,
    mode,
    nextFinishesMission,
    waitingForManual,
    controls.primary,
    controls.primaryEnabled,
    startBlockerMessage,
    retryPhaseLabel,
  ]);

  const pointsPanelAnimatedWidth = pointsPanelProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [currentActivityWidth, expandedPanelWidth],
  });

  const homeOpacity = progressScreenAnim.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [1, 0, 0],
  });
  
  const homeScale = progressScreenAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.96],
  });

  const isFreshRunStarting = isStarting || isPreparing;
  const selectedWp = selectedPointIndex !== null ? activityWaypoints[selectedPointIndex] : null;
  const selectedStatus =
    !isFreshRunStarting && selectedWp?.sn !== undefined
      ? (realStatusMap[selectedWp.sn] as {
          position_error_cm?: number;
          remark?: string;
          survey?: RawGnssSurveySnapshot | null;
        } | undefined)
      : undefined;
  const selectedPointAccMm =
    !isFreshRunStarting && selectedWp?.sn !== undefined
      ? pointAccuracyMm(realStatusMap[selectedWp.sn])
      : null;
  const selectedTier = isFreshRunStarting ? null : commandAccuracyTier(selectedPointAccMm);
  const selectedSurvey = selectedStatus?.survey ?? null;
  const selectedTiltAngles = formatTiltAnglesSummary(selectedSurvey);
  const selectedBeforeTilt = formatPointInspectionParts(selectedSurvey?.before_tilt);
  const selectedAfterTilt = formatPointInspectionParts(selectedSurvey?.after_tilt);
  const selectedSingleAccuracy = formatPointInspectionParts(selectedSurvey);

  // When a run starts, bring the progress deck up so the operator sees it
  // fill in. Only on the idle -> active transition: a deck the operator closed
  // mid-run is left closed.
  const wasMissionActiveRef = useRef(isMissionActive);
  useEffect(() => {
    if (isMissionActive && !wasMissionActiveRef.current && !isProgressVisible && !isDemoPoints) {
      openProgressScreen();
    }
    wasMissionActiveRef.current = isMissionActive;
  }, [isMissionActive, isProgressVisible, isDemoPoints, openProgressScreen]);

  // Keep the operator on whichever screen they are using (Home or Progress)
  // when Remote engages, so drag-to-drive and Mission Points work directly on Home.
  return (
    <View style={fieldExperienceStyles.host} pointerEvents="box-none">
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: homeOpacity, transform: [{ scale: homeScale }] }]} pointerEvents={isProgressVisible ? "none" : "box-none"}>
        <View style={[fieldExperienceStyles.homeHeader, !isLightHeader && fieldExperienceStyles.homeHeaderDark]}>
        <View style={fieldExperienceStyles.homeBrand}><View style={fieldExperienceStyles.homeBrandIcon}><MaterialCommunityIcons name="map-marker-path" size={22} color="#FFFFFF" /></View><Text style={[fieldExperienceStyles.homeBrandTitle, !isLightHeader && fieldExperienceStyles.homeBrandTitleDark]}>Way To Mark</Text></View>
        <View style={fieldExperienceStyles.homeStatusGroup}>
          {telemetry.displayState !== "live" && <Text accessibilityRole="alert" style={{ color: "#C86412", fontWeight: "bold" }}>TELEMETRY {telemetry.displayState.toUpperCase()}</Text>}
          <View style={[fieldExperienceStyles.homeStatusBlock, telemetry.connected ? (isLightHeader ? fieldExperienceStyles.homeWatchBadgeGood : fieldExperienceStyles.homeWatchBadgeGoodDark) : (isLightHeader ? fieldExperienceStyles.homeWatchBadgeAlert : fieldExperienceStyles.homeWatchBadgeAlertDark)]}><View style={[fieldExperienceStyles.homeStatusIconCircle, telemetry.connected ? fieldExperienceStyles.homeStatusIconGood : fieldExperienceStyles.homeStatusIconAlert]}><MaterialCommunityIcons name="lan-connect" size={17} color="#FFFFFF" /></View><View><View style={fieldExperienceStyles.homeStatusHeading}><View style={[fieldExperienceStyles.homeStatusDot, { backgroundColor: telemetry.connected ? "#16B980" : "#F97316" }]} /><Text style={[fieldExperienceStyles.homeStatusLabelText, !isLightHeader && fieldExperienceStyles.homeStatusLabelTextDark]}>LINK</Text></View><Text style={[fieldExperienceStyles.homeStatusValue, telemetry.connected ? (isLightHeader ? fieldExperienceStyles.homeStatusValueGood : fieldExperienceStyles.homeStatusValueGoodDark) : (isLightHeader ? fieldExperienceStyles.homeStatusValueAlert : fieldExperienceStyles.homeStatusValueAlertDark)]}>{telemetry.connected ? "Connected" : "Offline"}</Text></View></View>
          <View style={[fieldExperienceStyles.homeStatusBlock, rtkIsFixed ? (isLightHeader ? fieldExperienceStyles.homeWatchBadgeGood : fieldExperienceStyles.homeWatchBadgeGoodDark) : (isLightHeader ? fieldExperienceStyles.homeWatchBadgeAlert : fieldExperienceStyles.homeWatchBadgeAlertDark)]}><View style={[fieldExperienceStyles.homeStatusIconCircle, rtkIsFixed ? fieldExperienceStyles.homeStatusIconGood : fieldExperienceStyles.homeStatusIconAlert]}><MaterialCommunityIcons name="satellite-uplink" size={17} color="#FFFFFF" /></View><View><View style={fieldExperienceStyles.homeStatusHeading}><View style={[fieldExperienceStyles.homeStatusDot, { backgroundColor: rtkIsFixed ? "#16B980" : "#F97316" }]} /><Text style={[fieldExperienceStyles.homeStatusLabelText, !isLightHeader && fieldExperienceStyles.homeStatusLabelTextDark]}>RTK</Text></View><Text style={[fieldExperienceStyles.homeStatusValue, rtkIsFixed ? (isLightHeader ? fieldExperienceStyles.homeStatusValueGood : fieldExperienceStyles.homeStatusValueGoodDark) : (isLightHeader ? fieldExperienceStyles.homeStatusValueAlert : fieldExperienceStyles.homeStatusValueAlertDark)]}>{commandRtkLabel(telemetry.fixType)}</Text></View></View>
          <View style={[fieldExperienceStyles.homeStatusBlock, telemetry.battery != null && telemetry.battery >= 20 ? (isLightHeader ? fieldExperienceStyles.homeWatchBadgeGood : fieldExperienceStyles.homeWatchBadgeGoodDark) : (isLightHeader ? fieldExperienceStyles.homeWatchBadgeAlert : fieldExperienceStyles.homeWatchBadgeAlertDark)]}><View style={[fieldExperienceStyles.homeStatusIconCircle, telemetry.battery != null && telemetry.battery >= 20 ? fieldExperienceStyles.homeStatusIconGood : fieldExperienceStyles.homeStatusIconAlert]}><MaterialCommunityIcons name={telemetry.battery != null && telemetry.battery < 20 ? "battery-alert-variant-outline" : telemetry.battery != null && telemetry.battery < 60 ? "battery-medium" : "battery-high"} size={18} color="#FFFFFF" /></View><View><View style={fieldExperienceStyles.homeStatusHeading}><View style={[fieldExperienceStyles.homeStatusDot, { backgroundColor: telemetry.battery != null && telemetry.battery >= 20 ? "#16B980" : "#F97316" }]} /><Text style={[fieldExperienceStyles.homeStatusLabelText, !isLightHeader && fieldExperienceStyles.homeStatusLabelTextDark]}>BATTERY</Text></View><Text style={[fieldExperienceStyles.homeStatusValue, telemetry.battery != null && telemetry.battery >= 20 ? (isLightHeader ? fieldExperienceStyles.homeStatusValueGood : fieldExperienceStyles.homeStatusValueGoodDark) : (isLightHeader ? fieldExperienceStyles.homeStatusValueAlert : fieldExperienceStyles.homeStatusValueAlertDark)]}>{commandValue(telemetry.battery, "%", 0)}</Text></View></View>
          <View style={[fieldExperienceStyles.homeStatusBlock, telemetry.satellites != null && telemetry.satellites >= 8 ? (isLightHeader ? fieldExperienceStyles.homeWatchBadgeGood : fieldExperienceStyles.homeWatchBadgeGoodDark) : (isLightHeader ? fieldExperienceStyles.homeWatchBadgeAlert : fieldExperienceStyles.homeWatchBadgeAlertDark)]}><View style={[fieldExperienceStyles.homeStatusIconCircle, telemetry.satellites != null && telemetry.satellites >= 8 ? fieldExperienceStyles.homeStatusIconGood : fieldExperienceStyles.homeStatusIconAlert]}><MaterialCommunityIcons name="satellite-variant" size={17} color="#FFFFFF" /></View><View><View style={fieldExperienceStyles.homeStatusHeading}><View style={[fieldExperienceStyles.homeStatusDot, { backgroundColor: telemetry.satellites != null && telemetry.satellites >= 8 ? "#16B980" : "#F97316" }]} /><Text style={[fieldExperienceStyles.homeStatusLabelText, !isLightHeader && fieldExperienceStyles.homeStatusLabelTextDark]}>SATELLITES</Text></View><Text style={[fieldExperienceStyles.homeStatusValue, telemetry.satellites != null && telemetry.satellites >= 8 ? (isLightHeader ? fieldExperienceStyles.homeStatusValueGood : fieldExperienceStyles.homeStatusValueGoodDark) : (isLightHeader ? fieldExperienceStyles.homeStatusValueAlert : fieldExperienceStyles.homeStatusValueAlertDark)]}>{telemetry.satellites == null ? "—" : `${telemetry.satellites} used`}</Text></View></View>
          <View style={[fieldExperienceStyles.homeStatusBlock, isMissionActive ? (isLightHeader ? fieldExperienceStyles.homeWatchBadgeGood : fieldExperienceStyles.homeWatchBadgeGoodDark) : (isLightHeader ? fieldExperienceStyles.homeWatchBadgeInfo : fieldExperienceStyles.homeWatchBadgeInfoDark)]}><View style={[fieldExperienceStyles.homeStatusIconCircle, isMissionActive ? fieldExperienceStyles.homeStatusIconGood : fieldExperienceStyles.homeStatusIconInfo]}><MaterialCommunityIcons name="robot-industrial" size={17} color="#FFFFFF" /></View><View><View style={fieldExperienceStyles.homeStatusHeading}><View style={[fieldExperienceStyles.homeStatusDot, { backgroundColor: isMissionActive ? "#16B980" : "#1475EE" }]} /><Text style={[fieldExperienceStyles.homeStatusLabelText, !isLightHeader && fieldExperienceStyles.homeStatusLabelTextDark]}>MODE</Text></View><Text style={[fieldExperienceStyles.homeStatusValue, isMissionActive ? (isLightHeader ? fieldExperienceStyles.homeStatusValueGood : fieldExperienceStyles.homeStatusValueGoodDark) : (isLightHeader ? fieldExperienceStyles.homeStatusValueInfo : fieldExperienceStyles.homeStatusValueInfoDark)]} numberOfLines={1}>{String(telemetry.mode)}</Text></View></View>
        </View>
        <View style={[fieldExperienceStyles.homeControls, !isLightHeader && fieldExperienceStyles.homeControlsDark]}>
          {remoteVisible && (
            <TouchableOpacity
              style={[
                fieldExperienceStyles.homeControl,
                remoteOn
                  ? fieldExperienceStyles.homeRemoteButtonOn
                  : fieldExperienceStyles.homeRemoteButton,
                (remoteState === "ARMING" || remoteState === "DISARMING") &&
                  fieldExperienceStyles.homeRemoteButtonBusy,
                !remoteCanEnable &&
                  !remoteOn &&
                  remoteState !== "ARMING" &&
                  remoteState !== "DISARMING" &&
                  fieldExperienceStyles.disabled,
              ]}
              onPress={() => {
                if (!remoteCanEnable && !remoteOn && remoteBlockedReason) {
                  onNotify?.("info", "Remote Unavailable", remoteBlockedReason);
                  return;
                }
                onToggleRemote?.();
              }}
              disabled={
                !onToggleRemote ||
                remotePending ||
                remoteState === "ARMING" ||
                remoteState === "DISARMING"
              }
              accessibilityRole="switch"
              accessibilityLabel="Toggle remote drag to drive"
              accessibilityState={{ checked: remoteOn }}
            >
              <MaterialCommunityIcons
                name="gamepad-variant-outline"
                size={18}
                color={remoteOn ? "#10B981" : isLightHeader ? "#173563" : "#F8FAFC"}
              />
              <Text
                style={[
                  fieldExperienceStyles.homeRemoteLabel,
                  remoteOn && fieldExperienceStyles.homeRemoteLabelOn,
                  !isLightHeader && !remoteOn && fieldExperienceStyles.homeSettingsLabelDark,
                ]}
              >
                {remoteState === "ARMING"
                  ? "ARMING"
                  : remoteState === "DISARMING"
                    ? "CLOSING"
                    : remoteOn
                      ? "REMOTE ON"
                      : "REMOTE"}
              </Text>
            </TouchableOpacity>
          )}
          <EstopControls variant="mission" stopLatched={stopLatched} onStopRecorded={onEmergencyStopRecorded} /><TouchableOpacity style={[fieldExperienceStyles.homeControl, fieldExperienceStyles.homeThemeButton, !isLightHeader && fieldExperienceStyles.homeThemeButtonDark]} onPress={() => setIsLightHeader((value) => !value)} accessibilityRole="button" accessibilityLabel="Toggle light and dark top bar"><MaterialCommunityIcons name={isLightHeader ? "weather-night" : "white-balance-sunny"} size={19} color="#FFFFFF" /><Text style={fieldExperienceStyles.homeControlLabel}>THEME</Text></TouchableOpacity><TouchableOpacity style={[fieldExperienceStyles.homeControl, fieldExperienceStyles.homeSettingsButton, !isLightHeader && fieldExperienceStyles.homeControlDark]} onPress={() => setShowSettings(true)} accessibilityRole="button" accessibilityLabel="Open settings"><MaterialCommunityIcons name="tune-variant" size={19} color={isLightHeader ? "#173563" : "#F8FAFC"} /><Text style={[fieldExperienceStyles.homeSettingsLabel, !isLightHeader && fieldExperienceStyles.homeSettingsLabelDark]}>SETTINGS</Text></TouchableOpacity></View>
      </View>
      {/* Compact Modern Heading HUD Pill (Compass Dial + Degree + Cardinal Badge) */}
      <View
        style={[
          fieldExperienceStyles.homeHeadingCard,
          !isLightHeader && fieldExperienceStyles.homeHeadingCardDark,
          { borderColor: cardinalTheme.cardBorderColor },
        ]}
      >
        <View
          style={[
            fieldExperienceStyles.homeHeadingDial,
            !isLightHeader && fieldExperienceStyles.homeHeadingDialDark,
            { borderColor: cardinalTheme.dialBorderColor },
          ]}
        >
          <Svg width={24} height={24} viewBox="0 0 24 24" style={StyleSheet.absoluteFillObject}>
            <Circle
              cx={12}
              cy={12}
              r={10.5}
              fill="none"
              stroke={isLightHeader ? "rgba(15, 43, 72, 0.08)" : "rgba(255, 255, 255, 0.12)"}
              strokeWidth={1}
            />
            {/* North Tick */}
            <Line
              x1={12}
              y1={2}
              x2={12}
              y2={4.2}
              stroke={cardinalTheme.dialTickActive === "north" ? "#10B981" : (isLightHeader ? "#0F2B48" : "#FFFFFF")}
              strokeWidth={1.4}
              strokeLinecap="round"
            />
            {/* East Tick */}
            <Line
              x1={22}
              y1={12}
              x2={19.8}
              y2={12}
              stroke={cardinalTheme.dialTickActive === "east" ? "#0EA5E9" : (isLightHeader ? "rgba(15, 43, 72, 0.3)" : "rgba(255, 255, 255, 0.3)")}
              strokeWidth={1}
              strokeLinecap="round"
            />
            {/* South Tick */}
            <Line
              x1={12}
              y1={22}
              x2={12}
              y2={19.8}
              stroke={cardinalTheme.dialTickActive === "south" ? "#F59E0B" : (isLightHeader ? "rgba(15, 43, 72, 0.3)" : "rgba(255, 255, 255, 0.3)")}
              strokeWidth={1}
              strokeLinecap="round"
            />
            {/* West Tick */}
            <Line
              x1={2}
              y1={12}
              x2={4.2}
              y2={12}
              stroke={cardinalTheme.dialTickActive === "west" ? "#8B5CF6" : (isLightHeader ? "rgba(15, 43, 72, 0.3)" : "rgba(255, 255, 255, 0.3)")}
              strokeWidth={1}
              strokeLinecap="round"
            />
          </Svg>
          <MaterialCommunityIcons
            name="navigation"
            size={13}
            color={cardinalTheme.needleColor}
            style={{ transform: [{ rotate: `${headingRotation}deg` }] }}
          />
        </View>
        <Text style={[fieldExperienceStyles.homeHeadingValue, !isLightHeader && fieldExperienceStyles.homeHeadingValueDark]}>
          {headingValue}
        </Text>
        <View style={[fieldExperienceStyles.homeHeadingDirBadge, { backgroundColor: cardinalTheme.badgeBg }]}>
          <Text style={[fieldExperienceStyles.homeHeadingDirText, { color: cardinalTheme.badgeTextColor }]}>
            {cardinalTheme.badgeText}
          </Text>
        </View>
      </View>

      {/* Floating Apply Button in Top Right of Map Canvas */}
      {(isDraftDirty || (isEditingPoints && (isAddPointMode || isMovePointMode))) && (
        <View style={fieldExperienceStyles.floatingApplyWrap} pointerEvents="box-none">
          <TouchableOpacity
            style={[
              fieldExperienceStyles.floatingApplyButton,
              (!isDraftDirty || isApplyingEdit || isDraggingPoint) && fieldExperienceStyles.disabled,
            ]}
            onPress={handleApplyEdit}
            disabled={!isDraftDirty || isApplyingEdit || isDraggingPoint}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Apply changes to rover"
          >
            <MaterialCommunityIcons name="check-bold" size={16} color="#FFFFFF" />
            <Text style={fieldExperienceStyles.floatingApplyText}>
              {isApplyingEdit ? "APPLYING..." : "APPLY"}
            </Text>
          </TouchableOpacity>
        </View>
      )}
      <View style={fieldExperienceStyles.overview}>
        <View style={fieldExperienceStyles.railHeader}>
          <View><Text style={fieldExperienceStyles.eyebrow}>MISSION</Text><Text style={fieldExperienceStyles.missionTitle} numberOfLines={1}>Field Survey</Text></View>
          <View style={fieldExperienceStyles.liveBadge}><View style={[fieldExperienceStyles.dot, { backgroundColor: telemetry.connected ? "#16B980" : "#F97316" }]} /><Text style={fieldExperienceStyles.liveText}>{isMissionActive ? "Autonomous" : "Ready"}</Text></View>
        </View>
        <View style={fieldExperienceStyles.routeMeta}>
          <CommandMeta icon="map-marker-radius-outline" text={`${activityWaypoints.length} ${isDemoPoints ? "sample points" : "points"}`} />
          <CommandMeta icon="source-branch" text={`${routeKm.toFixed(1)} km`} />
          {predictedClock !== null && (
            <View style={fieldExperienceStyles.homePredictedPill}>
              <MaterialCommunityIcons name="clock-outline" size={14} color="#0369A1" />
              <Text style={fieldExperienceStyles.homePredictedText}>
                Est ~{predictedClock}
              </Text>
            </View>
          )}
        </View>
        <View style={[fieldExperienceStyles.card, fieldExperienceStyles.missionToolSection]}>
          <View style={fieldExperienceStyles.compactToolHeader}>
            <View style={fieldExperienceStyles.compactToolTitleRow}>
              <View style={fieldExperienceStyles.compactToolIconWrap}>
                <MaterialCommunityIcons name="toolbox-outline" size={17} color="#1475EE" />
              </View>
              <View>
                <Text style={fieldExperienceStyles.compactToolTitle}>Mission Tools</Text>
                <Text style={fieldExperienceStyles.compactToolSubtitle}>
                  {stopLatched ? "E-Stop active — release required" : hasMissionLoaded ? "Plan loaded & verified" : "Upload plan to begin"}
                </Text>
              </View>
            </View>
            <View style={fieldExperienceStyles.toolHeaderActions}>
              <View style={[fieldExperienceStyles.compactToolStatusBadge, { backgroundColor: hasMissionLoaded ? "#E9F9F2" : "#F1F5FB" }]}>
                <Text style={[fieldExperienceStyles.compactToolStatusText, { color: hasMissionLoaded ? "#0D825F" : "#64748B" }]}>
                  {hasMissionLoaded ? "READY" : "SETUP"}
                </Text>
              </View>
              {onClearMission && (
                <TouchableOpacity
                  style={[fieldExperienceStyles.clearMissionCompact, (!canClearMission || isClearingMission) && fieldExperienceStyles.clearMissionCompactDisabled]}
                  onPress={onClearMission}
                  disabled={!canClearMission || isClearingMission}
                  accessibilityRole="button"
                  accessibilityLabel="Clear Mission"
                >
                  <MaterialCommunityIcons name="eraser-variant" size={14} color={!canClearMission || isClearingMission ? "rgba(217,74,66,0.4)" : "#D94A42"} />
                  <Text style={[fieldExperienceStyles.clearMissionCompactText, (!canClearMission || isClearingMission) && fieldExperienceStyles.clearMissionCompactTextDisabled]}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
          <MissionToolsActionTrio
            hasMissionLoaded={hasMissionLoaded}
            onUpload={() => openPlanGuarded("upload")}
            onOpenExtension={() => runWithoutDraft(onOpenExtension)}
            onOpenExport={() => setIsExportSheetOpen(true)}
            isOperatorStop={runEnd === "OPERATOR_STOP"}
          />
        </View>
        <View style={[fieldExperienceStyles.card, fieldExperienceStyles.missionActivityCard]} onLayout={(event) => { setActivityCardHeight(Math.round(event.nativeEvent.layout.height)); setActivityCardWidth(Math.round(event.nativeEvent.layout.width)); }}>
          <View style={fieldExperienceStyles.activityHeader}>
            <View style={fieldExperienceStyles.activityTitleGroup}><View style={fieldExperienceStyles.activityTitleIcon}><MaterialCommunityIcons name="map-marker-path" size={22} color="#FFFFFF" /></View><Text style={fieldExperienceStyles.activityTitle}>Mission Points</Text></View>
            <View style={[fieldExperienceStyles.activityStateBadge, isDemoPoints ? fieldExperienceStyles.activityStateDemo : fieldExperienceStyles.activityStateLive]}><View style={[fieldExperienceStyles.activityStateDot, isDemoPoints && fieldExperienceStyles.activityStateDotDemo]} /><Text style={[fieldExperienceStyles.activityStateText, isDemoPoints && fieldExperienceStyles.activityStateTextDemo]}>{isDemoPoints ? "DEMO" : "LIVE"}</Text></View>
          </View>
          <View style={fieldExperienceStyles.activityListHeading}><Text style={fieldExperienceStyles.activityListTitle}>POINTS</Text><MaterialCommunityIcons name="gesture-swipe-vertical" size={15} color="#7185A4" /></View>
          <FlatList
            style={fieldExperienceStyles.activityPointList}
            contentContainerStyle={fieldExperienceStyles.activityPointListContent}
            data={activityWaypoints}
            keyExtractor={(waypoint, index) => `activity-${waypoint.sn}-${index}`}
            nestedScrollEnabled
            showsVerticalScrollIndicator
            initialNumToRender={12}
            maxToRenderPerBatch={12}
            windowSize={5}
            removeClippedSubviews
            renderItem={({ item: waypoint, index }) => (
              <View style={[fieldExperienceStyles.activityPointRow, fieldExperienceStyles.readableHomePointRow]}>
                <View style={[fieldExperienceStyles.activityPointIcon, fieldExperienceStyles.readableHomePointIcon]}><Text style={[fieldExperienceStyles.activityPointIconText, fieldExperienceStyles.readablePointNumber]}>{String(index + 1).padStart(2, "0")}</Text></View>
                <View style={[fieldExperienceStyles.activityPointDetails, fieldExperienceStyles.pointDataCentered]}><View style={fieldExperienceStyles.activityCoordinatePair}><View style={fieldExperienceStyles.activityCoordinateItem}><Text style={[fieldExperienceStyles.activityCoordinateLabel, fieldExperienceStyles.readableCoordinateLabel]}>LAT</Text><Text style={[fieldExperienceStyles.activityCoordinateValue, fieldExperienceStyles.readableCoordinateValue]}>{commandCoordinate(waypoint.lat)}</Text></View><View style={fieldExperienceStyles.activityCoordinateDivider} /><View style={fieldExperienceStyles.activityCoordinateItem}><Text style={[fieldExperienceStyles.activityCoordinateLabel, fieldExperienceStyles.readableCoordinateLabel]}>LON</Text><Text style={[fieldExperienceStyles.activityCoordinateValue, fieldExperienceStyles.readableCoordinateValue]}>{commandCoordinate(waypoint.lon)}</Text></View></View></View>
              </View>
            )}
          />
          <View style={fieldExperienceStyles.actionRow}>
            <TouchableOpacity style={[fieldExperienceStyles.expandPointsButton, fieldExperienceStyles.actionButtonHalf]} onPress={isProgressVisible ? closeProgressScreen : openProgressScreen} activeOpacity={0.82} accessibilityRole="button" accessibilityLabel="View mission progress">
              <View style={fieldExperienceStyles.expandPointsIcon}><MaterialCommunityIcons name="chart-box-outline" size={18} color="#FFFFFF" /></View>
              <Text style={fieldExperienceStyles.expandPointsText}>Progress</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[fieldExperienceStyles.expandPointsButton, fieldExperienceStyles.actionButtonHalf]} onPress={openPointsPanel} activeOpacity={0.82} accessibilityRole="button" accessibilityLabel="Expand mission points">
              <View style={fieldExperienceStyles.expandPointsIcon}><MaterialCommunityIcons name="arrow-expand-horizontal" size={18} color="#FFFFFF" /></View>
              <Text style={fieldExperienceStyles.expandPointsText}>Expand</Text>
              <MaterialCommunityIcons name="chevron-left" size={22} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>
      </View>
      </Animated.View>

      {isProgressVisible && (
        <Animated.View style={[fieldExperienceStyles.activityScreen, { opacity: progressScreenAnim }]} pointerEvents="box-none">
          {/* Top Telemetry & Distance HUD Strip (Streamlined: 5 Essential Metrics Only) */}
          <Animated.View style={[fieldExperienceStyles.deckTopbar, { transform: [{ translateY: progressScreenAnim.interpolate({ inputRange: [0, 1], outputRange: [-80, 0] }) }] }]}>
            {/* Left: Mission Brand Button (Click to toggle Left Compact Section) */}
            <View style={fieldExperienceStyles.topHudLeftGroup}>
              {telemetry.displayState !== "live" && <Text accessibilityRole="alert" style={{ color: "#C86412", fontWeight: "bold" }}>TELEMETRY {telemetry.displayState.toUpperCase()}</Text>}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.topHudBrandWrap,
                  isLeftCompactOpen && fieldExperienceStyles.topHudBrandWrapActive,
                ]}
                onPress={() => setIsLeftCompactOpen((prev) => !prev)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Toggle live accuracy compact section"
              >
                <View style={[fieldExperienceStyles.topHudBrandIcon, isLeftCompactOpen && fieldExperienceStyles.topHudBrandIconActive]}>
                  <MaterialCommunityIcons name="map-marker-path" size={15} color="#FFFFFF" />
                </View>
                <View style={[fieldExperienceStyles.topHudLiveDot, { backgroundColor: rtkIsFixed ? "#16B980" : "#F08A24" }]} />
                <Text style={fieldExperienceStyles.topHudBrandText}>WAY TO MARK</Text>
                <View style={fieldExperienceStyles.topHudCompactPill}>
                  <Text style={fieldExperienceStyles.topHudCompactPillText}>COMPACT</Text>
                </View>
                <MaterialCommunityIcons name={isLeftCompactOpen ? "chevron-up" : "chevron-down"} size={13} color="#64748B" />
              </TouchableOpacity>

              {/* 1. RTK Fixed Status */}
              <View
                style={[
                  fieldExperienceStyles.topHudRtkPill,
                  {
                    backgroundColor: rtkIsFixed ? "#E9F9F1" : "#FFF1DF",
                    borderColor: rtkIsFixed ? "#CBEFDD" : "#FFD5A3",
                  },
                ]}
              >
                <MaterialCommunityIcons name="satellite-uplink" size={14} color={rtkIsFixed ? "#16B980" : "#F08A24"} />
                <Text style={[fieldExperienceStyles.topHudRtkText, { color: rtkIsFixed ? "#148263" : "#C86412" }]}>
                  {commandRtkLabel(telemetry.fixType)}
                </Text>
              </View>

              {/* 2. Battery Power Gauge */}
              <View style={[fieldExperienceStyles.topHudSensorBadge, fieldExperienceStyles.topHudBatteryBadge]}>
                <MaterialCommunityIcons
                  name={telemetry.battery != null && telemetry.battery < 20 ? "battery-alert-variant-outline" : "battery-high"}
                  size={14}
                  color={telemetry.battery != null && telemetry.battery < 20 ? "#DC2626" : "#16B980"}
                />
                <Text style={[fieldExperienceStyles.topHudSensorVal, { color: telemetry.battery != null && telemetry.battery < 20 ? "#D94A42" : "#148263" }]}>
                  {commandValue(telemetry.battery, "%", 0)} {telemetry.voltage != null ? `(${telemetry.voltage.toFixed(1)}V)` : ""}
                </Text>
              </View>

              {/* 3. Speed */}
              <View style={[fieldExperienceStyles.topHudSensorBadge, fieldExperienceStyles.topHudDynamicsBadge]}>
                <MaterialCommunityIcons name="speedometer" size={14} color="#1475EE" />
                <Text style={[fieldExperienceStyles.topHudSensorVal, { color: "#1475EE" }]}>
                  {commandValue(telemetry.speed, " m/s", 2)}
                </Text>
              </View>

              {/* 4. Total Mission Area (in meters / m²) */}
              <View style={[fieldExperienceStyles.topHudSensorBadge, fieldExperienceStyles.topHudAreaBadge]}>
                <MaterialCommunityIcons name="vector-square" size={14} color="#F59E0B" />
                <Text style={[fieldExperienceStyles.topHudSensorVal, { color: "#B45309" }]}>
                  {missionAreaM2 ? `${missionAreaM2.area.toLocaleString()} m²` : "1,420 m²"}
                </Text>
              </View>

              {/* 5. Total Points */}
              <View style={[fieldExperienceStyles.topHudSensorBadge, fieldExperienceStyles.topHudPointsBadge]}>
                <MaterialCommunityIcons name="map-marker-check" size={14} color="#7C3AED" />
                <Text style={[fieldExperienceStyles.topHudSensorVal, { color: "#6D28D9" }]}>
                  {doneCount} / {activityWaypoints.length} PTS
                </Text>
              </View>

              {/* 6. Predicted Mission Time (prominent visibility) */}
              {predictedClock !== null && (
                <View style={fieldExperienceStyles.topHudPredictedBadge}>
                  <MaterialCommunityIcons name="timer-sand" size={15} color="#0369A1" />
                  <Text style={fieldExperienceStyles.topHudPredictedVal}>
                    PRED ~{predictedClock}
                  </Text>
                </View>
              )}

              {/* 7. Live Running Mission Timer (START -> STOP / COMPLETED) */}
              {missionClock !== null && (
                <View
                  style={[
                    fieldExperienceStyles.topHudTimerBadge,
                    isMissionPaused
                      ? fieldExperienceStyles.topHudTimerBadgePaused
                      : timerRunningNow
                        ? fieldExperienceStyles.topHudTimerBadgeRunning
                        : fieldExperienceStyles.topHudTimerBadgeDone,
                  ]}
                >
                  <View
                    style={[
                      fieldExperienceStyles.topHudTimerDot,
                      {
                        backgroundColor: isMissionPaused
                          ? "#F59E0B"
                          : timerRunningNow
                            ? "#16B980"
                            : "#64748B",
                      },
                    ]}
                  />
                  <Text
                    style={[
                      fieldExperienceStyles.topHudTimerVal,
                      {
                        color: isMissionPaused
                          ? "#92400E"
                          : timerRunningNow
                            ? "#065F46"
                            : "#0F172A",
                      },
                    ]}
                  >
                    {missionClock}
                  </Text>
                </View>
              )}
            </View>

            {/* Right: Secondary Telemetry Drawer Button, E-STOP, Close Button */}
            <View style={fieldExperienceStyles.topHudRightGroup}>
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.topHudDetailsBtn,
                  isRightCompactOpen && fieldExperienceStyles.topHudDetailsBtnActive,
                ]}
                onPress={() => setIsRightCompactOpen((prev) => !prev)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Toggle diagnostics & system telemetry"
              >
                <MaterialCommunityIcons name="tune-variant" size={14} color={isRightCompactOpen ? "#FFFFFF" : "#1475EE"} />
                <Text style={[fieldExperienceStyles.topHudDetailsText, isRightCompactOpen && fieldExperienceStyles.topHudDetailsTextActive]}>
                  DETAILS
                </Text>
                <MaterialCommunityIcons name={isRightCompactOpen ? "chevron-up" : "chevron-down"} size={13} color={isRightCompactOpen ? "#FFFFFF" : "#64748B"} />
              </TouchableOpacity>

              <EstopControls variant="mission" stopLatched={stopLatched} onStopRecorded={onEmergencyStopRecorded} />
              <TouchableOpacity style={fieldExperienceStyles.deckCloseBtn} onPress={closeProgressScreen} activeOpacity={0.82} accessibilityRole="button" accessibilityLabel="Close mission operations deck">
                <MaterialCommunityIcons name="close" size={18} color="#64748B" />
              </TouchableOpacity>
            </View>
          </Animated.View>

          {/* Left Compact Section: Live Guidance & Point Accuracy (Snug fit, ZERO scrolling) */}
          {isLeftCompactOpen && (
            <View style={fieldExperienceStyles.compactPanelLeft}>
              <View style={fieldExperienceStyles.compactPanelHeader}>
                <View style={fieldExperienceStyles.compactHeaderTitleWrap}>
                  <View style={fieldExperienceStyles.compactHeaderBadgeLive}>
                    <Text style={fieldExperienceStyles.compactHeaderBadgeText}>LIVE GUIDANCE</Text>
                  </View>
                  <Text style={fieldExperienceStyles.compactPanelTitle}>ACCURACY</Text>
                </View>
                <TouchableOpacity onPress={() => setIsLeftCompactOpen(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <MaterialCommunityIcons name="close" size={15} color="#64748B" />
                </TouchableOpacity>
              </View>

              {/* DIST TO GOAL (COUNTDOWN) */}
              <View style={fieldExperienceStyles.compactFeaturedCard}>
                <View style={fieldExperienceStyles.compactCardLabelRow}>
                  <Text style={fieldExperienceStyles.compactCardLabel}>DIST TO GOAL (COUNTDOWN)</Text>
                  <View style={fieldExperienceStyles.compactPillGreen}>
                    <Text style={fieldExperienceStyles.compactPillGreenText}>ACTIVE LEG</Text>
                  </View>
                </View>
                <Text style={fieldExperienceStyles.compactBigVal}>
                  {telemetry.distToGoal != null ? `${telemetry.distToGoal.toFixed(2)} m` : (distToTargetM != null ? `${distToTargetM.toFixed(2)} m` : "—")}
                </Text>
              </View>

              {/* 2x3 Snug Grid: Overall Error, Elevation, Along Error, Cross Track, HRMS, VRMS */}
              <View style={fieldExperienceStyles.compact2x2Grid}>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>OVERALL ERROR</Text>
                  <Text style={[fieldExperienceStyles.compactCellVal, { color: "#16B980" }]}>
                    {telemetry.radial != null ? `${telemetry.radial.toFixed(1)} mm` : (selectedPointAccMm != null ? `${selectedPointAccMm} mm` : "—")}
                  </Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>PASS ≤30mm</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>ELEVATION</Text>
                  <Text style={[fieldExperienceStyles.compactCellVal, { color: "#1D4ED8" }]}>
                    {hasElevation ? `${liveElevation.toFixed(3)} m` : "—"}
                  </Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>RTK MSL</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>ALONG ERROR</Text>
                  <Text style={fieldExperienceStyles.compactCellVal}>
                    {telemetry.along != null ? `${telemetry.along > 0 ? "+" : ""}${telemetry.along.toFixed(1)} mm` : "—"}
                  </Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>Approach axis</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>CROSS TRACK</Text>
                  <Text style={fieldExperienceStyles.compactCellVal}>
                    {telemetry.cross != null ? `${telemetry.cross > 0 ? "+" : ""}${telemetry.cross.toFixed(1)} mm` : "—"}
                  </Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>Lateral track</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>HRMS</Text>
                  <Text style={fieldExperienceStyles.compactCellVal}>
                    {hrmsMm != null ? `${hrmsMm} mm` : "—"}
                  </Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>Horizontal RMS</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>VRMS</Text>
                  <Text style={fieldExperienceStyles.compactCellVal}>
                    {vrmsMm != null ? `${vrmsMm} mm` : "—"}
                  </Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>Vertical RMS</Text>
                </View>
              </View>

              {/* Compact Footer */}
              <View style={fieldExperienceStyles.compactFooterRow}>
                <Text style={fieldExperienceStyles.compactFooterText}>
                  TARGET: WP {currentPoint + 1} · {commandRtkLabel(telemetry.fixType).toUpperCase()}
                </Text>
              </View>
            </View>
          )}

          {/* Right Compact Section: Diagnostics & Secondary Telemetry (Snug fit, ZERO scrolling) */}
          {isRightCompactOpen && (
            <View style={fieldExperienceStyles.compactPanelRight}>
              <View style={fieldExperienceStyles.compactPanelHeader}>
                <View style={fieldExperienceStyles.compactHeaderTitleWrap}>
                  <View style={[fieldExperienceStyles.compactHeaderBadgeLive, { backgroundColor: "#3B82F6" }]}>
                    <Text style={fieldExperienceStyles.compactHeaderBadgeText}>DIAGNOSTICS</Text>
                  </View>
                  <Text style={fieldExperienceStyles.compactPanelTitle}>SYSTEM TELEMETRY</Text>
                </View>
                <TouchableOpacity onPress={() => setIsRightCompactOpen(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <MaterialCommunityIcons name="close" size={15} color="#64748B" />
                </TouchableOpacity>
              </View>

              {/* 2-Column Snug Grid of 6 Telemetry Cards */}
              <View style={fieldExperienceStyles.compact2x2Grid}>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>SATELLITES</Text>
                  <Text style={fieldExperienceStyles.compactCellVal}>{telemetry.satellites ?? "—"} Used</Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>GPS · GLO · GAL</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>LINK HEALTH</Text>
                  <Text style={[fieldExperienceStyles.compactCellVal, { color: telemetry.connected ? "#16B980" : "#DC2626" }]}>
                    {telemetry.connected ? "CONNECTED" : "OFFLINE"}
                  </Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>50 Hz stream</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>HEADING</Text>
                  <Text style={fieldExperienceStyles.compactCellVal}>{headingValue}° {headingDirection}</Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>Course heading</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>DRIVE MODE</Text>
                  <Text style={[fieldExperienceStyles.compactCellVal, { color: isMissionActive ? "#16B980" : "#1475EE" }]}>
                    {String(telemetry.mode)}
                  </Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>Holybro Pixhawk 6X</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>GNSS HRMS / VRMS</Text>
                  <Text style={fieldExperienceStyles.compactCellVal}>{hrmsMm != null ? `${hrmsMm}mm` : "—"} / {vrmsMm != null ? `${vrmsMm}mm` : "—"}</Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>Carrier phase fix</Text>
                </View>
                <View style={fieldExperienceStyles.compactGridCell}>
                  <Text style={fieldExperienceStyles.compactCellLabel}>SPRAY SYSTEM</Text>
                  <Text style={[fieldExperienceStyles.compactCellVal, { color: "#16B980" }]}>READY</Text>
                  <Text style={fieldExperienceStyles.compactCellSub}>PWM 1500 · 30mm latch</Text>
                </View>
              </View>

              {/* Compact Footer: Rover Mission Time & Distance */}
              <View style={fieldExperienceStyles.compactFooterRow}>
                <Text style={fieldExperienceStyles.compactFooterText}>
                  {missionClock ? `Mission ${missionClock} · ` : ""}
                  {coveredKm.toFixed(2)} km done
                </Text>
              </View>
            </View>
          )}

          {/* Minimal Waypoint Callout on Map */}
          <Animated.View style={[fieldExperienceStyles.floatingMapCallout, { opacity: progressScreenAnim, transform: [{ translateY: progressScreenAnim.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }] }]} pointerEvents="none">
            <View style={fieldExperienceStyles.floatingCalloutIcon}>
              <MaterialCommunityIcons name="robot-industrial" size={14} color="#1475EE" />
            </View>
            <Text style={fieldExperienceStyles.floatingCalloutTitle}>
              TARGET WP {currentPoint + 1}
            </Text>
            {distToTargetM != null && (
              <Text style={fieldExperienceStyles.floatingCalloutSub}>
                {distToTargetM.toFixed(distToTargetM < 10 ? 1 : 0)} m
              </Text>
            )}
            {retryPhaseLabel && (
              <View style={[fieldExperienceStyles.floatingCalloutBadge, { backgroundColor: "#D97706" }]}>
                <Text style={fieldExperienceStyles.floatingCalloutBadgeText}>{retryPhaseLabel}</Text>
              </View>
            )}
          </Animated.View>

          {/* Operations Deck: Left-Aligned Route Progress (flex: 1) + Right Expandable Drawer */}
          <Animated.View style={[fieldExperienceStyles.bottomDeckContainer, { transform: [{ translateY: progressScreenAnim.interpolate({ inputRange: [0, 1], outputRange: [240, 0] }) }] }]}>
            
            {/* COLUMN 1: LEFT-ALIGNED ROUTE PROGRESS & STEPPER (Height: 216px with 124px tall points cards) */}
            <View
              style={fieldExperienceStyles.deckColMiddleCard}
              onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                if (w > 0 && Math.abs(w - middleDeckWidth) > 2) {
                  setMiddleDeckWidth(w);
                }
              }}
            >
              {/* Compact Selected Point Accuracy Overlay (needed data only) */}
              {selectedWp != null && !isStarting && !isPreparing && (
                <View style={fieldExperienceStyles.pointInspectionBanner}>
                  <View style={fieldExperienceStyles.pointInspectionHeader}>
                    <View style={fieldExperienceStyles.pointInspectionTitleWrap}>
                      <View style={[fieldExperienceStyles.inspectionDot, { backgroundColor: selectedTier?.color ?? "#1475EE" }]} />
                      <Text style={fieldExperienceStyles.pointInspectionTitle}>WP {selectedPointIndex! + 1}</Text>
                      {selectedTier != null && (
                        <View style={[fieldExperienceStyles.inspectionTierBadge, { backgroundColor: selectedTier.solidBg, borderColor: selectedTier.solidBg }]}>
                          <Text style={[fieldExperienceStyles.inspectionTierText, { color: "#FFFFFF" }]}>
                            {selectedTier.label.toUpperCase()}
                          </Text>
                        </View>
                      )}
                      {selectedTiltAngles != null && (
                        <View style={[fieldExperienceStyles.inspectionTierBadge, { backgroundColor: "#EFF6FF", borderColor: "#93C5FD" }]}>
                          <Text style={[fieldExperienceStyles.inspectionTierText, { color: "#1D4ED8" }]}>
                            {selectedTiltAngles}
                          </Text>
                        </View>
                      )}
                    </View>
                    <TouchableOpacity onPress={() => setSelectedPointIndex(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <MaterialCommunityIcons name="close" size={15} color="#64748B" />
                    </TouchableOpacity>
                  </View>
                  <View style={fieldExperienceStyles.pointInspectionCompactRows}>
                    {selectedSurvey?.tilt_used && (selectedBeforeTilt || selectedAfterTilt) ? (
                      <>
                        {selectedBeforeTilt && (
                          <View style={fieldExperienceStyles.inspectionCompactRow}>
                            <Text style={fieldExperienceStyles.inspectionRowTag}>BEFORE TILT</Text>
                            <Text style={fieldExperienceStyles.inspectionRowMm}>{selectedBeforeTilt.mm}</Text>
                            {selectedBeforeTilt.axes ? (
                              <Text style={fieldExperienceStyles.inspectionRowAxes}>{selectedBeforeTilt.axes}</Text>
                            ) : null}
                            {selectedBeforeTilt.coords ? (
                              <Text style={fieldExperienceStyles.inspectionRowCoords}>{selectedBeforeTilt.coords}</Text>
                            ) : null}
                          </View>
                        )}
                        {selectedAfterTilt && (
                          <View style={[fieldExperienceStyles.inspectionCompactRow, fieldExperienceStyles.inspectionCompactRowAfter]}>
                            <Text style={[fieldExperienceStyles.inspectionRowTag, { color: "#065F46" }]}>AFTER TILT</Text>
                            <Text style={fieldExperienceStyles.inspectionRowMm}>{selectedAfterTilt.mm}</Text>
                            {selectedAfterTilt.axes ? (
                              <Text style={fieldExperienceStyles.inspectionRowAxes}>{selectedAfterTilt.axes}</Text>
                            ) : null}
                            {selectedAfterTilt.coords ? (
                              <Text style={fieldExperienceStyles.inspectionRowCoords}>{selectedAfterTilt.coords}</Text>
                            ) : null}
                          </View>
                        )}
                      </>
                    ) : (
                      <View style={[fieldExperienceStyles.inspectionCompactRow, fieldExperienceStyles.inspectionCompactRowAfter]}>
                        <Text style={[fieldExperienceStyles.inspectionRowTag, { color: "#065F46" }]}>ACCURACY</Text>
                        <Text style={[fieldExperienceStyles.inspectionRowMm, { color: selectedTier?.color ?? "#0F172A" }]}>
                          {selectedSingleAccuracy?.mm ?? (selectedPointAccMm != null ? `${selectedPointAccMm} mm` : "—")}
                        </Text>
                        {selectedSingleAccuracy?.axes ? (
                          <Text style={fieldExperienceStyles.inspectionRowAxes}>{selectedSingleAccuracy.axes}</Text>
                        ) : null}
                        <Text style={fieldExperienceStyles.inspectionRowCoords}>
                          {selectedSingleAccuracy?.coords ?? `${selectedWp.lat.toFixed(6)}, ${selectedWp.lon.toFixed(6)}`}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              )}

              {/* Route Progress Header */}
              <View style={fieldExperienceStyles.progressHeaderRowMinimal}>
                <View style={fieldExperienceStyles.progressHeaderLeft}>
                  <Text style={fieldExperienceStyles.colEyebrowMinimal}>Waypoints Route</Text>
                  <View style={fieldExperienceStyles.progressWpCompletedBadge}>
                    <Text style={fieldExperienceStyles.progressWpCompletedText}>
                      {doneCount} / {activityWaypoints.length} Done
                    </Text>
                  </View>
                  {predictedClock !== null && (
                    <View style={fieldExperienceStyles.progressPredictedPill}>
                      <Text style={fieldExperienceStyles.progressPredictedText}>
                        Pred ~{predictedClock}
                      </Text>
                    </View>
                  )}
                  {missionClock !== null && (
                    <View
                      style={[
                        fieldExperienceStyles.progressTimerPill,
                        isMissionPaused
                          ? fieldExperienceStyles.progressTimerPillPaused
                          : timerRunningNow
                            ? fieldExperienceStyles.progressTimerPillRunning
                            : fieldExperienceStyles.progressTimerPillDone,
                      ]}
                    >
                      <Text
                        style={[
                          fieldExperienceStyles.progressTimerText,
                          {
                            color: isMissionPaused
                              ? "#92400E"
                              : timerRunningNow
                                ? "#065F46"
                                : "#0F172A",
                          },
                        ]}
                      >
                        {missionClock}
                      </Text>
                    </View>
                  )}
                </View>
                <View style={fieldExperienceStyles.progressPercentBadgeMinimal}>
                  <Text style={fieldExperienceStyles.progressPercentBadgeTextMinimal}>{progressPct}%</Text>
                </View>
              </View>

              {/* Multi-Color Progress Track with Waypoint Milestone Dots */}
              <View style={fieldExperienceStyles.trackWrapper}>
                <View style={fieldExperienceStyles.progressBarTrackMinimal}>
                  <View style={[fieldExperienceStyles.progressBarFillMinimal, { width: `${progressPct}%` }]} />
                </View>
                <View style={fieldExperienceStyles.trackMilestonesRow}>
                  {activityWaypoints.slice(0, 6).map((_, mIdx) => {
                    const mDone = mIdx < currentPoint;
                    const mActive = mIdx === currentPoint;
                    return (
                      <View
                        key={`m-dot-${mIdx}`}
                        style={[
                          fieldExperienceStyles.milestoneDot,
                          mDone && fieldExperienceStyles.milestoneDotDone,
                          mActive && fieldExperienceStyles.milestoneDotActive,
                        ]}
                      >
                        <Text
                          style={[
                            fieldExperienceStyles.milestoneDotText,
                            (mDone || mActive) && fieldExperienceStyles.milestoneDotTextWhite,
                          ]}
                        >
                          {mIdx + 1}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* Waypoint Stepper Scroller: Only Point Number + mm Accuracy + Remark */}
              <FlatList
                horizontal
                data={activityWaypoints}
                keyExtractor={(waypoint, index) => `step-wp-${waypoint.sn}-${index}`}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={fieldExperienceStyles.deckStepperScrollMinimal}
                initialNumToRender={10}
                maxToRenderPerBatch={10}
                windowSize={5}
                removeClippedSubviews
                extraData={{ selectedPointIndex, currentPoint, realStatusMap, isStarting, isPreparing, pointCardWidth }}
                renderItem={({ item: waypoint, index }) => {
                  const isFreshRunStarting = isStarting || isPreparing;
                  const pointStatus = isFreshRunStarting ? "pending" : String(realStatusMap[waypoint.sn]?.status ?? "").toLowerCase();
                  const isDone = !isFreshRunStarting && isTerminalWaypointStatus(pointStatus as WaypointUiStatus);
                  const isActive = index === currentPoint && !isDone;

                  // Recorded accuracy only. A finished point without a measurement
                  // shows its outcome, never an invented number.
                  const accMm = isFreshRunStarting ? null : pointAccuracyMm(realStatusMap[waypoint.sn]);
                  const outcomeTier =
                    pointStatus === "failed" || pointStatus === "aborted" || pointStatus === "stopped"
                      ? { label: "Failed", color: "#DC2626", solidBg: "#DC2626", bg: "#FEF2F2", border: "#C43C34" }
                      : pointStatus === "skipped"
                        ? { label: "Skipped", color: "#64748B", solidBg: "#64748B", bg: "#F1F5F9", border: "#CBD5E1" }
                        : { label: "Done", color: "#148263", solidBg: "#16B980", bg: "#ECFDF5", border: "#148263" };
                  const tier =
                    commandAccuracyTier(accMm) ??
                    (isDone
                      ? outcomeTier
                      : { label: "Pending", color: "#64748B", solidBg: "#64748B", bg: "#F1F5F9", border: "#CBD5E1" });
                  const isSelected = selectedPointIndex === index;
                  const cardNum = index + 1 < 10 ? `WP 0${index + 1}` : `WP ${index + 1}`;

                  return (
                    <TouchableOpacity
                      style={[
                        fieldExperienceStyles.stepCapsuleChip,
                        isActive && fieldExperienceStyles.stepCapsuleChipActive,
                        isSelected && fieldExperienceStyles.stepChipSelected,
                        { width: pointCardWidth },
                      ]}
                      onPress={() => setSelectedPointIndex(isSelected ? null : index)}
                      activeOpacity={0.78}
                    >
                      {/* Top: Point Number + Status Indicator Dot */}
                      <View style={fieldExperienceStyles.stepCardTopMinimal}>
                        <Text style={[fieldExperienceStyles.stepCardWpNum, isActive && { color: "#1475EE" }]}>{cardNum}</Text>
                        <View style={[fieldExperienceStyles.stepCardDotBadge, { backgroundColor: isDone ? "#E8F8F0" : isActive ? "#EEF5FF" : "#F1F5F9" }]}>
                          <Text style={[fieldExperienceStyles.stepCardDotText, { color: isDone ? "#148263" : isActive ? "#1475EE" : "#64748B" }]}>
                            {isDone ? "✓" : isActive ? "●" : "—"}
                          </Text>
                        </View>
                      </View>

                      {/* Sub-Block with Colored Background & White Text */}
                      {!isFreshRunStarting && (isDone || accMm != null) ? (
                        <View style={[fieldExperienceStyles.stepCardSubBlock, { backgroundColor: tier.solidBg }]}>
                          <Text style={fieldExperienceStyles.stepCardSubBlockAcc}>
                            {accMm != null ? `${accMm} mm` : "— mm"}
                          </Text>
                          <Text style={fieldExperienceStyles.stepCardSubBlockRemark}>
                            {tier.label}
                          </Text>
                        </View>
                      ) : (
                        <View style={[fieldExperienceStyles.stepCardSubBlock, fieldExperienceStyles.stepCardSubBlockPending]}>
                          <Text style={fieldExperienceStyles.stepCardSubBlockAccPending}>
                            Ready
                          </Text>
                          <Text style={fieldExperienceStyles.stepCardSubBlockRemarkPending}>
                            Pending
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                }}
              />
            </View>

            {/* COLUMN 2: mission controls OR in-place remote gimbal joystick */}
            <View style={fieldExperienceStyles.deckColRightWrap}>
              <View style={fieldExperienceStyles.deckRightBaseCard}>
                <RemoteJoystickDeckCard
                  isRemoteOn={remoteOn}
                  remoteState={remoteState}
                  isDisabling={remotePending && remoteOn}
                  stopLatched={Boolean(stopLatched)}
                  offlinePreview={remoteOfflinePreview}
                  remoteMaxSpeedMps={remoteMaxSpeedMps}
                  groundSpeedMps={telemetry.speed}
                  activeCommand={remoteCommand}
                  onStickCommand={onRemoteStickCommand ?? (() => undefined)}
                  onStickRelease={onRemoteStickRelease ?? (() => undefined)}
                  onCloseRemote={() => {
                    onDisableRemote?.();
                  }}
                >
                  <MissionDeckControls
                    controls={controls}
                    mode={mode ?? "auto"}
                    markingTool={markingTool}
                    laserOn={laserOn}
                    nextLabel={nextLabel}
                    nextFinishesMission={nextFinishesMission}
                    isPreparing={isPreparing}
                    pending={isStopping ? "stop" : pendingAction}
                    notice={deckNotice}
                    remoteVisible={remoteVisible}
                    remoteState={remoteState}
                    remoteEnabled={remoteCanEnable}
                    remoteBlockedHint={remoteBlockedReason}
                    onToggleRemote={onToggleRemote}
                    onPrimary={() => {
                      void (controls.primary === "stop"
                        ? runControl("stop", onStop)
                        : runControl("start", () => {
                            setSelectedPointIndex(null);
                            onStart();
                          }));
                    }}
                    onSecondary={() => {
                      void (controls.secondary === "resume"
                        ? runControl("resume", onResume)
                        : runControl("pause", onPause));
                    }}
                    onSkip={() => {
                      if (skipConfirmOpenRef.current) return;
                      skipConfirmOpenRef.current = true;
                      Alert.alert("Skip current goal?", "The rover will skip the current goal if its safety checks allow it.", [
                        { text: "Cancel", style: "cancel", onPress: () => { skipConfirmOpenRef.current = false; } },
                        { text: "Skip goal", style: "destructive", onPress: () => { skipConfirmOpenRef.current = false; void runControl("skip", onSkip); } },
                      ], { onDismiss: () => { skipConfirmOpenRef.current = false; } });
                    }}
                    onNext={() => { void runControl("next", onNext); }}
                    onSetMode={(next) => {
                      void runControl("mode", onSetMode ? () => onSetMode(next) : undefined);
                    }}
                  />
                </RemoteJoystickDeckCard>
              </View>
            </View>

          </Animated.View>
        </Animated.View>
      )}

      {isEditingPoints && isAddPointMode && (
        <View style={fieldExperienceStyles.addPointBanner} pointerEvents="box-none">
          <MaterialCommunityIcons name="map-marker-plus" size={18} color="#60A5FA" />
          <Text style={fieldExperienceStyles.addPointBannerText}>
            Tap anywhere on map to add point
          </Text>
          <TouchableOpacity
            style={fieldExperienceStyles.addPointBannerDone}
            onPress={() => setIsAddPointMode(false)}
            accessibilityRole="button"
            accessibilityLabel="Done adding points"
          >
            <Text style={fieldExperienceStyles.addPointBannerDoneText}>Done</Text>
          </TouchableOpacity>
        </View>
      )}

      {isEditingPoints && isMovePointMode && (
        <View style={fieldExperienceStyles.addPointBanner} pointerEvents="box-none">
          <MaterialCommunityIcons name="cursor-move" size={18} color="#FBBF24" />
          <Text style={fieldExperienceStyles.addPointBannerText}>
            {selectedMoveIndex !== null
              ? `Point #${String(selectedMoveIndex + 1).padStart(2, "0")} selected · Drag it or tap destination`
              : "Drag any point, or tap a point then tap destination"}
          </Text>
          <TouchableOpacity
            style={fieldExperienceStyles.addPointBannerDone}
            onPress={() => {
              setIsMovePointMode(false);
              setSelectedMoveIndex(null);
              setDragPreviewWaypoints(null);
            }}
            accessibilityRole="button"
            accessibilityLabel="Done moving points"
          >
            <Text style={fieldExperienceStyles.addPointBannerDoneText}>Done</Text>
          </TouchableOpacity>
        </View>
      )}

      {isPointsExpanded && (
        <Animated.View
          style={[
            fieldExperienceStyles.pointsPanel,
            {
              width: pointsPanelAnimatedWidth,
              top: 80,
              bottom: 16,
            },
          ]}
        >
          {/* Header without redundant top Edit button */}
          <View style={fieldExperienceStyles.pointsPanelHeader}>
            <View style={fieldExperienceStyles.expandedActivityTitle}>
              <View style={fieldExperienceStyles.expandedActivityIcon}>
                <MaterialCommunityIcons name="map-marker-path" size={21} color="#FFFFFF" />
              </View>
              <View>
                <Text style={fieldExperienceStyles.pointsPanelTitle}>Mission Points Editor</Text>
                <Text style={fieldExperienceStyles.pointsPanelSub}>
                  {isDeleteSelectMode
                    ? `Delete mode: ${selectedDeleteIndices.length} point${selectedDeleteIndices.length === 1 ? "" : "s"} selected`
                    : `${listWaypoints.length} waypoints · Tap Add to edit on map`}
                </Text>
              </View>
            </View>
            {changesSummary ? (
              <View style={fieldExperienceStyles.pointsPanelChangesBadge}>
                <MaterialCommunityIcons name="circle-edit-outline" size={15} color="#D97706" />
                <Text style={fieldExperienceStyles.pointsPanelChangesText} numberOfLines={1}>
                  {changesSummary}
                </Text>
              </View>
            ) : null}
            <View style={fieldExperienceStyles.pointsPanelHeaderActions}>
              <TouchableOpacity
                style={fieldExperienceStyles.pointsPanelClose}
                onPress={() => {
                  if (isDraftDirty) {
                    Alert.alert(
                      "Unsaved changes",
                      "Apply your edits using the APPLY button, or discard them.",
                      [
                        { text: "Keep Editing", style: "cancel" },
                        {
                          text: "Discard",
                          style: "destructive",
                          onPress: () => {
                            editHistory.end();
                            closePointsPanel();
                          },
                        },
                      ]
                    );
                    return;
                  }
                  closePointsPanel();
                }}
                accessibilityRole="button"
                accessibilityLabel="Close mission points editor"
              >
                <MaterialCommunityIcons name="close" size={20} color="#173563" />
              </TouchableOpacity>
            </View>
          </View>

          {/* Main Body Row: Left Vertical Action Rail + Right Full-Height Points List */}
          <View style={fieldExperienceStyles.editorBodyRow}>
            {/* Left Vertical Action Rail: Reverse, Add, Redo, Undo, Delete */}
            <View style={fieldExperienceStyles.verticalActionRail}>
              {/* 1. Reverse */}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.verticalRailBtn,
                  listWaypoints.length < 2 && fieldExperienceStyles.verticalRailBtnDisabled,
                ]}
                onPress={handleReverseDraft}
                disabled={listWaypoints.length < 2 || isApplyingEdit}
                accessibilityRole="button"
                accessibilityLabel="Reverse waypoint sequence"
              >
                <MaterialCommunityIcons
                  name="swap-vertical"
                  size={20}
                  color={listWaypoints.length < 2 ? "#94A3B8" : "#1475EE"}
                />
                <Text
                  style={[
                    fieldExperienceStyles.verticalRailBtnText,
                    listWaypoints.length < 2 && fieldExperienceStyles.verticalRailBtnTextDisabled,
                  ]}
                >
                  Reverse
                </Text>
              </TouchableOpacity>

              {/* 2. Add */}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.verticalRailBtn,
                  fieldExperienceStyles.verticalRailBtnAdd,
                ]}
                onPress={handleStartAddPointMode}
                disabled={isApplyingEdit}
                accessibilityRole="button"
                accessibilityLabel="Add points on map"
              >
                <MaterialCommunityIcons name="plus-circle-outline" size={20} color="#10B981" />
                <Text style={[fieldExperienceStyles.verticalRailBtnText, { color: "#065F46" }]}>
                  Add
                </Text>
              </TouchableOpacity>

              {/* 2a. Laser (Capture Point + Laser ON/OFF submenu) */}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.verticalRailBtn,
                  isLaserMenuOpen
                    ? fieldExperienceStyles.verticalRailBtnLaserOpen
                    : fieldExperienceStyles.verticalRailBtnLaser,
                ]}
                onPress={() => setIsLaserMenuOpen((prev) => !prev)}
                disabled={isApplyingEdit}
                accessibilityRole="button"
                accessibilityLabel="Laser and waypoint capture controls"
                accessibilityState={{ expanded: isLaserMenuOpen }}
              >
                <MaterialCommunityIcons
                  name="laser-pointer"
                  size={20}
                  color={isLaserMenuOpen ? "#FFFFFF" : "#1475EE"}
                />
                <Text
                  style={[
                    fieldExperienceStyles.verticalRailBtnText,
                    isLaserMenuOpen
                      ? fieldExperienceStyles.verticalRailBtnTextLaserOpen
                      : { color: "#1475EE" },
                  ]}
                >
                  Laser
                </Text>
              </TouchableOpacity>

              {/* 2b. Move */}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.verticalRailBtn,
                  isMovePointMode
                    ? fieldExperienceStyles.verticalRailBtnMoveActive
                    : fieldExperienceStyles.verticalRailBtnMove,
                ]}
                onPress={handleStartMovePointMode}
                disabled={isApplyingEdit}
                accessibilityRole="button"
                accessibilityLabel="Move points on map"
              >
                <MaterialCommunityIcons
                  name="cursor-move"
                  size={20}
                  color={isMovePointMode ? "#FFFFFF" : "#D97706"}
                />
                <Text
                  style={[
                    fieldExperienceStyles.verticalRailBtnText,
                    isMovePointMode
                      ? fieldExperienceStyles.verticalRailBtnTextMoveActive
                      : { color: "#92400E" },
                  ]}
                >
                  Move
                </Text>
              </TouchableOpacity>

              {/* 3. Redo */}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.verticalRailBtn,
                  !editHistory.canRedo && fieldExperienceStyles.verticalRailBtnDisabled,
                ]}
                onPress={editHistory.redo}
                disabled={!editHistory.canRedo || isApplyingEdit}
                accessibilityRole="button"
                accessibilityLabel="Redo last change"
              >
                <MaterialCommunityIcons
                  name="redo-variant"
                  size={20}
                  color={!editHistory.canRedo ? "#94A3B8" : "#1475EE"}
                />
                <Text
                  style={[
                    fieldExperienceStyles.verticalRailBtnText,
                    !editHistory.canRedo && fieldExperienceStyles.verticalRailBtnTextDisabled,
                  ]}
                >
                  Redo
                </Text>
              </TouchableOpacity>

              {/* 4. Undo */}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.verticalRailBtn,
                  !editHistory.canUndo && fieldExperienceStyles.verticalRailBtnDisabled,
                ]}
                onPress={editHistory.undo}
                disabled={!editHistory.canUndo || isApplyingEdit}
                accessibilityRole="button"
                accessibilityLabel="Undo last change"
              >
                <MaterialCommunityIcons
                  name="undo-variant"
                  size={20}
                  color={!editHistory.canUndo ? "#94A3B8" : "#1475EE"}
                />
                <Text
                  style={[
                    fieldExperienceStyles.verticalRailBtnText,
                    !editHistory.canUndo && fieldExperienceStyles.verticalRailBtnTextDisabled,
                  ]}
                >
                  Undo
                </Text>
              </TouchableOpacity>

              {/* 5. Delete (Toggles selection mode; clicking again deletes selected points) */}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.verticalRailBtn,
                  isDeleteSelectMode
                    ? fieldExperienceStyles.verticalRailBtnDeleteActive
                    : fieldExperienceStyles.verticalRailBtnDelete,
                ]}
                onPress={handleToggleDeleteMode}
                disabled={isApplyingEdit || listWaypoints.length <= 2}
                accessibilityRole="button"
                accessibilityLabel={
                  isDeleteSelectMode
                    ? `Confirm delete of ${selectedDeleteIndices.length} points`
                    : "Enter delete selection mode"
                }
              >
                <MaterialCommunityIcons
                  name={isDeleteSelectMode ? "trash-can" : "trash-can-outline"}
                  size={20}
                  color={isDeleteSelectMode ? "#FFFFFF" : "#DC2626"}
                />
                <Text
                  style={[
                    fieldExperienceStyles.verticalRailBtnText,
                    isDeleteSelectMode
                      ? fieldExperienceStyles.verticalRailBtnTextDeleteActive
                      : { color: "#DC2626" },
                  ]}
                >
                  {isDeleteSelectMode && selectedDeleteIndices.length > 0 ? "Delete!" : "Delete"}
                </Text>
              </TouchableOpacity>

              {/* 6. Apply Draft (Round Green Button with White Tick) */}
              <TouchableOpacity
                style={[
                  fieldExperienceStyles.verticalRailApplyRoundBtn,
                  (!isDraftDirty || isApplyingEdit) && fieldExperienceStyles.verticalRailApplyRoundBtnDisabled,
                ]}
                onPress={handleApplyEdit}
                disabled={!isDraftDirty || isApplyingEdit}
                accessibilityRole="button"
                accessibilityLabel="Apply changes to rover"
              >
                <MaterialCommunityIcons
                  name="check-bold"
                  size={20}
                  color={!isDraftDirty ? "#A7F3D0" : "#FFFFFF"}
                />
              </TouchableOpacity>
              <Text
                style={[
                  fieldExperienceStyles.verticalRailBtnText,
                  { color: !isDraftDirty ? "#94A3B8" : "#059669", fontWeight: "800", marginTop: -2 },
                ]}
              >
                Apply
              </Text>
            </View>

            {/* Right: Full-Height Points List */}
            <View style={fieldExperienceStyles.fullHeightPointsListWrap}>
              {isLaserMenuOpen && (
                <View style={fieldExperienceStyles.laserMenuPopover}>
                  <View style={fieldExperienceStyles.laserMenuHeader}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <MaterialCommunityIcons name="laser-pointer" size={16} color="#1475EE" />
                      <Text style={fieldExperienceStyles.laserMenuTitle}>Laser &amp; Capture</Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => setIsLaserMenuOpen(false)}
                      accessibilityRole="button"
                      accessibilityLabel="Close laser controls"
                      style={{ padding: 2 }}
                    >
                      <MaterialCommunityIcons name="close" size={16} color="#64748B" />
                    </TouchableOpacity>
                  </View>

                  <View style={fieldExperienceStyles.laserMenuButtonsRow}>
                    <TouchableOpacity
                      style={[
                        fieldExperienceStyles.laserMenuActionBtn,
                        fieldExperienceStyles.laserMenuCaptureBtn,
                        (isCapturingPoint || isMissionActive) && fieldExperienceStyles.disabled,
                      ]}
                      onPress={() => {
                        void handleCapturePointPress();
                      }}
                      disabled={isCapturingPoint || isMissionActive}
                      activeOpacity={0.82}
                      accessibilityRole="button"
                      accessibilityLabel="Capture rover position as waypoint"
                    >
                      {isCapturingPoint ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <MaterialCommunityIcons name="crosshairs-gps" size={18} color="#FFFFFF" />
                      )}
                      <Text style={fieldExperienceStyles.laserMenuCaptureText}>
                        {isCapturingPoint ? "Capturing…" : "Capture"}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        fieldExperienceStyles.laserMenuActionBtn,
                        isManualLaserOn
                          ? fieldExperienceStyles.laserMenuLaserOnBtn
                          : fieldExperienceStyles.laserMenuLaserOffBtn,
                        isLaserToggleBusy && fieldExperienceStyles.disabled,
                      ]}
                      onPress={() => {
                        void handleToggleManualLaser();
                      }}
                      disabled={isLaserToggleBusy}
                      activeOpacity={0.82}
                      accessibilityRole="switch"
                      accessibilityLabel={isManualLaserOn ? "Turn laser off" : "Turn laser on"}
                      accessibilityState={{ checked: isManualLaserOn }}
                    >
                      {isLaserToggleBusy ? (
                        <ActivityIndicator
                          size="small"
                          color={isManualLaserOn ? "#FFFFFF" : "#173563"}
                        />
                      ) : (
                        <MaterialCommunityIcons
                          name="laser-pointer"
                          size={18}
                          color={isManualLaserOn ? "#FFFFFF" : "#173563"}
                        />
                      )}
                      <Text
                        style={[
                          fieldExperienceStyles.laserMenuLaserText,
                          isManualLaserOn && fieldExperienceStyles.laserMenuLaserOnText,
                        ]}
                      >
                        {isManualLaserOn ? "Laser OFF" : "Laser ON"}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
              {/* Delete Mode Selection Banner */}
              {isDeleteSelectMode && (
                <View style={fieldExperienceStyles.deleteSelectBanner}>
                  <MaterialCommunityIcons name="checkbox-marked-circle-outline" size={16} color="#DC2626" />
                  <Text style={fieldExperienceStyles.deleteSelectBannerText}>
                    Tap points to select ·{" "}
                    <Text style={{ fontWeight: "900", color: "#DC2626" }}>
                      {selectedDeleteIndices.length} selected
                    </Text>
                  </Text>
                </View>
              )}

              <FlatList
                style={fieldExperienceStyles.fullHeightPointsScroll}
                contentContainerStyle={fieldExperienceStyles.fullHeightPointsScrollContent}
                data={listWaypoints}
                keyExtractor={(waypoint, index) => `${waypoint.sn}-${index}`}
                showsVerticalScrollIndicator
                initialNumToRender={16}
                maxToRenderPerBatch={16}
                windowSize={5}
                removeClippedSubviews
                extraData={{ isDeleteSelectMode, selectedDeleteIndices, isMovePointMode, selectedMoveIndex }}
                renderItem={({ item: waypoint, index }) => {
                  const isSelectedForDelete = selectedDeleteIndices.includes(index);
                  const isSelectedForMove = isMovePointMode && selectedMoveIndex === index;
                  return (
                    <TouchableOpacity
                      style={[
                        fieldExperienceStyles.pointRow,
                        fieldExperienceStyles.readableExpandedPointRow,
                        isSelectedForDelete && fieldExperienceStyles.pointRowSelectedForDelete,
                        isSelectedForMove && fieldExperienceStyles.pointRowSelectedForMove,
                      ]}
                      onPress={() => {
                        if (isDeleteSelectMode) {
                          handleToggleSelectPointForDelete(index);
                        } else if (isMovePointMode) {
                          setSelectedMoveIndex(index);
                        }
                      }}
                      activeOpacity={isDeleteSelectMode || isMovePointMode ? 0.7 : 1}
                    >
                      {/* Checkbox badge when in delete selection mode */}
                      {isDeleteSelectMode && (
                        <View
                          style={[
                            fieldExperienceStyles.deleteItemCheckbox,
                            isSelectedForDelete && fieldExperienceStyles.deleteItemCheckboxSelected,
                          ]}
                        >
                          <MaterialCommunityIcons
                            name={isSelectedForDelete ? "check" : "minus"}
                            size={14}
                            color={isSelectedForDelete ? "#FFFFFF" : "#CBD5E1"}
                          />
                        </View>
                      )}

                      <View
                        style={[
                          fieldExperienceStyles.pointIcon,
                          fieldExperienceStyles.readableExpandedPointIcon,
                          isSelectedForDelete && { backgroundColor: "#DC2626" },
                        ]}
                      >
                        <Text style={[fieldExperienceStyles.pointIconText, fieldExperienceStyles.readablePointNumber]}>
                          {String(index + 1).padStart(2, "0")}
                        </Text>
                      </View>

                      <View style={[fieldExperienceStyles.pointDetails, fieldExperienceStyles.pointDataCentered]}>
                        <View style={fieldExperienceStyles.pointCoordinatePair}>
                          <View style={fieldExperienceStyles.pointCoordinateItem}>
                            <Text style={[fieldExperienceStyles.pointCoordinateLabel, fieldExperienceStyles.readableCoordinateLabel]}>
                              LAT
                            </Text>
                            <Text style={[fieldExperienceStyles.pointCoordinateValue, fieldExperienceStyles.readableCoordinateValue]}>
                              {commandCoordinate(waypoint.lat)}
                            </Text>
                          </View>
                          <View style={fieldExperienceStyles.pointCoordinateDivider} />
                          <View style={fieldExperienceStyles.pointCoordinateItem}>
                            <Text style={[fieldExperienceStyles.pointCoordinateLabel, fieldExperienceStyles.readableCoordinateLabel]}>
                              LON
                            </Text>
                            <Text style={[fieldExperienceStyles.pointCoordinateValue, fieldExperienceStyles.readableCoordinateValue]}>
                              {commandCoordinate(waypoint.lon)}
                            </Text>
                          </View>
                        </View>
                        <View style={fieldExperienceStyles.pointDistance}>
                          <MaterialCommunityIcons
                            name={index === 0 ? "flag-variant-outline" : "ruler"}
                            size={12}
                            color="#60799D"
                          />
                          <Text style={[fieldExperienceStyles.pointDistanceText, fieldExperienceStyles.readableDistanceText]}>
                            {index === 0
                              ? "Start"
                              : commandDistanceLabel(
                                  commandSegmentDistanceM(listWaypoints[index - 1], waypoint)
                                ).replace(" from previous", "")}
                          </Text>
                        </View>
                      </View>

                      {isSelectedForDelete && (
                        <View style={fieldExperienceStyles.deleteRowBadge}>
                          <Text style={fieldExperienceStyles.deleteRowBadgeText}>TO DELETE</Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                }}
              />
            </View>
          </View>
        </Animated.View>
      )}
      <MissionExportSheet
        visible={isExportSheetOpen}
        onClose={closeExportSheet}
        onExportFile={handleSheetExportFile}
        onExportReport={handleSheetExportReport}
        onClearLogs={handleSheetClearLogs}
        fileDisabled={!hasMissionLoaded || isDemoPoints}
        reportDisabled={!hasMissionLoaded || isDemoPoints || !onExportReport}
        clearBlockedReason={onClearLogs ? (clearLogsBlockedReason ?? null) : "Not available."}
      />
      <SettingsScreen visible={showSettings} onClose={() => setShowSettings(false)} />
    </View>
  );
}

const fieldExperienceStyles = StyleSheet.create({
  host: { ...StyleSheet.absoluteFillObject, zIndex: 21 },
  deckOperatorStopBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#FFFBEB",
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: "#F59E0B",
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  deckOperatorStopTitle: {
    color: "#B45309",
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  deckOperatorStopText: {
    color: "#92400E",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 1,
  },
  deckOperatorStopBtn: {
    backgroundColor: "#D97706",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  deckOperatorStopBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  missionToolSection: { padding: 16, marginBottom: 8, backgroundColor: "#FCFDFF", shadowColor: "#315987", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 10, elevation: 3 }, missionToolHeading: { flexDirection: "row", alignItems: "center", gap: 9, flex: 1 }, missionToolHeadingIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "#EAF3FF" }, missionToolTitle: { color: "#152A50", fontSize: 15, fontWeight: "900" }, toolSectionSub: { color: "#7A8DA8", fontSize: 9, fontWeight: "700", marginTop: 2 }, toolHeaderActions: { flexDirection: "row", alignItems: "center", gap: 7 }, toolSectionHint: { color: "#7183A1", fontSize: 8, fontWeight: "900", letterSpacing: 0.7 }, clearMissionCompact: { height: 32, paddingHorizontal: 10, borderRadius: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: "#FFF5F3", borderWidth: 1, borderColor: "#FFD9D2" }, clearMissionCompactDisabled: { opacity: 0.45, backgroundColor: "#F1F5F9", borderColor: "#E2E8F0" }, clearMissionCompactText: { color: "#D94A42", fontSize: 9, fontWeight: "900" }, clearMissionCompactTextDisabled: { color: "#94A3B8" },
  missionToolGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 12, marginTop: 14 }, missionToolTile: { width: "48.6%", height: 62, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, borderRadius: 16, backgroundColor: "#F7FAFF", borderWidth: 1, borderColor: "#D5E3F5", shadowColor: "#315987", shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.08, shadowRadius: 6, elevation: 3 }, missionToolTilePrimary: { backgroundColor: "#1475EE", borderColor: "#1475EE", shadowColor: "#1475EE", shadowOpacity: 0.28, shadowRadius: 9, elevation: 5 }, missionToolTileDisabled: { backgroundColor: "#F3F6FA", borderColor: "#E0E7F0", shadowOpacity: 0, elevation: 0 }, missionToolTileClear: { backgroundColor: "#FFF7F5", borderColor: "#FFD9D2" }, missionToolTileText: { color: "#315987", fontSize: 13, fontWeight: "900", letterSpacing: 0.1 }, missionToolTileTextDisabled: { color: "#9BAABD" }, missionToolTilePrimaryText: { color: "#FFFFFF", fontSize: 13, fontWeight: "900", letterSpacing: 0.1 }, missionToolTileClearText: { color: "#D94A42", fontSize: 11, fontWeight: "900", letterSpacing: 0.1 },
  uploadMissionOnly: { height: 58, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 11, borderRadius: 14, backgroundColor: "#1475EE", shadowColor: "#1475EE", shadowOpacity: 0.24, shadowRadius: 8, elevation: 3 }, uploadMissionOnlyIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.18)" }, uploadMissionOnlyTitle: { color: "#FFFFFF", fontSize: 13, fontWeight: "900" }, uploadMissionOnlySub: { color: "#DCEBFF", fontSize: 10, fontWeight: "600", marginTop: 2 },
  missionTools: { height: 58, flexDirection: "row", gap: 8, marginBottom: 12 }, missionTool: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, borderRadius: 12, backgroundColor: "#F4F8FE", borderWidth: 1, borderColor: "#DCE8F7" }, missionToolPrimary: { backgroundColor: "#1475EE", borderColor: "#1475EE", shadowColor: "#1475EE", shadowOpacity: 0.22, shadowRadius: 6, elevation: 3 }, missionToolText: { color: "#315987", fontSize: 9, fontWeight: "900" }, missionToolPrimaryText: { color: "#FFFFFF", fontSize: 9, fontWeight: "900" },
  homeHeadingCard: {
    position: "absolute",
    top: 76,
    left: 16,
    height: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingLeft: 4,
    paddingRight: 8,
    borderRadius: 17,
    backgroundColor: "rgba(255,255,255,0.95)",
    borderWidth: 1.5,
    borderColor: "#DCE6F2",
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 4,
    zIndex: 22,
  },
  homeHeadingCardDark: {
    backgroundColor: "rgba(11, 19, 43, 0.92)",
    borderColor: "rgba(255, 255, 255, 0.16)",
    shadowColor: "#000000",
    shadowOpacity: 0.3,
  },
  homeHeadingDial: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#EBF3FE",
    borderWidth: 1,
    borderColor: "#CFE0FC",
    position: "relative",
  },
  homeHeadingDialDark: {
    backgroundColor: "rgba(15, 30, 58, 0.8)",
    borderColor: "rgba(255, 255, 255, 0.16)",
  },
  homeHeadingLabel: { color: "#7183A1", fontSize: 8, fontWeight: "900", letterSpacing: 0.7, marginTop: 1 },
  homeHeadingValue: { color: "#0F2B48", fontSize: 14, fontWeight: "900", letterSpacing: -0.3 },
  homeHeadingValueDark: { color: "#FFFFFF" },
  homeHeadingTextGroup: { justifyContent: "center" },
  homeHeadingSubRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 1 },
  homeHeadingDirBadge: {
    backgroundColor: "#1475EE",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    minWidth: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  homeHeadingDirText: { color: "#FFFFFF", fontSize: 9, fontWeight: "900", letterSpacing: 0.5 },
  pointsPanelChangesBadge: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FEF3C7", borderWidth: 1, borderColor: "#FCD34D", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14, alignSelf: "center" },
  pointsPanelChangesText: { color: "#B45309", fontSize: 11, fontWeight: "800", letterSpacing: 0.2 },
  verticalRailApplyRoundBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#10B981", alignItems: "center", justifyContent: "center", shadowColor: "#059669", shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.25, shadowRadius: 5, elevation: 4, marginTop: 6 },
  verticalRailApplyRoundBtnDisabled: { backgroundColor: "#E2E8F0", shadowOpacity: 0, elevation: 0 },
  floatingApplyWrap: { position: "absolute", top: 80, right: 18, zIndex: 25 },
  floatingApplyButton: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#10B981", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12, elevation: 5, shadowColor: "#065F46", shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.25, shadowRadius: 6 },
  floatingApplyText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800", letterSpacing: 0.5 },
  compactToolHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  compactToolTitleRow: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  compactToolIconWrap: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#EAF3FF" },
  compactToolTitle: { color: "#152A50", fontSize: 14, fontWeight: "900" },
  compactToolSubtitle: { color: "#7A8DA8", fontSize: 10, fontWeight: "600", marginTop: 2 },
  compactToolStatusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  compactToolStatusText: { fontSize: 10, fontWeight: "900", letterSpacing: 0.5 },
  homeStatusGroup: { flexDirection: "row", alignItems: "center", gap: 12, marginLeft: 28, marginRight: 0 },
  homeStatusBlock: { minWidth: 114, height: 42, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 13, borderRadius: 13, borderWidth: 1, shadowColor: "#173563", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 5, elevation: 2 }, homeStatusBlockFirst: {}, homeStatusBlockDark: {},
  homeStatusIconCircle: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", transform: [{ scale: 1.08 }], shadowColor: "#173563", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.12, shadowRadius: 3, elevation: 2 }, homeStatusIconGood: { backgroundColor: "#16B980" }, homeStatusIconAlert: { backgroundColor: "#F08A24" }, homeStatusIconInfo: { backgroundColor: "#1475EE" },
  homeWatchSummary: { minWidth: 118, height: 42, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 10, borderRadius: 14, borderWidth: 1 }, homeWatchSummaryGood: { backgroundColor: "#E9F9F1", borderColor: "#CBEFDD" }, homeWatchSummaryGoodDark: { backgroundColor: "#123C3D", borderColor: "#236363" }, homeWatchSummaryAlert: { backgroundColor: "#FFF1DF", borderColor: "#FFD5A3" }, homeWatchSummaryAlertDark: { backgroundColor: "#4B321C", borderColor: "#82562B" },
  homeWatchSummaryTitle: { color: "#536D97", fontSize: 8, fontWeight: "900", letterSpacing: 0.55 }, homeWatchSummaryTitleDark: { color: "#C9D9EF" }, homeWatchSummaryValue: { color: "#173563", fontSize: 10, fontWeight: "900", marginTop: 2 }, homeWatchSummaryValueDark: { color: "#F8FAFC" },
  homeWatchBadgeGood: { backgroundColor: "#FFFFFF", borderColor: "#DCE9E3" }, homeWatchBadgeGoodDark: { backgroundColor: "#16383D", borderColor: "#28565B" },
  homeWatchBadgeAlert: { backgroundColor: "#FFF8F0", borderColor: "#FFDEB8" }, homeWatchBadgeAlertDark: { backgroundColor: "#4B321C", borderColor: "#82562B" },
  homeWatchBadgeInfo: { backgroundColor: "#F7FAFF", borderColor: "#D8E6FA" }, homeWatchBadgeInfoDark: { backgroundColor: "#19375F", borderColor: "#315A90" },
  homeStatusHeading: { flexDirection: "row", alignItems: "center" }, homeStatusDot: { display: "none" },
  homeStatusLabelText: { color: "#173563", fontSize: 10, fontWeight: "900", letterSpacing: -0.1 }, homeStatusLabelTextDark: { color: "#F8FAFC" },
  homeStatusValue: { color: "#7183A1", fontSize: 10, fontWeight: "800", marginTop: 2, maxWidth: 86 }, homeStatusValueDark: { color: "#A9BFDE" }, homeStatusValueGood: { color: "#148263" }, homeStatusValueGoodDark: { color: "#64E0B1" }, homeStatusValueAlert: { color: "#C86412" }, homeStatusValueAlertDark: { color: "#FFC077" }, homeStatusValueInfo: { color: "#176BD1" }, homeStatusValueInfoDark: { color: "#86BEFF" },
  homeSignalsClean: { gap: 10, marginLeft: 22, padding: 0, backgroundColor: "transparent", borderWidth: 0 },
  homeSignalClean: { width: 92, minWidth: 92, height: 48, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 12, backgroundColor: "#FFFFFF", borderColor: "#DDE8F7", shadowColor: "#163A6B", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 5, elevation: 2 },
  homeSignalIcon: { width: 28, height: 28, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  homeSignalIconLink: { backgroundColor: "#E7F8F0" }, homeSignalIconRtk: { backgroundColor: "#EAF3FF" }, homeSignalIconBattery: { backgroundColor: "#EAF3FF" }, homeSignalIconSatellite: { backgroundColor: "#EAF3FF" }, homeSignalIconMode: { backgroundColor: "#EAF3FF" },
  homeSignalLink: { borderLeftWidth: 3, borderLeftColor: "#16B980" }, homeSignalRtk: { borderLeftWidth: 3, borderLeftColor: "#1475EE" }, homeSignalBattery: { borderLeftWidth: 3, borderLeftColor: "#3B82F6" }, homeSignalSatellite: { borderLeftWidth: 3, borderLeftColor: "#0D8DB5" }, homeSignalMode: { borderLeftWidth: 3, borderLeftColor: "#7956D9" },
  homeHeader: { position: "absolute", top: 0, left: 0, right: 0, height: 64, backgroundColor: "rgba(250,252,255,0.99)", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: "#D9E3F0", zIndex: 23, shadowColor: "#10244B", shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.1, shadowRadius: 10, elevation: 6 }, homeHeaderDark: { backgroundColor: "#10244B", borderBottomColor: "#29446F" }, homeBrand: { flexDirection: "row", alignItems: "center", gap: 10, minWidth: 182 }, homeBrandIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "#1475EE", shadowColor: "#1475EE", shadowOpacity: 0.25, shadowRadius: 8, elevation: 4 }, homeBrandTitle: { color: "#10244B", fontSize: 19, fontWeight: "900", letterSpacing: -0.45 }, homeBrandTitleDark: { color: "#F8FAFC" }, homeSignals: { flexDirection: "row", alignItems: "center", gap: 8, marginLeft: 18, padding: 4, borderRadius: 15, backgroundColor: "#EDF3FB", borderWidth: 1, borderColor: "#E1EAF5" }, homeSignalsDark: { backgroundColor: "#0C1C3B", borderColor: "#29446F" }, homeSignal: { minWidth: 76, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 7, borderRadius: 10, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E1EAF5" }, homeSignalDark: { backgroundColor: "#173563", borderColor: "#29446F" }, homeSignalTitle: { color: "#486384", fontSize: 9, fontWeight: "900", letterSpacing: 0.35, textTransform: "uppercase" }, homeSignalTitleDark: { color: "#D8E6FA" }, homeSignalSub: { color: "#122750", fontSize: 10, fontWeight: "800", marginTop: 2, maxWidth: 64 }, homeSignalSubDark: { color: "#B6C6DF" }, homeDivider: { display: "none" }, homeDividerDark: { backgroundColor: "#36537B" }, homeControls: { flexDirection: "row", alignItems: "center", gap: 8, marginLeft: "auto", paddingLeft: 12, borderLeftWidth: 1, borderLeftColor: "#D9E3F0" }, homeControlsDark: { borderLeftColor: "#29446F" }, homeControl: { height: 38, borderRadius: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 11, borderWidth: 1 }, homeThemeButton: { backgroundColor: "#1475EE", borderColor: "#1475EE", shadowColor: "#1475EE", shadowOpacity: 0.24, shadowRadius: 7, elevation: 3 }, homeThemeButtonDark: { backgroundColor: "#2A83F2", borderColor: "#4C9AF5" }, homeSettingsButton: { backgroundColor: "#F4F8FE", borderColor: "#D3E2FB" }, homeControlDark: { backgroundColor: "#173563", borderColor: "#29446F" }, homeControlLabel: { color: "#FFFFFF", fontSize: 9, fontWeight: "900", letterSpacing: 0.55 }, homeSettingsLabel: { color: "#173563", fontSize: 9, fontWeight: "900", letterSpacing: 0.45 }, homeSettingsLabelDark: { color: "#F8FAFC" },
  homeRemoteButton: { backgroundColor: "#F4F8FE", borderColor: "#D3E2FB" },
  homeRemoteButtonOn: { backgroundColor: "#ECFDF5", borderColor: "#10B981" },
  homeRemoteButtonBusy: { backgroundColor: "#FFF7ED", borderColor: "#F59E0B" },
  homeRemoteLabel: { color: "#173563", fontSize: 9, fontWeight: "900", letterSpacing: 0.45 },
  homeRemoteLabelOn: { color: "#047857" },
  overview: { position: "absolute", top: 64, right: 0, bottom: 0, width: 410, padding: 16, overflow: "hidden", backgroundColor: "rgba(250,252,255,0.98)", borderLeftWidth: 1, borderLeftColor: "#D9E3F0", zIndex: 22 }, overviewContent: { padding: 18, paddingBottom: 34 },
  railHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }, eyebrow: { color: "#6681AD", fontSize: 10, letterSpacing: 1.2, fontWeight: "800" }, missionTitle: { color: "#10244B", fontSize: 30, lineHeight: 36, fontWeight: "800", marginTop: 2, maxWidth: 215 }, liveBadge: { flexDirection: "row", alignItems: "center", gap: 7, backgroundColor: "#E6F8F1", paddingHorizontal: 11, paddingVertical: 8, borderRadius: 20 }, dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#16B980" }, liveText: { color: "#1B5360", fontSize: 11, fontWeight: "800" },
  routeMeta: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10, marginTop: 8, paddingBottom: 7 }, meta: { flexDirection: "row", alignItems: "center", gap: 4 }, metaText: { color: "#526B93", fontSize: 11, fontWeight: "700" },
  homePredictedPill: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#F0F9FF", borderWidth: 1, borderColor: "#BAE6FD", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  homePredictedText: { color: "#0369A1", fontSize: 13.5, fontWeight: "800", fontVariant: ["tabular-nums"] }, tabs: { height: 42, backgroundColor: "#EAF0F8", borderRadius: 11, padding: 3, flexDirection: "row", marginBottom: 12 }, tab: { flex: 1, justifyContent: "center", alignItems: "center", borderRadius: 8 }, tabActive: { backgroundColor: "#1475EE" }, tabText: { color: "#426189", fontSize: 12, fontWeight: "800" }, tabActiveText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  card: { borderWidth: 1, borderColor: "#DDE7F3", borderRadius: 15, padding: 13, marginTop: 8 }, missionActivityCard: { flex: 1, minHeight: 0, padding: 14, overflow: "hidden", backgroundColor: "#FCFDFF", shadowColor: "#315987", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 10, elevation: 3 }, cardHeading: { flexDirection: "row", alignItems: "center", gap: 7 }, cardTitle: { color: "#152A50", fontWeight: "800", fontSize: 15, flex: 1 },
  liveNow: { color: "#13A978", fontSize: 10, fontWeight: "900", letterSpacing: 0.6 }, telemetryRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 12 }, telemetry: { width: "24%", alignItems: "center" }, telemetryValue: { color: "#1A3159", fontWeight: "800", fontSize: 11, marginTop: 5, maxWidth: 78 }, telemetryLabel: { color: "#7183A1", fontSize: 9, marginTop: 2 },
  activityHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, activityTitleGroup: { flexDirection: "row", alignItems: "center", gap: 10 }, activityTitle: { color: "#10244B", fontSize: 16, fontWeight: "900" }, activityTitleIcon: { width: 40, height: 40, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "#1475EE", shadowColor: "#1475EE", shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.2, shadowRadius: 7, elevation: 3 }, activityHeaderActions: { flexDirection: "row", alignItems: "center", gap: 6 }, activityStateBadge: { minWidth: 58, height: 28, paddingHorizontal: 9, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderWidth: 1 }, activityStateLive: { backgroundColor: "#E9F9F2", borderColor: "#C8EEDD" }, activityStateDemo: { backgroundColor: "#FFF5DF", borderColor: "#FFE1A8" }, activityStateDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#16B980" }, activityStateDotDemo: { backgroundColor: "#E89A24" }, activityStateText: { color: "#148263", fontSize: 9, fontWeight: "900", letterSpacing: 0.6 }, activityStateTextDemo: { color: "#B66A06" }, editAllButton: { height: 30, paddingHorizontal: 9, borderRadius: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: "#EEF5FF", borderWidth: 1, borderColor: "#D2E4FB" }, editAllButtonActive: { backgroundColor: "#1475EE", borderColor: "#1475EE" }, editAllText: { color: "#1475EE", fontSize: 8, fontWeight: "900" }, editAllTextActive: { color: "#FFFFFF" },
  activitySummary: { height: 40, flexDirection: "row", alignItems: "center", marginTop: 10, paddingHorizontal: 11, borderRadius: 12, backgroundColor: "#F5F8FC", borderWidth: 1, borderColor: "#E0E9F4" }, activitySummaryItem: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }, activitySummaryValue: { color: "#36567F", fontSize: 10, fontWeight: "900" }, activitySummaryDivider: { width: 1, height: 20, backgroundColor: "#D8E3EF" },
  activityListHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10, marginBottom: 6, paddingHorizontal: 2 }, activityListTitle: { color: "#48678F", fontSize: 9, fontWeight: "900", letterSpacing: 0.95 },
  activityPointList: { flex: 1, minHeight: 104, borderRadius: 14, borderWidth: 1, borderColor: "#E1E9F3", backgroundColor: "#F7F9FC" }, activityPointListContent: { padding: 6, gap: 5 }, activityPointRow: { minHeight: 86, flexDirection: "row", alignItems: "stretch", gap: 7, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: "#E5EBF2", backgroundColor: "#FFFFFF" }, activityPointRail: { width: 27, alignItems: "center" }, activityPointIndex: { width: 27, height: 27, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#F1F6FD", borderWidth: 1, borderColor: "#BFD7F5" }, activityPointIndexText: { color: "#1475EE", fontSize: 8, fontWeight: "900" }, activityPointConnector: { width: 1, flex: 1, minHeight: 32, marginTop: 4, backgroundColor: "#D6E2F0" }, activityPointDetails: { flex: 1, minWidth: 0 }, activityPointTopline: { minHeight: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4 }, activityPointTitle: { color: "#203B62", fontSize: 10, fontWeight: "900" }, activityDistanceBadge: { maxWidth: 76, minHeight: 19, paddingHorizontal: 6, borderRadius: 7, flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#F1F5FA" }, activityPointDistanceText: { color: "#60799D", fontSize: 7, fontWeight: "800", flexShrink: 1 }, activityCoordinates: { flexDirection: "row", alignItems: "center", marginTop: 5, paddingVertical: 4 }, activityCoordinateBlock: { flex: 1, minWidth: 0 }, activityCoordinateLabel: { color: "#94A2B5", fontSize: 6, fontWeight: "900", letterSpacing: 0.45 }, activityCoordinateValue: { color: "#456184", fontSize: 9, fontWeight: "800", marginTop: 2 }, activityCoordinateDivider: { width: 1, height: 20, marginHorizontal: 5, backgroundColor: "#E1E7EF" }, activityPointActions: { width: 44, gap: 4 }, activityPointAction: { flex: 1, minHeight: 34, borderRadius: 9, alignItems: "center", justifyContent: "center", gap: 1, backgroundColor: "#F2F7FD", borderWidth: 1, borderColor: "#DDE9F8" }, activityPointDelete: { backgroundColor: "#FFF8F7", borderColor: "#F7DFDB" }, activityPointActionText: { color: "#2878D8", fontSize: 7, fontWeight: "900" }, activityPointDeleteText: { color: "#CA554D", fontSize: 7, fontWeight: "900" },
  activityPointIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", alignSelf: "center", backgroundColor: "#1475EE" }, activityPointIconText: { color: "#FFFFFF", fontSize: 9, fontWeight: "900" }, activityPointSequence: { color: "#203B62", fontSize: 11, fontWeight: "900" }, activityCoordinateLine: { color: "#60799D", fontSize: 8, fontWeight: "800", lineHeight: 16 }, activityCoordinatePair: { flexDirection: "row", alignItems: "center" }, activityCoordinateItem: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 }, activityPointDistanceBottom: { alignSelf: "flex-start", marginTop: 5 },
  expandPointsButton: { minHeight: 52, paddingHorizontal: 10, borderRadius: 14, backgroundColor: "#1475EE", flexDirection: "row", alignItems: "center", gap: 9, shadowColor: "#1475EE", shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.3, shadowRadius: 10, elevation: 6 }, expandPointsIcon: { width: 34, height: 34, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.18)", borderWidth: 1, borderColor: "rgba(255,255,255,0.24)" }, expandPointsText: { flex: 1, color: "#FFFFFF", fontSize: 12, fontWeight: "900", letterSpacing: 0.2 }, disabled: { opacity: 0.45 },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 9 }, actionButtonHalf: { flex: 1, marginTop: 0 },
  pointsPanel: { position: "absolute", right: 16, bottom: 16, zIndex: 26, borderRadius: 20, overflow: "hidden", backgroundColor: "rgba(250,252,255,0.99)", borderWidth: 1, borderColor: "#D8E5F5", shadowColor: "#10244B", shadowOffset: { width: -7, height: 5 }, shadowOpacity: 0.22, shadowRadius: 22, elevation: 14 },
  editorBodyRow: { flex: 1, flexDirection: "row", gap: 12, padding: 12 },
  verticalActionRail: { width: 68, gap: 6, alignItems: "center" },
  verticalRailBtn: { width: 64, height: 46, borderRadius: 10, backgroundColor: "#F1F5FB", borderWidth: 1, borderColor: "#DDE8F6", alignItems: "center", justifyContent: "center", gap: 2 },
  verticalRailBtnDisabled: { opacity: 0.4 },
  verticalRailBtnAdd: { backgroundColor: "#ECFDF5", borderColor: "#A7F3D0" },
  verticalRailBtnLaser: { backgroundColor: "#EFF6FF", borderColor: "#BFDBFE" },
  verticalRailBtnLaserOpen: { backgroundColor: "#1475EE", borderColor: "#1D4ED8" },
  verticalRailBtnTextLaserOpen: { color: "#FFFFFF" },
  laserMenuPopover: {
    marginBottom: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: "#93C5FD",
    shadowColor: "#10244B",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 5,
    gap: 8,
  },
  laserMenuHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  laserMenuTitle: {
    color: "#10244B",
    fontSize: 12,
    fontWeight: "800",
  },
  laserMenuButtonsRow: {
    flexDirection: "row",
    gap: 8,
  },
  laserMenuActionBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderWidth: 1,
  },
  laserMenuCaptureBtn: {
    backgroundColor: "#1475EE",
    borderColor: "#1D4ED8",
  },
  laserMenuCaptureText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
  laserMenuLaserOffBtn: {
    backgroundColor: "#F8FAFC",
    borderColor: "#CBD5E1",
  },
  laserMenuLaserOnBtn: {
    backgroundColor: "#F59E0B",
    borderColor: "#D97706",
  },
  laserMenuLaserText: {
    color: "#173563",
    fontSize: 12,
    fontWeight: "800",
  },
  laserMenuLaserOnText: {
    color: "#FFFFFF",
  },
  verticalRailBtnMove: { backgroundColor: "#FFFBEB", borderColor: "#FDE68A" },
  verticalRailBtnMoveActive: { backgroundColor: "#D97706", borderColor: "#B45309" },
  verticalRailBtnDelete: { backgroundColor: "#FEF2F2", borderColor: "#FECACA" },
  verticalRailBtnDeleteActive: { backgroundColor: "#DC2626", borderColor: "#B91C1C" },
  verticalRailBtnText: { fontSize: 9, fontWeight: "700", color: "#1E293B" },
  verticalRailBtnTextDisabled: { color: "#94A3B8" },
  verticalRailBtnTextMoveActive: { color: "#FFFFFF" },
  verticalRailBtnTextDeleteActive: { color: "#FFFFFF" },
  fullHeightPointsListWrap: { flex: 1 },
  deleteSelectBanner: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FECACA", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, marginBottom: 8 },
  deleteSelectBannerText: { color: "#991B1B", fontSize: 11, fontWeight: "600" },
  fullHeightPointsScroll: { flex: 1 },
  fullHeightPointsScrollContent: { paddingBottom: 24, gap: 6 },
  pointRowSelectedForDelete: { backgroundColor: "#FEF2F2", borderColor: "#DC2626", borderWidth: 1.5 },
  pointRowSelectedForMove: { backgroundColor: "#FFFBEB", borderColor: "#D97706", borderWidth: 1.5 },
  deleteItemCheckbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: "#CBD5E1", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", marginRight: 8 },
  deleteItemCheckboxSelected: { backgroundColor: "#DC2626", borderColor: "#DC2626" },
  deleteRowBadge: { backgroundColor: "#FEE2E2", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, alignSelf: "center", marginLeft: 8 },
  deleteRowBadgeText: { color: "#DC2626", fontSize: 9, fontWeight: "900", letterSpacing: 0.5 },
  pointsPanelHeader: { minHeight: 66, paddingHorizontal: 14, paddingVertical: 11, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "#E0EAF6", backgroundColor: "#F6FAFF" }, expandedActivityTitle: { flexDirection: "row", alignItems: "center", gap: 9 }, expandedActivityIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "#1475EE" }, pointsPanelHeaderActions: { flexDirection: "row", alignItems: "center", gap: 7 }, pointsPanelTitle: { color: "#142B54", fontSize: 15, fontWeight: "900" }, pointsPanelSub: { color: "#7084A2", fontSize: 9, fontWeight: "700", marginTop: 3 }, pointsPanelClose: { width: 36, height: 36, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: "#E8F1FF" }, pointsPanelList: { padding: 9, gap: 7, flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start" }, pointRow: { minHeight: 98, flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 9, borderRadius: 12, borderWidth: 1, borderColor: "#E5EBF2", backgroundColor: "#FFFFFF" }, pointIndex: { width: 29, height: 29, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "#F1F6FD", borderWidth: 1, borderColor: "#BFD7F5" }, pointIndexText: { color: "#1475EE", fontSize: 9, fontWeight: "900" }, pointDetails: { flex: 1, minWidth: 0 }, pointTitle: { color: "#203B62", fontSize: 11, fontWeight: "900", marginBottom: 3 }, pointCoordinate: { color: "#60799D", fontSize: 8, fontWeight: "800", lineHeight: 15 }, pointCoordinatePair: { flexDirection: "row", alignItems: "center" }, pointCoordinateItem: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 }, pointCoordinateLabel: { color: "#94A2B5", fontSize: 7, fontWeight: "900" }, pointCoordinateValue: { color: "#456184", fontSize: 9, fontWeight: "800", marginTop: 0 }, pointCoordinateDivider: { width: 1, height: 18, marginHorizontal: 6, backgroundColor: "#E1E7EF" }, pointDistance: { alignSelf: "flex-start", minHeight: 20, paddingHorizontal: 6, borderRadius: 7, flexDirection: "row", alignItems: "center", gap: 4, marginTop: 5, backgroundColor: "#F1F5FA" }, pointDistanceText: { color: "#60799D", fontSize: 7, fontWeight: "800", flexShrink: 1 }, pointActions: { width: 48, gap: 5 }, pointAction: { minHeight: 34, borderRadius: 9, alignItems: "center", justifyContent: "center", gap: 1, backgroundColor: "#F2F7FD", borderWidth: 1, borderColor: "#DDE9F8" }, pointActionText: { color: "#2878D8", fontSize: 6, fontWeight: "900" }, pointDeleteAction: { backgroundColor: "#FFF8F7", borderColor: "#F7DFDB" }, pointDeleteText: { color: "#CA554D", fontSize: 6, fontWeight: "900" }, previewAction: { backgroundColor: "#F4F6F9", borderColor: "#E1E6ED" }, previewActionText: { color: "#8EA0B8" },
  pointIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", alignSelf: "center", backgroundColor: "#1475EE" }, pointIconText: { color: "#FFFFFF", fontSize: 10, fontWeight: "900" }, pointTopline: { minHeight: 22, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 5 }, pointSequence: { color: "#203B62", fontSize: 12, fontWeight: "900" }, pointDistanceTop: { marginTop: 0 },
  readableHomePointRow: { minHeight: 62, paddingVertical: 6, alignItems: "center" }, readableHomePointIcon: { width: 32, height: 32, borderRadius: 16 }, readableExpandedPointRow: { minHeight: 96, paddingVertical: 9, alignItems: "center" }, readableExpandedPointIcon: { width: 36, height: 36, borderRadius: 18 }, readablePointNumber: { fontSize: 10 }, readableCoordinateLabel: { fontSize: 7, letterSpacing: 0.45 }, readableCoordinateValue: { fontSize: 9, marginTop: 0 }, readableDistanceText: { fontSize: 8 }, readableActionText: { fontSize: 8 }, pointDataCentered: { justifyContent: "center" },
  activityScreen: { ...StyleSheet.absoluteFillObject, backgroundColor: "transparent", zIndex: 24 },
  deckTopbar: { position: "absolute", top: 18, left: 20, right: 20, height: 64, borderRadius: 8, backgroundColor: "rgba(250,252,255,0.99)", paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: "#D9E3F0", shadowColor: "#10244B", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.12, shadowRadius: 14, elevation: 8, zIndex: 35 },
  topHudLeftGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  topHudBrandWrap: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 9,
    backgroundColor: "#F4F8FE",
    borderWidth: 1,
    borderColor: "#D3E2FB",
    borderRadius: 6,
  },
  topHudBrandIcon: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: "#1475EE",
    alignItems: "center",
    justifyContent: "center",
  },
  topHudBrandWrapActive: {
    backgroundColor: "#EEF5FF",
    borderColor: "#1475EE",
  },
  topHudBrandIconActive: {
    backgroundColor: "#0B162C",
  },
  topHudCompactPill: {
    paddingHorizontal: 4,
    paddingVertical: 1.5,
    borderRadius: 3,
    backgroundColor: "#EEF5FF",
    borderWidth: 1,
    borderColor: "#D2E4FB",
    marginLeft: 2,
  },
  topHudCompactPillText: {
    fontSize: 8.5,
    color: "#1475EE",
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  topHudAreaBadge: {},
  topHudPointsBadge: {},
  topHudRightGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  topHudDetailsBtn: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    backgroundColor: "#F4F8FE",
    borderWidth: 1,
    borderColor: "#D3E2FB",
    borderRadius: 6,
  },
  topHudDetailsBtnActive: {
    backgroundColor: "#1475EE",
    borderColor: "#1475EE",
  },
  topHudDetailsText: {
    fontSize: 11,
    color: "#1475EE",
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  topHudDetailsTextActive: {
    color: "#FFFFFF",
  },
  compactPanelLeft: {
    position: "absolute",
    top: 86,
    left: 20,
    width: 350,
    backgroundColor: "rgba(255, 255, 255, 0.98)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    padding: 12,
    shadowColor: "#0B1C3B",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 12,
    zIndex: 50,
  },
  compactPanelRight: {
    position: "absolute",
    top: 86,
    right: 20,
    width: 380,
    backgroundColor: "rgba(255, 255, 255, 0.98)",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    padding: 12,
    shadowColor: "#0B1C3B",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 12,
    zIndex: 50,
  },
  compactPanelHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
    marginBottom: 8,
  },
  compactHeaderTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  compactHeaderBadgeLive: {
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: "#1475EE",
  },
  compactHeaderBadgeText: {
    color: "#FFFFFF",
    fontSize: 8.5,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  compactPanelTitle: {
    color: "#1E293B",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  compactFeaturedCard: {
    backgroundColor: "#F0F7FF",
    borderWidth: 1,
    borderColor: "#BAE6FD",
    borderRadius: 8,
    padding: 8,
    marginBottom: 8,
  },
  compactCardLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 2,
  },
  compactCardLabel: {
    color: "#0369A1",
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  compactPillGreen: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
    backgroundColor: "#DCFCE7",
  },
  compactPillGreenText: {
    color: "#15803D",
    fontSize: 8,
    fontWeight: "800",
  },
  compactBigVal: {
    color: "#0284C7",
    fontSize: 18,
    fontWeight: "900",
  },
  compact2x2Grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 8,
  },
  compactGridCell: {
    width: "48.8%",
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 6,
    padding: 6,
  },
  compactCellLabel: {
    color: "#64748B",
    fontSize: 8,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  compactCellVal: {
    color: "#0F172A",
    fontSize: 12,
    fontWeight: "800",
    marginTop: 2,
  },
  compactCellSub: {
    color: "#94A3B8",
    fontSize: 7.5,
    fontWeight: "600",
    marginTop: 1,
  },
  compactFooterRow: {
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
  compactFooterText: {
    color: "#64748B",
    fontSize: 9,
    fontWeight: "600",
  },
  topHudLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  topHudBrandText: {
    color: "#10244B",
    fontSize: 12,
    fontWeight: "500",
    letterSpacing: 0.5,
  },
  topHudRtkPill: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#DDE7F3",
  },
  topHudRtkText: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  topHudSensorsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  topHudSensorBadge: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#DDE7F3",
    borderRadius: 6,
  },
  topHudBatteryBadge: {},
  topHudDynamicsBadge: {},
  topHudSensorVal: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  topHudPredictedBadge: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    backgroundColor: "#F0F9FF",
    borderWidth: 1.5,
    borderColor: "#BAE6FD",
    borderRadius: 8,
  },
  topHudPredictedVal: {
    fontSize: 14,
    fontWeight: "800",
    color: "#0369A1",
    fontVariant: ["tabular-nums"],
  },
  topHudTimerBadge: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 13,
    borderWidth: 1.5,
    borderRadius: 8,
  },
  topHudTimerBadgeRunning: {
    backgroundColor: "#ECFDF5",
    borderColor: "#16B980",
  },
  topHudTimerBadgePaused: {
    backgroundColor: "#FFFBEB",
    borderColor: "#F59E0B",
  },
  topHudTimerBadgeDone: {
    backgroundColor: "#F1F5F9",
    borderColor: "#CBD5E1",
  },
  topHudTimerDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  topHudTimerVal: {
    fontSize: 15,
    fontWeight: "900",
    letterSpacing: 0.4,
    fontVariant: ["tabular-nums"],
  },
  topHudBatterySegmentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    marginRight: 2,
  },
  topHudBatterySeg: {
    width: 5,
    height: 12,
    borderRadius: 1.5,
  },
  topHudUnitToggleHint: {
    fontSize: 10,
    color: "#7183A1",
    marginHorizontal: 2,
    fontWeight: "500",
  },
  topHudCenterGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  topHudDistOdometer: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#DDE7F3",
    borderRadius: 6,
    paddingHorizontal: 6,
    gap: 8,
  },
  topHudDistSegment: {
    alignItems: "center",
    paddingHorizontal: 6,
  },
  topHudDistLabel: {
    fontSize: 9,
    color: "#536D97",
    fontWeight: "400",
    letterSpacing: 0.5,
  },
  topHudDistVal: {
    fontSize: 12.5,
    color: "#10244B",
    fontWeight: "500",
  },
  topHudDistSep: {
    width: 1,
    height: 20,
    backgroundColor: "#D8E3EF",
  },
  topHudModeBadgePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: "#EEF5FF",
    borderWidth: 1,
    borderColor: "#D2E4FB",
  },
  topHudModeBadgeText: {
    fontSize: 9,
    color: "#1475EE",
    fontWeight: "500",
  },
  topHudTargetCapsule: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    backgroundColor: "#EEF5FF",
    borderWidth: 1,
    borderColor: "#D2E4FB",
  },
  topHudTargetText: {
    fontSize: 11.5,
    color: "#1475EE",
    fontWeight: "500",
  },
  deckCloseBtn: {
    width: 40,
    height: 44,
    borderRadius: 6,
    backgroundColor: "#F4F8FE",
    borderWidth: 1,
    borderColor: "#D3E2FB",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 4,
  },

  /* Interactive Top HUD Modal / Popover */
  hudModalOverlay: {
    position: "absolute",
    top: 90,
    left: 20,
    right: 20,
    alignItems: "center",
    zIndex: 50,
  },
  hudModalCard: {
    width: 520,
    maxWidth: "92%",
    backgroundColor: "#FFFFFF",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    padding: 14,
    shadowColor: "#0B1C3B",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 18,
    elevation: 12,
  },
  hudModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
    marginBottom: 10,
  },
  hudModalHeaderTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  hudModalHeaderTitle: {
    color: "#0F172A",
    fontSize: 12,
    fontWeight: "500",
    letterSpacing: 0.5,
  },
  hudModalGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 10,
  },
  hudModalGridItem: {
    width: "48%",
    backgroundColor: "#F8FAFC",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    padding: 8,
  },
  hudModalGridLabel: {
    color: "#64748B",
    fontSize: 9,
    fontWeight: "400",
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  hudModalGridVal: {
    color: "#0F172A",
    fontSize: 11.5,
    fontWeight: "500",
  },

  floatingMapCallout: { position: "absolute", bottom: 236, alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: "rgba(255,255,255,0.98)", borderWidth: 1, borderColor: "#CBD5E1", shadowColor: "#0B1C3B", shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.16, shadowRadius: 14, elevation: 8, zIndex: 25 },
  floatingCalloutIcon: { width: 24, height: 24, borderRadius: 6, backgroundColor: "#EAF3FF", alignItems: "center", justifyContent: "center" },
  floatingCalloutTitle: { color: "#0F172A", fontSize: 11.5, fontWeight: "600" },
  floatingCalloutSub: { color: "#1475EE", fontSize: 11, fontWeight: "600" },
  floatingCalloutBadge: { backgroundColor: "#1475EE", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, marginLeft: 4 },
  floatingCalloutBadgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "500" },

  /* Bottom Operations Deck (3-Section Zero-Gap Layout) */
  bottomDeckContainer: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 16,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 12,
    zIndex: 30,
  },

  colEyebrowMinimal: {
    color: "#64748B",
    fontSize: 11,
    fontWeight: "500",
  },

  /* Middle Column: Route Progress & Waypoint Stepper (Height: 216px with 124px tall points cards) */
  deckColMiddleCard: {
    flex: 1,
    height: 216,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#DDE7F3",
    borderRadius: 8,
    padding: 12,
    justifyContent: "space-between",
    shadowColor: "#10244B",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 14,
    elevation: 8,
    overflow: "visible",
  },
  progressHeaderRowMinimal: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  progressHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  progressWpStatusText: {
    color: "#10244B",
    fontSize: 13,
    fontWeight: "500",
  },
  progressPercentBadgeMinimal: {
    backgroundColor: "#EEF5FF",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#D2E4FB",
  },
  progressPercentBadgeTextMinimal: {
    color: "#1475EE",
    fontSize: 12,
    fontWeight: "500",
  },
  progressPredictedPill: {
    backgroundColor: "#F0F9FF",
    borderWidth: 1,
    borderColor: "#BAE6FD",
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 6,
  },
  progressPredictedText: {
    color: "#0369A1",
    fontSize: 13.5,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  progressTimerPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1.5,
  },
  progressTimerPillRunning: {
    backgroundColor: "#ECFDF5",
    borderColor: "#16B980",
  },
  progressTimerPillPaused: {
    backgroundColor: "#FFFBEB",
    borderColor: "#F59E0B",
  },
  progressTimerPillDone: {
    backgroundColor: "#F1F5F9",
    borderColor: "#CBD5E1",
  },
  progressTimerText: {
    fontSize: 14.5,
    fontWeight: "900",
    fontVariant: ["tabular-nums"],
  },
  progressBarTrackMinimal: {
    width: "100%",
    height: 6,
    borderRadius: 3,
    backgroundColor: "#E2E8F0",
    overflow: "hidden",
    marginVertical: 4,
  },
  progressBarFillMinimal: {
    height: "100%",
    borderRadius: 3,
    backgroundColor: "#1475EE",
  },
  deckStepperScrollMinimal: {
    alignItems: "center",
    gap: 16,
    paddingVertical: 4,
  },

  /* Taller Boxy Waypoint Stepper Cards with Colored Sub-Block (Height: 124px, No Bold) */
  stepCapsuleChip: {
    height: 124,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#DDE7F3",
    borderRadius: 8,
    padding: 7,
    justifyContent: "space-between",
    shadowColor: "#10244B",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  stepCapsuleChipDone: {
    height: 124,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#DDE7F3",
    borderRadius: 8,
    padding: 7,
    justifyContent: "space-between",
    shadowColor: "#10244B",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  stepCapsuleChipActive: {
    height: 124,
    backgroundColor: "#FFFFFF",
    borderWidth: 2,
    borderColor: "#1475EE",
    borderRadius: 8,
    padding: 7,
    justifyContent: "space-between",
    shadowColor: "#1475EE",
    shadowOpacity: 0.24,
    shadowRadius: 8,
    elevation: 4,
  },
  stepCapsuleChipPending: {
    height: 124,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 8,
    padding: 7,
    justifyContent: "space-between",
    opacity: 0.9,
  },
  stepChipSelected: {
    borderColor: "#1475EE",
    borderWidth: 2,
  },
  stepCardTopMinimal: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
    marginBottom: 4,
  },
  stepCardWpNum: {
    color: "#10244B",
    fontSize: 12.5,
    fontWeight: "500",
  },
  stepCardDotBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  stepCardDotText: {
    fontSize: 9.5,
    fontWeight: "500",
  },
  stepCardSubBlock: {
    width: "100%",
    borderRadius: 6,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  stepCardSubBlockPending: {
    backgroundColor: "#F1F5F9",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  stepCardSubBlockAcc: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "500",
    letterSpacing: -0.2,
  },
  stepCardSubBlockAccPending: {
    color: "#64748B",
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  stepCardSubBlockRemark: {
    color: "#FFFFFF",
    fontSize: 11.5,
    fontWeight: "500",
    opacity: 0.95,
  },
  stepCardSubBlockRemarkPending: {
    color: "#94A3B8",
    fontSize: 11,
    fontWeight: "500",
  },
  progressWpCompletedBadge: {
    backgroundColor: "#E8F8F0",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#A7E8C4",
  },
  progressWpCompletedText: {
    color: "#148263",
    fontSize: 10.5,
    fontWeight: "500",
  },
  trackWrapper: {
    position: "relative",
    width: "100%",
    marginVertical: 4,
  },
  trackMilestonesRow: {
    position: "absolute",
    top: -6,
    left: 2,
    right: 2,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  milestoneDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: "#CBD5E1",
    alignItems: "center",
    justifyContent: "center",
  },
  milestoneDotDone: {
    backgroundColor: "#16B980",
    borderColor: "#FFFFFF",
  },
  milestoneDotActive: {
    backgroundColor: "#1475EE",
    borderColor: "#FFFFFF",
    transform: [{ scale: 1.2 }],
    shadowColor: "#1475EE",
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 3,
  },
  milestoneDotText: {
    fontSize: 9,
    color: "#536D97",
    fontWeight: "500",
  },
  milestoneDotTextWhite: {
    color: "#FFFFFF",
  },
  cleanModeBtn: {
    width: "100%",
    height: 42,
    borderRadius: 6,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#DDE7F3",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  cleanModeBtnText: {
    color: "#536D97",
    fontSize: 11.5,
    fontWeight: "500",
    letterSpacing: 0.3,
  },
  stepCapsuleTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
  },
  stepCapsuleWpNum: {
    color: "#0F172A",
    fontSize: 12.5,
    fontWeight: "500",
  },
  stepCapsuleCheckText: {
    color: "#10B981",
    fontSize: 11,
    fontWeight: "500",
  },
  stepBoxyCheckBadge: {
    width: 20,
    height: 20,
    borderRadius: 4,
    backgroundColor: "#ECFDF5",
    alignItems: "center",
    justifyContent: "center",
  },
  stepBoxyCoordsText: {
    color: "#475569",
    fontSize: 9.5,
    fontFamily: "monospace",
    fontWeight: "400",
    paddingHorizontal: 2,
  },
  stepHeroAccRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 4,
    paddingVertical: 1,
  },
  stepHeroAccValDone: {
    fontSize: 15,
    fontWeight: "500",
    color: "#148263",
    letterSpacing: -0.2,
  },
  stepHeroAccValActive: {
    fontSize: 15,
    fontWeight: "500",
    color: "#1475EE",
    letterSpacing: -0.2,
  },
  stepHeroAccValPending: {
    fontSize: 15,
    fontWeight: "500",
    color: "#64748B",
    letterSpacing: -0.2,
  },
  stepHeroAccUnit: {
    fontSize: 11,
    fontWeight: "400",
    color: "#536D97",
  },
  stepAccGradeBadge: {
    fontSize: 8.5,
    fontWeight: "500",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 3,
    backgroundColor: "#E9F9F1",
    color: "#148263",
    marginLeft: "auto",
  },
  stepHeroRemark: {
    fontSize: 12.5,
    fontWeight: "400",
    color: "#10244B",
    paddingHorizontal: 2,
  },
  stepHeroRemarkActive: {
    fontSize: 12.5,
    fontWeight: "400",
    color: "#1475EE",
    paddingHorizontal: 2,
  },
  stepHeroRemarkPending: {
    fontSize: 12.5,
    fontWeight: "400",
    color: "#64748B",
    paddingHorizontal: 2,
  },
  stepCapsuleRemark: {
    color: "#64748B",
    fontSize: 9.5,
    fontWeight: "400",
    fontStyle: "italic",
    paddingHorizontal: 2,
  },
  stepCapsuleBadge: {
    height: 24,
    borderRadius: 6,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  stepCapsuleBadgeText: {
    color: "#FFFFFF",
    fontSize: 9.5,
    fontWeight: "500",
    letterSpacing: 0.3,
  },
  stepCapsuleWpNumActive: {
    color: "#0284C7",
    fontSize: 12.5,
    fontWeight: "500",
  },
  stepBoxyActiveDotBadge: {
    width: 20,
    height: 20,
    borderRadius: 4,
    backgroundColor: "#E0F2FE",
    alignItems: "center",
    justifyContent: "center",
  },
  stepCapsuleActiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#0284C7",
  },
  stepCapsuleRemarkActive: {
    color: "#0369A1",
    fontSize: 9.5,
    fontWeight: "400",
    paddingHorizontal: 2,
  },
  stepCapsuleWpNumPending: {
    color: "#64748B",
    fontSize: 12.5,
    fontWeight: "400",
  },
  stepCapsulePendingIndex: {
    color: "#94A3B8",
    fontSize: 9.5,
    fontWeight: "400",
  },
  stepCapsuleRemarkPending: {
    color: "#94A3B8",
    fontSize: 9.5,
    fontWeight: "400",
    paddingHorizontal: 2,
  },
  stepCapsuleBadgeTextPending: {
    color: "#64748B",
    fontSize: 9.5,
    fontWeight: "500",
    letterSpacing: 0.3,
  },

  /* Legacy Chip Fallbacks for safety */
  stepCompletedChip: {
    height: 82,
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderRadius: 8,
    padding: 6,
    justifyContent: "space-between",
  },
  stepActiveTargetChip: {
    height: 82,
    backgroundColor: "#F0F9FF",
    borderWidth: 2,
    borderColor: "#0284C7",
    borderRadius: 8,
    padding: 6,
    justifyContent: "space-between",
  },
  stepPendingChip: {
    height: 82,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 8,
    padding: 6,
    justifyContent: "space-between",
    opacity: 0.85,
  },

  /* Waypoint Inspection Banner (on tapping a point) */
  pointInspectionBanner: {
    position: "absolute",
    bottom: 216,
    left: 0,
    right: 0,
    backgroundColor: "#FFFFFF",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    padding: 10,
    shadowColor: "#0B1C3B",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
    elevation: 6,
    zIndex: 35,
  },
  pointInspectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  pointInspectionTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  inspectionDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  pointInspectionTitle: {
    color: "#0F172A",
    fontSize: 10,
    fontWeight: "500",
  },
  inspectionTierBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
  },
  inspectionTierText: {
    fontSize: 8,
    fontWeight: "500",
  },
  pointInspectionCompactRows: {
    gap: 4,
  },
  inspectionCompactRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  inspectionCompactRowAfter: {
    backgroundColor: "#ECFDF5",
    borderColor: "#A7F3D0",
  },
  inspectionRowTag: {
    color: "#475569",
    fontSize: 8.5,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  inspectionRowMm: {
    color: "#0F172A",
    fontSize: 10,
    fontWeight: "800",
  },
  inspectionRowAxes: {
    color: "#334155",
    fontSize: 9,
    fontWeight: "600",
  },
  inspectionRowCoords: {
    color: "#475569",
    fontSize: 8.5,
    fontFamily: "monospace",
  },

  /* Right Column: Base Card (height: 204) + Upward Zero-Gap Drawer (width: 340) */
  deckColRightWrap: {
    width: 340,
    flexShrink: 0,
    justifyContent: "flex-end",
  },
  controlZeroGapDrawer: {
    backgroundColor: "rgba(255,255,255,0.99)",
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: "#CBD5E1",
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    padding: 12,
    gap: 8,
    shadowColor: "#0B1C3B",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 8,
  },
  drawerHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  drawerTitle: {
    color: "#64748B",
    fontSize: 10,
    fontWeight: "500",
    letterSpacing: 0.5,
  },
  drawerCloseText: {
    color: "#1475EE",
    fontSize: 10,
    fontWeight: "500",
  },
  drawerRectRow: {
    flexDirection: "row",
    gap: 8,
    height: 56,
  },
  actionBtnRectSkip: {
    flex: 1,
    height: 56,
    borderRadius: 8,
    backgroundColor: "#1475EE",
    borderWidth: 1,
    borderColor: "#1162C9",
    borderBottomWidth: 3,
    borderBottomColor: "#0C4EA3",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    gap: 8,
    shadowColor: "#1475EE",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  actionBtnRectMode: {
    flex: 1,
    height: 56,
    borderRadius: 8,
    backgroundColor: "#7956D9",
    borderWidth: 1,
    borderColor: "#6544BE",
    borderBottomWidth: 3,
    borderBottomColor: "#51349E",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    gap: 8,
    shadowColor: "#7956D9",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  actionBtnRectHome: {
    width: "100%",
    height: 52,
    borderRadius: 8,
    backgroundColor: "#0D8DB5",
    borderWidth: 1,
    borderColor: "#0A7394",
    borderBottomWidth: 3,
    borderBottomColor: "#075973",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginTop: 8,
    shadowColor: "#0D8DB5",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  btnRectIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 6,
    backgroundColor: "rgba(255,255,255,0.22)",
    alignItems: "center",
    justifyContent: "center",
  },
  btnRectTextCol: {
    flex: 1,
    justifyContent: "center",
  },
  btnRectTextColHoriz: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  btnRectMainText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    fontWeight: "500",
    letterSpacing: 0.4,
  },
  btnRectSubText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 9,
    fontWeight: "400",
    letterSpacing: 0.3,
  },
  btnRectStopSubText: {
    color: "#FEE2E2",
    fontSize: 10,
    fontWeight: "500",
    backgroundColor: "rgba(0,0,0,0.18)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },

  /* Base Operations Card (Height: 216px with Chunky Rectangular Buttons) */
  deckRightBaseCard: {
    minHeight: 216,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#DDE7F3",
    borderRadius: 8,
    padding: 12,
    justifyContent: "space-between",
    shadowColor: "#10244B",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 14,
    elevation: 8,
  },
  deckBaseCardMergedTop: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
  },
  baseCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 2,
  },
  baseCardTitle: {
    color: "#536D97",
    fontSize: 10,
    fontWeight: "500",
    letterSpacing: 0.6,
  },
  expandCuePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 4,
    backgroundColor: "#EEF5FF",
    borderWidth: 1,
    borderColor: "#D2E4FB",
  },
  expandCueText: {
    color: "#1475EE",
    fontSize: 9,
    fontWeight: "500",
    letterSpacing: 0.3,
  },
  baseStatusPill: {
    height: 24,
    borderRadius: 4,
    backgroundColor: "#F7FAFF",
    borderWidth: 1,
    borderColor: "#D5E3F5",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    gap: 6,
  },
  baseStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "#16B980",
  },
  baseStatusText: {
    color: "#173563",
    fontSize: 9,
    fontWeight: "500",
    letterSpacing: 0.3,
  },

  /* Rectangular Push-Buttons Container */
  rectButtonsContainer: {
    flex: 1,
    gap: 9,
    justifyContent: "center",
  },
  startPauseRectRow: {
    flexDirection: "row",
    gap: 9,
    height: 68,
  },
  actionBtnRectStart: {
    flex: 1,
    height: 68,
    borderRadius: 8,
    backgroundColor: "#16B980",
    borderWidth: 1,
    borderColor: "#148263",
    borderBottomWidth: 3,
    borderBottomColor: "#0D684D",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 10,
    shadowColor: "#16B980",
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 4,
  },
  actionBtnRectPause: {
    flex: 1,
    height: 68,
    borderRadius: 8,
    backgroundColor: "#F08A24",
    borderWidth: 1,
    borderColor: "#C86412",
    borderBottomWidth: 3,
    borderBottomColor: "#9A4C0B",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 10,
    shadowColor: "#F08A24",
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 4,
  },
  actionBtnRectResume: {
    backgroundColor: "#1475EE",
    borderColor: "#1162C9",
    borderBottomColor: "#0C4EA3",
    shadowColor: "#1475EE",
  },
  actionBtnRectStop: {
    width: "100%",
    height: 62,
    borderRadius: 8,
    backgroundColor: "#D94A42",
    borderWidth: 1,
    borderColor: "#C43C34",
    borderBottomWidth: 3,
    borderBottomColor: "#9B2E28",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    shadowColor: "#D94A42",
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 4,
  },

  /* Layout B: Hero Master Button + Sub Row Styles */
  heroBtnStartMaster: {
    width: "100%",
    height: 66,
    borderRadius: 8,
    backgroundColor: "#16B980",
    borderWidth: 1,
    borderColor: "#148263",
    borderBottomWidth: 3,
    borderBottomColor: "#0D684D",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    shadowColor: "#16B980",
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 4,
  },
  heroBtnStopMaster: {
    width: "100%",
    height: 66,
    borderRadius: 8,
    backgroundColor: "#D94A42",
    borderWidth: 1,
    borderColor: "#C43C34",
    borderBottomWidth: 3,
    borderBottomColor: "#9B2E28",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    shadowColor: "#D94A42",
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 4,
  },
  heroBtnTextRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  heroBtnMainTitle: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "500",
    letterSpacing: 0.5,
  },
  heroBtnSubBadge: {
    backgroundColor: "rgba(0,0,0,0.18)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  heroBtnSubText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 9.5,
    fontWeight: "400",
    letterSpacing: 0.3,
  },
  subRowContainer: {
    flexDirection: "row",
    gap: 8,
    height: 50,
  },
  subBtnPause: {
    flex: 1,
    height: 50,
    borderRadius: 6,
    backgroundColor: "#F08A24",
    borderWidth: 1,
    borderColor: "#C86412",
    borderBottomWidth: 2.5,
    borderBottomColor: "#9A4C0B",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    shadowColor: "#F08A24",
    shadowOpacity: 0.22,
    shadowRadius: 4,
    elevation: 3,
  },
  subBtnResume: {
    backgroundColor: "#1475EE",
    borderColor: "#1162C9",
    borderBottomColor: "#0C4EA3",
    shadowColor: "#1475EE",
  },
  subBtnSkip: {
    flex: 1,
    height: 50,
    borderRadius: 6,
    backgroundColor: "#1475EE",
    borderWidth: 1,
    borderColor: "#1162C9",
    borderBottomWidth: 2.5,
    borderBottomColor: "#0C4EA3",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    shadowColor: "#1475EE",
    shadowOpacity: 0.22,
    shadowRadius: 4,
    elevation: 3,
  },
  subBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "500",
    letterSpacing: 0.4,
  },
  addPointBanner: {
    position: "absolute",
    top: 76,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 24,
    backgroundColor: "rgba(16, 36, 75, 0.94)",
    borderWidth: 1,
    borderColor: "#3B82F6",
    shadowColor: "#10244B",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 10,
    zIndex: 50,
  },
  addPointBannerText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  addPointBannerDone: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: "#1475EE",
  },
  addPointBannerDoneText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
});
