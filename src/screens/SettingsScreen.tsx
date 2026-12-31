import React, { useState, useCallback, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  StatusBar,
  LayoutAnimation,
  Platform,
  UIManager,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { colors } from "../theme/colors";
import { useRover } from "../context/RoverContext";
import { SprayActuatorCard } from "../components/settings/SprayActuatorCard";
import { AppearanceSettingsCard } from "../components/settings/AppearanceSettingsCard";
import { useSprayActuator } from "../hooks/useSprayActuator";
import { ParamBrowserModal } from "../components/settings/ParamBrowserModal";
import { RTKInjectionScreen } from "../components/missionreport/RTKInjectionScreen";
import { useAuth } from "../hooks/useAuth";
import { Toast } from "../components/shared/Toast";
import { AppIcon } from "../components/shared/AppIcon";
import type { AppIconKey } from "../constants/icons";
import { getObstacleStatus, setObstacleConfig } from "../services/obstacleService";
import {
  getMissionStatus,
  saveMissionDefaults,
  setMissionMarkingTool as sendMissionMarkingTool,
  setMissionLaserTime,
  setMissionRetry,
  setMissionSlopeTilt,
  setMissionAlongTilt,
  setMissionSpeeds,
} from "../services/missionApi";
import {
  ObstacleView,
  formatMetres,
  obstacleReadingText,
} from "../utils/obstacleStatus";

function obstacleZoneColor(view: ObstacleView | null): string {
  if (!view || !view.healthy) return colors.textMuted;
  if (view.zone === "danger") return colors.danger;
  if (view.zone === "warning") return colors.warning;
  if (view.zone === "clear") return colors.success;
  return colors.textMuted;
}

interface SettingsScreenProps {
  visible: boolean;
  onClose: () => void;
}

// MAVLink param browser disabled in the field build; re-enable when the 4WD_SERVER backend exposes parameter services.
export const ENABLE_MAVLINK_PARAMS = false;

export type SettingsCategory =
  | "rtk"
  | "mission"
  | "obstacle"
  | "voice"
  | "led"
  | "appearance"
  | "mavlink";

export interface SettingsCategoryItem {
  id: SettingsCategory;
  title: string;
  subtitle: string;
  iconKey: AppIconKey;
}

export const ALL_SETTINGS_CATEGORIES: SettingsCategoryItem[] = [
  { id: "rtk", title: "GNSS & RTK", subtitle: "Differential fix & NTRIP", iconKey: "categoryRtk" },
  { id: "mission", title: "Spray", subtitle: "Actuator calibration & PWM", iconKey: "toolSpray" },
  { id: "obstacle", title: "Obstacle Safety", subtitle: "Front LiDAR & auto-stop", iconKey: "categoryObstacle" },
  { id: "voice", title: "Voice Feedback", subtitle: "Language & audio updates", iconKey: "categoryVoice" },
  { id: "led", title: "LED Controller", subtitle: "Chassis indicator lights", iconKey: "categoryLed" },
  { id: "appearance", title: "Appearance", subtitle: "Rover icon & trajectory visibility", iconKey: "categoryAppearance" },
  { id: "mavlink", title: "MAVLink Params", subtitle: "ArduRover autopilot", iconKey: "categoryMavlink" },
];

export const SETTINGS_CATEGORIES: SettingsCategoryItem[] = ENABLE_MAVLINK_PARAMS
  ? ALL_SETTINGS_CATEGORIES
  : ALL_SETTINGS_CATEGORIES.filter((cat) => cat.id !== "mavlink");

const SettingsScreenComponent: React.FC<SettingsScreenProps> = ({
  visible,
  onClose,
}) => {
  const { logout, session } = useAuth();
  const [selectedCategory, setSelectedCategory] = useState<SettingsCategory>(
    SETTINGS_CATEGORIES[0]?.id ?? "rtk",
  );

  // Fallback guard: ensure selectedCategory is always in the visible categories list
  useEffect(() => {
    const isVisible = SETTINGS_CATEGORIES.some((cat) => cat.id === selectedCategory);
    if (!isVisible && SETTINGS_CATEGORIES.length > 0) {
      setSelectedCategory(SETTINGS_CATEGORIES[0].id);
    }
  }, [selectedCategory]);

  const {
    gpsFailsafeMode,
    setGpsFailsafeMode,
    telemetry,
    services,
    connectionState,
    onMissionEvent,
  } = useRover();
  // Check if mission is active (memoized to prevent recalculating on every render)
  const isMissionActive = React.useMemo(() => {
    const missionStatus = (telemetry.mission.status || "IDLE").toUpperCase();
    const isMissionCompleted =
      telemetry.mission.total_wp > 0 &&
      telemetry.mission.current_wp >= telemetry.mission.total_wp &&
      telemetry.mission.progress_pct >= 100;
    return (
      !["IDLE", "STANDBY", ""].includes(missionStatus) && !isMissionCompleted
    );
  }, [
    telemetry.mission.status,
    telemetry.mission.total_wp,
    telemetry.mission.current_wp,
    telemetry.mission.progress_pct,
  ]);

  // Spray Actuator Hook (State, stepper integer ms, test pulse safety interlocks, atomic save)
  const isArmed = Boolean(telemetry?.state?.armed);
  const groundSpeed = telemetry?.global?.vel ?? 0;

  const sprayActuator = useSprayActuator({
    connectionState,
    isMissionActive,
    isArmed,
    groundSpeed,
    onSuccessMessage: (msg) => {
      setSuccessMessage(msg);
      setTimeout(() => setSuccessMessage(""), 3000);
    },
  });

  // TTS State
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [ttsLanguage, setTtsLanguage] = useState<"en" | "ta" | "hi">("en");
  const [ttsSupportedLanguages, setTtsSupportedLanguages] = useState<string[]>(["en"]);
  const [ttsGender, setTtsGender] = useState<"male" | "female">("male");
  const [ttsAudioDevice, setTtsAudioDevice] = useState<string>("");
  const [ttsRunning, setTtsRunning] = useState<boolean | null>(null);
  const [isLoadingTTS, setIsLoadingTTS] = useState(false);

  // Obstacle Detection State: always what the rover reports, never a
  // locally remembered value (GET /api/obstacle/status, 1 Hz while open).
  const [obstacleStatus, setObstacleStatus] = useState<ObstacleView | null>(null);
  const [obstacleStatusError, setObstacleStatusError] = useState<string | null>(null);
  const [isLoadingObstacle, setIsLoadingObstacle] = useState(false);

  // LED Controller State
  const [ledEnabled, setLedEnabled] = useState(false);
  const [isLoadingLed, setIsLoadingLed] = useState(false);
  const [lastLedUpdate, setLastLedUpdate] = useState<string>("");

  // RTK Injection State — backend-owned profiles; no local runtime authority.
  // Mission mode defaults are rover-owned. Settings is the single place to
  // choose the marking actuator and persist it for the next mission.
  const [missionMarkingTool, setMissionMarkingTool] =
    useState<"LASER" | "SPRAY">("SPRAY");
  const [missionDefaultSummary, setMissionDefaultSummary] = useState("");
  const [isSavingMissionMode, setIsSavingMissionMode] = useState(false);
  const [isSavingMarkingTool, setIsSavingMarkingTool] = useState(false);
  const [laserOnPwmText, setLaserOnPwmText] = useState("2000");
  const [laserOffPwmText, setLaserOffPwmText] = useState("1000");
  const [autoLaserOnSec, setAutoLaserOnSec] = useState<number>(8);
  const [laserTimeText, setLaserTimeText] = useState<string>("8");
  const [isSavingLaserTime, setIsSavingLaserTime] = useState(false);
  const isEditingLaserTimeRef = React.useRef(false);

  // Mission Point Retry State (rover-owned; resets to ON on rover restart)
  const [retryEnabled, setRetryEnabled] = useState<boolean | null>(null);
  const [slopeTiltEnabled, setSlopeTiltEnabled] = useState<boolean | null>(null);
  const [alongTiltEnabled, setAlongTiltEnabled] = useState<boolean | null>(null);
  const [backendMissionState, setBackendMissionState] = useState<string | null>(null);
  const [isSavingRetry, setIsSavingRetry] = useState(false);
  const [isSavingTilt, setIsSavingTilt] = useState(false);

  // Configurable Mission Speeds (rover-owned; Cruise 0.20-1.00 m/s, Reverse 0.10-0.30 m/s)
  const [cruiseMps, setCruiseMps] = useState<number | null>(null);
  const [reverseSpeedMps, setReverseSpeedMps] = useState<number | null>(null);
  const [isSavingSpeeds, setIsSavingSpeeds] = useState(false);

  // MAVLink Param Browser State
  const [showParamBrowser, setShowParamBrowser] = useState(false);

  // Toast/Success Message State
  const [successMessage, setSuccessMessage] = useState<string>("");

  // GPS failsafe mode is now persisted by backend, no need for AsyncStorage

  // Load all settings on mount
  React.useEffect(() => {
    if (visible) {
      loadAllSettings();
    }
  }, [visible]);

  useEffect(() => {
    setLaserOnPwmText(String(sprayActuator.laserOnPwmUs));
  }, [sprayActuator.laserOnPwmUs]);

  useEffect(() => {
    setLaserOffPwmText(String(sprayActuator.laserOffPwmUs));
  }, [sprayActuator.laserOffPwmUs]);

  const loadMissionMode = async () => {
    try {
      const response = await getMissionStatus();
      if (!response.success) return;
      const mission = response.mission;
      if (typeof mission.retry_enabled === "boolean") {
        setRetryEnabled(mission.retry_enabled);
      }
      if (typeof mission.slope_tilt_enabled === "boolean") {
        setSlopeTiltEnabled(mission.slope_tilt_enabled);
      }
      if (typeof mission.along_tilt_enabled === "boolean") {
        setAlongTiltEnabled(mission.along_tilt_enabled);
      }
      if (typeof mission.cruise_mps === "number" && Number.isFinite(mission.cruise_mps)) {
        setCruiseMps(Number(mission.cruise_mps.toFixed(2)));
      }
      if (
        typeof mission.reverse_speed_mps === "number" &&
        Number.isFinite(mission.reverse_speed_mps)
      ) {
        setReverseSpeedMps(Number(mission.reverse_speed_mps.toFixed(2)));
      }
      if (typeof mission.state === "string") {
        setBackendMissionState(mission.state.toUpperCase());
      }
      const tool = mission.marking_tool;
      if (tool === "LASER" || tool === "SPRAY") {
        setMissionMarkingTool(tool);
      }
      if (
        typeof mission.auto_laser_on_s === "number" &&
        Number.isFinite(mission.auto_laser_on_s)
      ) {
        const roundedLaserTime = Number(mission.auto_laser_on_s.toFixed(1));
        setAutoLaserOnSec(roundedLaserTime);
        if (!isEditingLaserTimeRef.current) {
          setLaserTimeText(String(roundedLaserTime));
        }
      }
      const savedMode = mission.default_execution_mode;
      const savedTool = mission.default_marking_tool;
      setMissionDefaultSummary(
        savedMode && savedTool
          ? `Saved default: ${savedMode} · ${savedTool}`
          : "Choose a tool, then save it as the rover default.",
      );
    } catch {
      setMissionDefaultSummary("Connect to the rover to load mission mode defaults.");
    }
  };

  const loadAllSettings = async () => {
    console.log("═══════════════════════════════════════");
    console.log("[Settings] LOADING SETTINGS FROM BACKEND/STORAGE");
    console.log("═══════════════════════════════════════");

    // Load TTS settings from backend
    await loadTTSStatus();

    // Load Spray Actuator Configuration from backend
    await sprayActuator.refreshConfig();

    // Load LED controller status from backend and AsyncStorage
    await loadLedStatus();

    await loadMissionMode();

    // GPS Failsafe mode is loaded from backend via RoverContext
    console.log(
      "[Settings] GPS Failsafe Mode (from backend via context):",
      gpsFailsafeMode.toUpperCase(),
    );

    console.log("═══════════════════════════════════════");
    console.log("[Settings] ALL SETTINGS LOADED");
    console.log("═══════════════════════════════════════");
  };

  const handleSelectTool = async (tool: "LASER" | "SPRAY") => {
    if (isSavingMarkingTool || isRetryMissionLocked || connectionState !== "connected") {
      return;
    }
    if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
      UIManager.setLayoutAnimationEnabledExperimental(true);
    }
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    const previous = missionMarkingTool;
    setMissionMarkingTool(tool);
    setIsSavingMarkingTool(true);
    try {
      const response = await sendMissionMarkingTool(tool);
      if (!response.success) {
        throw new Error(response.message || "The rover rejected the marking tool.");
      }
      const confirmedTool =
        response.mission?.marking_tool === "LASER" ||
        response.mission?.marking_tool === "SPRAY"
          ? response.mission.marking_tool
          : tool;
      setMissionMarkingTool(confirmedTool);
      if (typeof response.mission?.state === "string") {
        setBackendMissionState(response.mission.state.toUpperCase());
      }
      setSuccessMessage(
        confirmedTool === "LASER"
          ? "Marking tool set to LASER"
          : "Marking tool set to SPRAY",
      );
      setTimeout(() => setSuccessMessage(""), 3000);
    } catch (error) {
      setMissionMarkingTool(previous);
      Alert.alert(
        "Marking Tool Not Changed",
        error instanceof Error ? error.message : "The rover did not accept the marking tool change.",
      );
      void loadMissionMode();
    } finally {
      setIsSavingMarkingTool(false);
    }
  };

  const handleSaveLaserPwm = async () => {
    const onUs = Number(laserOnPwmText.trim());
    const offUs = Number(laserOffPwmText.trim());
    const res = await sprayActuator.saveLaserPwm(onUs, offUs);
    if (!res.success && res.message) {
      Alert.alert("Laser PWM Not Saved", res.message);
    }
  };

  const handleRequestClose = useCallback(() => {
    if (sprayActuator.isDirty) {
      Alert.alert(
        "Unsaved Spray Changes",
        "You have unsaved spray configuration changes. Discard changes or keep editing?",
        [
          { text: "Keep Editing", style: "cancel" },
          {
            text: "Discard & Close",
            style: "destructive",
            onPress: () => {
              sprayActuator.discardDraft();
              onClose();
            },
          },
        ],
      );
    } else {
      onClose();
    }
  }, [onClose, sprayActuator]);

  const handleSelectCategory = useCallback(
    (cat: SettingsCategory) => {
      if (!SETTINGS_CATEGORIES.some((c) => c.id === cat)) {
        return;
      }
      if (selectedCategory === "mission" && cat !== "mission" && sprayActuator.isDirty) {
        Alert.alert(
          "Unsaved Spray Changes",
          "You have unsaved spray configuration changes. Discard changes or keep editing?",
          [
            { text: "Keep Editing", style: "cancel" },
            {
              text: "Discard & Switch",
              style: "destructive",
              onPress: () => {
                sprayActuator.discardDraft();
                setSelectedCategory(cat);
              },
            },
          ],
        );
        return;
      }
      setSelectedCategory(cat);
    },
    [selectedCategory, sprayActuator],
  );

  const handleSaveMissionMode = async () => {
    if (isMissionActive || isSavingMissionMode) return;
    setIsSavingMissionMode(true);
    try {
      // 1. Commit spray actuator (Option B draft model + Option A laser power-off)
      const sprayRes = await sprayActuator.commitSpraySettings(missionMarkingTool);
      if (!sprayRes.success) {
        throw new Error(sprayRes.message || "Failed to save spray settings");
      }

      // 2. Commit mission marking tool
      const toolResponse = await sendMissionMarkingTool(missionMarkingTool);
      if (!toolResponse.success) {
        throw new Error(toolResponse.message || "The rover rejected the mission tool.");
      }

      // 3. Persist mission defaults
      const defaultsResponse = await saveMissionDefaults();
      if (!defaultsResponse.success) {
        throw new Error(defaultsResponse.message || "The rover rejected the mission default.");
      }

      const mission = defaultsResponse.mission;
      setMissionDefaultSummary(
        `Saved default: ${mission.default_execution_mode ?? "—"} · ${mission.default_marking_tool ?? missionMarkingTool}`,
      );
      setSuccessMessage(
        missionMarkingTool === "LASER"
          ? "Mission default saved: LASER"
          : "Mission mode default saved on the rover",
      );
      setTimeout(() => setSuccessMessage(""), 3000);
    } catch (error) {
      Alert.alert(
        "Mission Mode Not Saved",
        error instanceof Error ? error.message : "Could not save mission mode defaults.",
      );
    } finally {
      setIsSavingMissionMode(false);
    }
  };

  const loadLedStatus = async () => {
    // Load from AsyncStorage first (for persistence)
    try {
      const savedLedState = await AsyncStorage.getItem("led_enabled");
      if (savedLedState !== null) {
        const isEnabled = savedLedState === "true";
        setLedEnabled(isEnabled);
        console.log(
          "[Settings] LED status (from storage):",
          isEnabled ? "ENABLED" : "DISABLED",
        );
      } else {
        console.log(
          "[Settings] No saved LED state found, defaulting to DISABLED",
        );
      }
    } catch (error) {
      console.error(
        "[Settings] Failed to load LED state from storage:",
        error,
      );
    }

    // Load from backend (if endpoint exists) - gracefully skip if not available yet
    try {
      const response = await services.getLEDControllerStatus();
      if (response?.success && response.enabled !== undefined) {
        setLedEnabled(response.enabled);
        console.log(
          "[Settings] LED status (from backend):",
          response.enabled ? "ENABLED" : "DISABLED",
        );
      }
    } catch {
      // Backend LED endpoint not yet deployed — fallback to storage value
    }
  };

  // Obstacle sensor status from the rover, polled while Settings is open.
  const refreshObstacleStatus = useCallback(async () => {
    try {
      const status = await getObstacleStatus();
      setObstacleStatus(status);
      setObstacleStatusError(null);
    } catch (error) {
      setObstacleStatusError(
        error instanceof Error ? error.message : "Obstacle status unavailable",
      );
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    void refreshObstacleStatus();
    const timer = setInterval(() => void refreshObstacleStatus(), 1000);
    return () => clearInterval(timer);
  }, [visible, refreshObstacleStatus]);

  // Listen for LED controller status changes from backend
  React.useEffect(() => {
    if (!visible) return;

    const unsubscribe = onMissionEvent((event: any) => {
      if (
        event.type === "led_controller_changed" &&
        event.data?.enabled !== undefined
      ) {
        const timestamp = new Date().toLocaleTimeString();
        const status = event.data.enabled ? "ENABLED" : "DISABLED";

        console.log("═══════════════════════════════════════");
        console.log("[Settings] BACKEND CONFIRMATION RECEIVED");
        console.log("═══════════════════════════════════════");
        console.log("Event Type:", event.type);
        console.log("LED Controller Status:", status);
        console.log("Backend Timestamp:", event.data.timestamp || "N/A");
        console.log("Frontend Received:", timestamp);
        console.log("Full Event Data:", event.data);
        console.log("═══════════════════════════════════════");

        // Update state
        setLedEnabled(event.data.enabled);
        setLastLedUpdate(timestamp);
        setIsLoadingLed(false);

        // Persist to AsyncStorage
        AsyncStorage.setItem("led_enabled", String(event.data.enabled))
          .then(() =>
            console.log(
              "[Settings] LED controller state saved to storage:",
              event.data.enabled,
            ),
          )
          .catch((err) =>
            console.error("[Settings] Failed to save LED state:", err),
          );

        // Show success message
        setSuccessMessage(
          `LED controller ${event.data.enabled ? "enabled" : "disabled"} successfully`,
        );
        setTimeout(() => setSuccessMessage(""), 3000);
      } else if (event.type === "led_error") {
        console.error("═══════════════════════════════════════");
        console.error("[Settings] LED CONTROLLER ERROR");
        console.error("═══════════════════════════════════════");
        console.error("Error Message:", event.message || "Unknown error");
        console.error("Error Data:", event.data);
        console.error("═══════════════════════════════════════");

        setIsLoadingLed(false);
        Alert.alert(
          "Error",
          `Failed to toggle LED controller: ${event.message || "Unknown error"}`,
        );
      } else {
        const missionPayload =
          event?.mission && typeof event.mission === "object"
            ? event.mission
            : event;
        if (typeof missionPayload?.retry_enabled === "boolean") {
          setRetryEnabled(missionPayload.retry_enabled);
        }
        if (typeof missionPayload?.slope_tilt_enabled === "boolean") {
          setSlopeTiltEnabled(missionPayload.slope_tilt_enabled);
        }
        if (typeof missionPayload?.along_tilt_enabled === "boolean") {
          setAlongTiltEnabled(missionPayload.along_tilt_enabled);
        }
        if (
          typeof missionPayload?.cruise_mps === "number" &&
          Number.isFinite(missionPayload.cruise_mps)
        ) {
          setCruiseMps(Number(missionPayload.cruise_mps.toFixed(2)));
        }
        if (
          typeof missionPayload?.reverse_speed_mps === "number" &&
          Number.isFinite(missionPayload.reverse_speed_mps)
        ) {
          setReverseSpeedMps(Number(missionPayload.reverse_speed_mps.toFixed(2)));
        }
        if (
          missionPayload?.marking_tool === "LASER" ||
          missionPayload?.marking_tool === "SPRAY"
        ) {
          setMissionMarkingTool(missionPayload.marking_tool);
        }
        if (
          typeof missionPayload?.auto_laser_on_s === "number" &&
          Number.isFinite(missionPayload.auto_laser_on_s)
        ) {
          const roundedLaserTime = Number(missionPayload.auto_laser_on_s.toFixed(1));
          setAutoLaserOnSec(roundedLaserTime);
          if (!isEditingLaserTimeRef.current) {
            setLaserTimeText(String(roundedLaserTime));
          }
        }
        if (typeof missionPayload?.state === "string") {
          setBackendMissionState(missionPayload.state.toUpperCase());
        }
      }
    });

    return () => {
      if (unsubscribe) unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const loadTTSStatus = async () => {
    try {
      const response = await services.getTTSStatus();
      if (response.success) {
        setTtsEnabled(response.enabled || false);
        const lang = response.language || "en";
        setTtsLanguage(
          ["en", "ta", "hi"].includes(lang)
            ? (lang as "en" | "ta" | "hi")
            : "en",
        );
        if (typeof response.audio_device === "string") {
          setTtsAudioDevice(response.audio_device);
        }
        if (typeof response.running === "boolean") {
          setTtsRunning(response.running);
        }
      }
    } catch (error) {
      console.error("[Settings] Failed to load TTS status:", error);
    }

    try {
      const lRes = await services.getTTSLanguages();
      const codes = Array.isArray(lRes?.languages)
        ? lRes.languages
            .map((item) => (typeof item?.code === "string" ? item.code.toLowerCase() : ""))
            .filter(Boolean)
        : [];
      if (codes.length > 0) {
        setTtsSupportedLanguages(codes);
      }
    } catch {
      // Keep default ['en'] when backend languages endpoint is unavailable
    }

    // Load gender (new endpoint — gracefully skip if not yet deployed)
    try {
      const gRes = await services.getTTSGender();
      if (
        gRes?.success &&
        (gRes.gender === "male" || gRes.gender === "female")
      ) {
        setTtsGender(gRes.gender);
      }
    } catch {
      // Backend gender endpoint not yet deployed — default stays 'male'
    }
  };

  const handleTTSToggle = async (enabled: boolean) => {
    setIsLoadingTTS(true);
    try {
      const response = await services.controlTTS(enabled);
      if (response.success) {
        setTtsEnabled(enabled);
        console.log("[Settings] TTS", enabled ? "enabled" : "disabled");
      } else {
        Alert.alert("Error", "Failed to toggle voice settings");
      }
    } catch (error) {
      console.error("[Settings] TTS toggle error:", error);
      Alert.alert("Error", "Failed to update voice settings");
    } finally {
      setIsLoadingTTS(false);
    }
  };

  const handleLanguageChange = async (lang: "en" | "ta" | "hi") => {
    if (!ttsSupportedLanguages.includes(lang)) {
      Alert.alert(
        "Language Unavailable",
        `Only ${ttsSupportedLanguages.map((c) => c.toUpperCase()).join(", ")} is available on this rover.`,
      );
      return;
    }
    setIsLoadingTTS(true);
    try {
      const response = await services.setTTSLanguage(lang);
      if (response.success) {
        setTtsLanguage(lang);
        console.log("[Settings] TTS language changed to:", lang);
      } else {
        Alert.alert("Error", response.error || "Failed to change language");
      }
    } catch (error) {
      console.error("[Settings] Language change error:", error);
      Alert.alert("Error", "Failed to change language");
    } finally {
      setIsLoadingTTS(false);
    }
  };

  const handleSaveAudioDevice = async () => {
    const trimmed = ttsAudioDevice.trim();
    if (!trimmed) {
      Alert.alert("Audio Device Required", "Enter an ALSA device such as plughw:CARD=Speaker,DEV=0 or default.");
      return;
    }
    setIsLoadingTTS(true);
    try {
      const response = await services.setTTSDevice(trimmed);
      if (response.success !== false) {
        setTtsAudioDevice(response.audio_device || trimmed);
        setSuccessMessage(`Audio output set to ${response.audio_device || trimmed}`);
        setTimeout(() => setSuccessMessage(""), 3000);
      } else {
        Alert.alert("Error", response.error || "Failed to update audio device");
      }
    } catch (error) {
      console.error("[Settings] Audio device change error:", error);
      Alert.alert(
        "Error",
        error instanceof Error ? error.message : "Failed to update audio device",
      );
    } finally {
      setIsLoadingTTS(false);
    }
  };

  const handleGenderChange = async (gender: "male" | "female") => {
    setIsLoadingTTS(true);
    try {
      const response = await services.setTTSGender(gender);
      if (response.success) {
        setTtsGender(gender);
        console.log("[Settings] TTS gender changed to:", gender);
      } else {
        Alert.alert("Error", "Failed to change voice gender");
      }
    } catch (error) {
      console.error("[Settings] Gender change error:", error);
      Alert.alert(
        "Error",
        "Voice gender endpoint not yet available on backend",
      );
    } finally {
      setIsLoadingTTS(false);
    }
  };

  const handleTestTTS = async () => {
    setIsLoadingTTS(true);
    try {
      const messages = {
        en: "Voice test successful",
        ta: "குரல் சோதனை வெற்றிகரமாக உள்ளது",
        hi: "आवाज परीक्षण सफल",
      };
      await services.testTTS(messages[ttsLanguage]);
    } catch (error) {
      console.error("[Settings] TTS test error:", error);
      Alert.alert("Error", "Voice test failed");
    } finally {
      setIsLoadingTTS(false);
    }
  };



  const isRetryMissionLocked = React.useMemo(() => {
    if (backendMissionState !== null) {
      return !["EMPTY", "READY", "COMPLETED", "STOPPED"].includes(backendMissionState);
    }
    return isMissionActive;
  }, [backendMissionState, isMissionActive]);

  const handleRetryToggle = async (enabled: boolean) => {
    if (isSavingRetry || isRetryMissionLocked) return;
    const previous = retryEnabled;
    setIsSavingRetry(true);
    try {
      const response = await setMissionRetry(enabled);
      if (!response.success) {
        throw new Error(response.message || "Could not change retry setting.");
      }
      const nextValue =
        typeof response.mission?.retry_enabled === "boolean"
          ? response.mission.retry_enabled
          : enabled;
      setRetryEnabled(nextValue);
      if (typeof response.mission?.state === "string") {
        setBackendMissionState(response.mission.state.toUpperCase());
      }
      setSuccessMessage(nextValue ? "Retry enabled" : "Retry disabled");
      setTimeout(() => setSuccessMessage(""), 3000);
    } catch (error) {
      setRetryEnabled(previous);
      Alert.alert(
        "Retry Not Changed",
        error instanceof Error ? error.message : "The rover did not accept the change.",
      );
      void loadMissionMode();
    } finally {
      setIsSavingRetry(false);
    }
  };

  const handleTiltToggle = async (
    which: "slope" | "along",
    enabled: boolean,
  ) => {
    if (isSavingTilt || isRetryMissionLocked || connectionState !== "connected") {
      return;
    }
    const previousSlope = slopeTiltEnabled;
    const previousAlong = alongTiltEnabled;
    setIsSavingTilt(true);
    try {
      const response =
        which === "slope"
          ? await setMissionSlopeTilt(enabled)
          : await setMissionAlongTilt(enabled);
      if (!response.success) {
        throw new Error(response.message || "Could not change pole tilt setting.");
      }
      const nextSlope =
        typeof response.mission?.slope_tilt_enabled === "boolean"
          ? response.mission.slope_tilt_enabled
          : which === "slope"
            ? enabled
            : false;
      const nextAlong =
        typeof response.mission?.along_tilt_enabled === "boolean"
          ? response.mission.along_tilt_enabled
          : which === "along"
            ? enabled
            : false;
      setSlopeTiltEnabled(nextSlope);
      setAlongTiltEnabled(nextAlong);
      if (typeof response.mission?.state === "string") {
        setBackendMissionState(response.mission.state.toUpperCase());
      }
      setSuccessMessage(
        response.message ||
          (nextSlope
            ? "Slope Tilt Correction on"
            : nextAlong
              ? "Along Correction Tilt on"
              : "Pole tilt off"),
      );
      setTimeout(() => setSuccessMessage(""), 3000);
    } catch (error) {
      setSlopeTiltEnabled(previousSlope);
      setAlongTiltEnabled(previousAlong);
      Alert.alert(
        "Tilt Setting Not Changed",
        error instanceof Error ? error.message : "The rover did not accept the change.",
      );
      void loadMissionMode();
    } finally {
      setIsSavingTilt(false);
    }
  };

  const handleSaveLaserTime = async (overrideSeconds?: number) => {
    if (isSavingLaserTime || connectionState !== "connected") return;
    const rawValue =
      overrideSeconds !== undefined
        ? overrideSeconds
        : Number(laserTimeText.trim());
    if (!Number.isFinite(rawValue) || rawValue < 1 || rawValue > 60) {
      Alert.alert(
        "Invalid Laser Time",
        "Laser time must be a number from 1 to 60 seconds.",
      );
      return;
    }
    const seconds = Number(rawValue.toFixed(1));
    const previous = autoLaserOnSec;
    setAutoLaserOnSec(seconds);
    setLaserTimeText(String(seconds));
    setIsSavingLaserTime(true);
    try {
      const response = await setMissionLaserTime(seconds);
      if (!response.success) {
        throw new Error(response.message || "Could not update laser time.");
      }
      const confirmed =
        typeof response.mission?.auto_laser_on_s === "number" &&
        Number.isFinite(response.mission.auto_laser_on_s)
          ? Number(response.mission.auto_laser_on_s.toFixed(1))
          : seconds;
      setAutoLaserOnSec(confirmed);
      setLaserTimeText(String(confirmed));
      setSuccessMessage(`AUTO laser time set to ${confirmed} s`);
      setTimeout(() => setSuccessMessage(""), 3000);
    } catch (error) {
      setAutoLaserOnSec(previous);
      setLaserTimeText(String(previous));
      Alert.alert(
        "Laser Time Not Changed",
        error instanceof Error
          ? error.message
          : "The rover did not accept the laser time.",
      );
      void loadMissionMode();
    } finally {
      setIsSavingLaserTime(false);
    }
  };

  const handleStepLaserTime = (delta: number) => {
    if (isSavingLaserTime || connectionState !== "connected") return;
    const baseVal = Number.isFinite(Number(laserTimeText.trim()))
      ? Number(laserTimeText.trim())
      : autoLaserOnSec;
    const next = Math.min(60, Math.max(1, Math.round((baseVal + delta) * 2) / 2));
    void handleSaveLaserTime(next);
  };

  const handleSpeedStep = async (
    field: "cruise_mps" | "reverse_speed_mps",
    delta: number,
  ) => {
    if (isSavingSpeeds || isRetryMissionLocked || connectionState !== "connected") {
      return;
    }

    const isCruise = field === "cruise_mps";
    const min = isCruise ? 0.2 : 0.1;
    const max = isCruise ? 1.0 : 0.3;
    const prevValue = isCruise ? cruiseMps : reverseSpeedMps;
    if (prevValue === null) return;

    const rawNext = Math.round((prevValue + delta) * 20) / 20;
    const nextValue = Number(Math.min(max, Math.max(min, rawNext)).toFixed(2));
    if (nextValue === prevValue) return;

    if (isCruise) setCruiseMps(nextValue);
    else setReverseSpeedMps(nextValue);

    setIsSavingSpeeds(true);
    try {
      const response = await setMissionSpeeds(
        isCruise ? { cruise_mps: nextValue } : { reverse_speed_mps: nextValue },
      );
      if (!response.success) {
        throw new Error(response.message || "Could not update speed setting.");
      }
      if (
        typeof response.mission?.cruise_mps === "number" &&
        Number.isFinite(response.mission.cruise_mps)
      ) {
        setCruiseMps(Number(response.mission.cruise_mps.toFixed(2)));
      }
      if (
        typeof response.mission?.reverse_speed_mps === "number" &&
        Number.isFinite(response.mission.reverse_speed_mps)
      ) {
        setReverseSpeedMps(Number(response.mission.reverse_speed_mps.toFixed(2)));
      }
      if (typeof response.mission?.state === "string") {
        setBackendMissionState(response.mission.state.toUpperCase());
      }
      setSuccessMessage(
        `${isCruise ? "Cruise" : "Reverse"} speed set to ${nextValue.toFixed(2)} m/s`,
      );
      setTimeout(() => setSuccessMessage(""), 3000);
    } catch (error) {
      if (isCruise) setCruiseMps(prevValue);
      else setReverseSpeedMps(prevValue);
      Alert.alert(
        "Speed Not Changed",
        error instanceof Error ? error.message : "The rover did not accept the speed change.",
      );
      void loadMissionMode();
    } finally {
      setIsSavingSpeeds(false);
    }
  };

  const handleObstacleDetectionToggle = async (enabled: boolean) => {
    setIsLoadingObstacle(true);
    try {
      // The switch shows the state the rover returns, not the one requested.
      const result = await setObstacleConfig({ enabled });
      if (result.status) setObstacleStatus(result.status);
      setSuccessMessage(
        `Obstacle detection ${result.status?.enabled ? "enabled" : "disabled"} on the rover`,
      );
      setTimeout(() => setSuccessMessage(""), 3000);
    } catch (error) {
      Alert.alert(
        "Obstacle detection not changed",
        error instanceof Error ? error.message : "The rover did not accept the change.",
      );
    } finally {
      setIsLoadingObstacle(false);
      void refreshObstacleStatus();
    }
  };

  const handleLedToggle = async (enabled: boolean) => {
    setIsLoadingLed(true);
    const sendTime = new Date().toLocaleTimeString();

    console.log("═══════════════════════════════════════");
    console.log("[Settings] SENDING TO BACKEND");
    console.log("═══════════════════════════════════════");
    console.log("Action: Set LED Controller");
    console.log("Requested State:", enabled ? "ENABLE" : "DISABLE");
    console.log("Time Sent:", sendTime);
    console.log("═══════════════════════════════════════");

    try {
      const response = await services.setLEDController(enabled);

      console.log("[Settings] Initial Response:", response);

      if (response.success) {
        // Treat the REST acknowledgement as the command result. Socket
        // confirmations are optional and must not leave the control blocked.
        setLedEnabled(enabled);
        setIsLoadingLed(false);
        // Persist to AsyncStorage immediately
        AsyncStorage.setItem("led_enabled", String(enabled))
          .then(() =>
            console.log("[Settings] LED state saved to storage:", enabled),
          )
          .catch((err) =>
            console.error("[Settings] Failed to save LED state:", err),
          );
        console.log(
          "[Settings] Command sent successfully. Waiting for backend confirmation...",
        );
      } else {
        setIsLoadingLed(false);
        console.error("[Settings] Command failed:", response.message);
        Alert.alert(
          "Error",
          response.message || "Failed to toggle LED controller",
        );
      }
    } catch (error) {
      console.error("═══════════════════════════════════════");
      console.error("[Settings] EXCEPTION OCCURRED");
      console.error("═══════════════════════════════════════");
      console.error("Error:", error);
      console.error("═══════════════════════════════════════");
      setIsLoadingLed(false);
      Alert.alert("Error", "Failed to update LED controller");
    }
  };

  const getLanguageLabel = (lang: string) => {
    switch (lang) {
      case "en":
        return "English";
      case "ta":
        return "Tamil (தமிழ்)";
      case "hi":
        return "Hindi (हिंदी)";
      default:
        return lang;
    }
  };

  const handleLogout = useCallback(() => {
    Alert.alert(
      "Logout",
      `Logout ${session?.username ?? "admin"} from the DYX Rover application?`,
      [
        {
          text: "Cancel",
          style: "cancel",
        },
        {
          text: "Logout",
          style: "destructive",
          onPress: async () => {
            onClose();
            await logout();
          },
        },
      ],
    );
  }, [logout, onClose, session?.username]);



  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={handleRequestClose}
      supportedOrientations={[
        "portrait",
        "portrait-upside-down",
        "landscape",
        "landscape-left",
        "landscape-right",
      ]}
    >
      <SafeAreaView style={styles.container} edges={["top", "bottom", "left", "right"]}>
        <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
        {/* Success Toast */}
        <Toast
          visible={Boolean(successMessage)}
          type="success"
          message={successMessage || undefined}
          position="bottom"
          style={styles.successToast}
          onDismiss={() => setSuccessMessage("")}
        />

        {/* Top Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.headerIconBadge}>
              <AppIcon name="settings" size="lg" color="#1475EE" />
            </View>
            <View>
              <View style={styles.headerTitleRow}>
                <Text style={styles.headerTitle}>System Settings</Text>
                <View style={styles.onlineBadge}>
                  <View style={styles.onlineDot} />
                  <Text style={styles.onlineBadgeText}>
                    {connectionState === "connected" ? "ROVER ONLINE" : "OFFLINE"}
                  </Text>
                </View>
              </View>
              <Text style={styles.headerSubtitle}>
                Rover configuration, precision actuators, and safety telemetry
              </Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={handleRequestClose}
            style={styles.closeButton}
            accessibilityRole="button"
            accessibilityLabel="Close system settings"
          >
            <AppIcon name="close" size="md" color="#64748B" decorative={false} accessibilityLabel="Close" />
          </TouchableOpacity>
        </View>

        {/* Master-Detail Split Body */}
        <View style={styles.bodySplit}>
          {/* Left Navigation Sidebar */}
          <View style={styles.sidebar}>
            <Text style={styles.sidebarHeading}>CATEGORIES</Text>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sidebarList}
            >
              {SETTINGS_CATEGORIES.map((cat) => {
                const isActive = selectedCategory === cat.id;
                return (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.sidebarItem, isActive && styles.sidebarItemActive]}
                    onPress={() => handleSelectCategory(cat.id)}
                    activeOpacity={0.7}
                  >
                    <View style={[styles.sidebarItemIconWrap, isActive && styles.sidebarItemIconWrapActive]}>
                      <AppIcon
                        name={cat.iconKey}
                        size="sm"
                        color={isActive ? "#FFFFFF" : "#173563"}
                      />
                    </View>
                    <View style={styles.sidebarItemTextContainer}>
                      <Text style={[styles.sidebarItemTitle, isActive && styles.sidebarItemTitleActive]}>
                        {cat.title}
                      </Text>
                      <Text
                        style={[styles.sidebarItemSubtitle, isActive && styles.sidebarItemSubtitleActive]}
                        numberOfLines={1}
                      >
                        {cat.subtitle}
                      </Text>
                    </View>
                    {isActive && (
                      <AppIcon name="chevronRight" size="sm" color="#1D4ED8" />
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Right Detail Panel */}
          <View style={styles.detailContainer}>
            {selectedCategory === "rtk" ? (
              <View style={styles.rtkDetailContainer}>
                <RTKInjectionScreen
                  visible={visible && selectedCategory === "rtk"}
                  embedded={true}
                  onClose={() => {}}
                  isConnected={connectionState === "connected"}
                  services={services}
                />
              </View>
            ) : (
              <ScrollView
                style={styles.detailScroll}
                contentContainerStyle={styles.detailScrollContent}
                showsVerticalScrollIndicator={false}
              >

              {/* Spray Category (Consolidates Retry Switch, Spray Actuator & PWM Tuning) */}
              {selectedCategory === "mission" && (
                <>
                  <View style={styles.detailCard}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardHeaderLeft}>
                        <View style={styles.cardHeaderIconBadge}>
                          <AppIcon name="categoryMission" size="lg" color="#1475EE" />
                        </View>
                        <View>
                          <Text style={styles.cardEyebrow}>MISSION</Text>
                          <Text style={styles.cardTitle}>Retry</Text>
                        </View>
                      </View>
                      {isSavingRetry ? (
                        <ActivityIndicator color="#1475EE" />
                      ) : (
                        <Switch
                          value={retryEnabled ?? true}
                          onValueChange={(value) => void handleRetryToggle(value)}
                          disabled={
                            isSavingRetry ||
                            connectionState !== "connected" ||
                            retryEnabled === null ||
                            isRetryMissionLocked
                          }
                          trackColor={{ false: "#CBD5E1", true: "#1475EE" }}
                          thumbColor="#FFFFFF"
                          accessibilityLabel="Retry"
                        />
                      )}
                    </View>

                    <View style={styles.settingRow}>
                      <View style={styles.settingInfo}>
                        <Text style={styles.settingLabel}>Retry points over 30 mm</Text>
                        <Text style={styles.settingDescription}>
                          Reverses and retries once if a stop is over 30 mm. When OFF, 31–35 mm asks to mark or skip.
                        </Text>
                      </View>
                    </View>

                    {isRetryMissionLocked && (
                      <View style={styles.warningBox}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <AppIcon name="warning" size="xs" color="#B45309" />
                          <Text style={styles.warningText}>
                            Stop the mission to change
                          </Text>
                        </View>
                      </View>
                    )}
                  </View>

                  <View style={styles.detailCard}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardHeaderLeft}>
                        <View style={styles.cardHeaderIconBadge}>
                          <AppIcon name="categoryMission" size="lg" color="#1475EE" />
                        </View>
                        <View>
                          <Text style={styles.cardEyebrow}>MARKING POLE</Text>
                          <Text style={styles.cardTitle}>Pole Tilt Correction</Text>
                        </View>
                      </View>
                      {isSavingTilt && <ActivityIndicator color="#1475EE" />}
                    </View>

                    <View style={styles.settingRow}>
                      <View style={[styles.settingInfo, { paddingRight: 12 }]}>
                        <Text style={styles.settingLabel}>Slope Tilt Correction</Text>
                        <Text style={styles.settingDescription}>
                          Pole stays at motor 0 while driving. At each point the IMU levels the pole vertical above the mark.
                        </Text>
                      </View>
                      <Switch
                        value={slopeTiltEnabled ?? true}
                        onValueChange={(value) => void handleTiltToggle("slope", value)}
                        disabled={
                          isSavingTilt ||
                          connectionState !== "connected" ||
                          slopeTiltEnabled === null ||
                          isRetryMissionLocked
                        }
                        trackColor={{ false: "#CBD5E1", true: "#1475EE" }}
                        thumbColor="#FFFFFF"
                        accessibilityLabel="Slope Tilt Correction"
                      />
                    </View>

                    <View style={styles.divider} />

                    <View style={styles.settingRow}>
                      <View style={[styles.settingInfo, { paddingRight: 12 }]}>
                        <Text style={styles.settingLabel}>Along Correction Tilt</Text>
                        <Text style={styles.settingDescription}>
                          Pole stays at motor 0 while driving. At each point it tilts along the driving direction to remove along-track error.
                        </Text>
                      </View>
                      <Switch
                        value={alongTiltEnabled ?? false}
                        onValueChange={(value) => void handleTiltToggle("along", value)}
                        disabled={
                          isSavingTilt ||
                          connectionState !== "connected" ||
                          alongTiltEnabled === null ||
                          isRetryMissionLocked
                        }
                        trackColor={{ false: "#CBD5E1", true: "#1475EE" }}
                        thumbColor="#FFFFFF"
                        accessibilityLabel="Along Correction Tilt"
                      />
                    </View>

                    {isRetryMissionLocked && (
                      <View style={styles.warningBox}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <AppIcon name="warning" size="xs" color="#B45309" />
                          <Text style={styles.warningText}>
                            Stop the mission to change
                          </Text>
                        </View>
                      </View>
                    )}
                  </View>

                  <View style={styles.detailCard}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardHeaderLeft}>
                        <View style={styles.cardHeaderIconBadge}>
                          <AppIcon name="categoryMission" size="lg" color="#1475EE" />
                        </View>
                        <View>
                          <Text style={styles.cardEyebrow}>MISSION</Text>
                          <Text style={styles.cardTitle}>Mission Speeds</Text>
                        </View>
                      </View>
                      {isSavingSpeeds && <ActivityIndicator color="#1475EE" />}
                    </View>

                    <Text style={styles.cardDescription}>
                      Set rover autonomous forward cruise (0.20–1.00 m/s) and reverse retry speed (0.10–0.30 m/s).
                    </Text>

                    <View style={styles.speedRowCard}>
                      <View style={styles.speedInfo}>
                        <Text style={styles.settingLabel}>Cruise speed</Text>
                        <Text style={styles.speedRangeHint}>Range: 0.20 – 1.00 m/s · Step 0.05</Text>
                      </View>
                      <View style={styles.speedStepper}>
                        <TouchableOpacity
                          style={[
                            styles.speedStepButton,
                            (isSavingSpeeds ||
                              isRetryMissionLocked ||
                              connectionState !== "connected" ||
                              cruiseMps === null ||
                              cruiseMps <= 0.2) &&
                              styles.disabledControl,
                          ]}
                          disabled={
                            isSavingSpeeds ||
                            isRetryMissionLocked ||
                            connectionState !== "connected" ||
                            cruiseMps === null ||
                            cruiseMps <= 0.2
                          }
                          onPress={() => void handleSpeedStep("cruise_mps", -0.05)}
                          accessibilityRole="button"
                          accessibilityLabel="Decrease cruise speed"
                        >
                          <Text style={styles.speedStepButtonText}>−0.05</Text>
                        </TouchableOpacity>
                        <View style={styles.speedValuePill}>
                          <Text style={styles.speedValueText}>
                            {cruiseMps !== null ? `${cruiseMps.toFixed(2)} m/s` : "—"}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={[
                            styles.speedStepButton,
                            (isSavingSpeeds ||
                              isRetryMissionLocked ||
                              connectionState !== "connected" ||
                              cruiseMps === null ||
                              cruiseMps >= 1.0) &&
                              styles.disabledControl,
                          ]}
                          disabled={
                            isSavingSpeeds ||
                            isRetryMissionLocked ||
                            connectionState !== "connected" ||
                            cruiseMps === null ||
                            cruiseMps >= 1.0
                          }
                          onPress={() => void handleSpeedStep("cruise_mps", 0.05)}
                          accessibilityRole="button"
                          accessibilityLabel="Increase cruise speed"
                        >
                          <Text style={styles.speedStepButtonText}>+0.05</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={[styles.speedRowCard, { marginTop: 10 }]}>
                      <View style={styles.speedInfo}>
                        <Text style={styles.settingLabel}>Reverse speed</Text>
                        <Text style={styles.speedRangeHint}>Range: 0.10 – 0.30 m/s · Step 0.05</Text>
                      </View>
                      <View style={styles.speedStepper}>
                        <TouchableOpacity
                          style={[
                            styles.speedStepButton,
                            (isSavingSpeeds ||
                              isRetryMissionLocked ||
                              connectionState !== "connected" ||
                              reverseSpeedMps === null ||
                              reverseSpeedMps <= 0.1) &&
                              styles.disabledControl,
                          ]}
                          disabled={
                            isSavingSpeeds ||
                            isRetryMissionLocked ||
                            connectionState !== "connected" ||
                            reverseSpeedMps === null ||
                            reverseSpeedMps <= 0.1
                          }
                          onPress={() => void handleSpeedStep("reverse_speed_mps", -0.05)}
                          accessibilityRole="button"
                          accessibilityLabel="Decrease reverse speed"
                        >
                          <Text style={styles.speedStepButtonText}>−0.05</Text>
                        </TouchableOpacity>
                        <View style={styles.speedValuePill}>
                          <Text style={styles.speedValueText}>
                            {reverseSpeedMps !== null ? `${reverseSpeedMps.toFixed(2)} m/s` : "—"}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={[
                            styles.speedStepButton,
                            (isSavingSpeeds ||
                              isRetryMissionLocked ||
                              connectionState !== "connected" ||
                              reverseSpeedMps === null ||
                              reverseSpeedMps >= 0.3) &&
                              styles.disabledControl,
                          ]}
                          disabled={
                            isSavingSpeeds ||
                            isRetryMissionLocked ||
                            connectionState !== "connected" ||
                            reverseSpeedMps === null ||
                            reverseSpeedMps >= 0.3
                          }
                          onPress={() => void handleSpeedStep("reverse_speed_mps", 0.05)}
                          accessibilityRole="button"
                          accessibilityLabel="Increase reverse speed"
                        >
                          <Text style={styles.speedStepButtonText}>+0.05</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {isRetryMissionLocked && (
                      <View style={styles.warningBox}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <AppIcon name="warning" size="xs" color="#B45309" />
                          <Text style={styles.warningText}>
                            Stop the mission to change
                          </Text>
                        </View>
                      </View>
                    )}
                  </View>

                  <View style={styles.detailCard}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardHeaderLeft}>
                        <View style={styles.cardHeaderIconBadge}>
                          <AppIcon name="categoryMission" size="lg" color="#1475EE" />
                        </View>
                        <View>
                          <Text style={styles.cardEyebrow}>MARKING POLE</Text>
                          <Text style={styles.cardTitle}>Pole Tilt Correction</Text>
                        </View>
                      </View>
                      {isSavingTilt && <ActivityIndicator color="#1475EE" />}
                    </View>

                    <View style={styles.settingRow}>
                      <View style={[styles.settingInfo, { paddingRight: 12 }]}>
                        <Text style={styles.settingLabel}>Slope Tilt Correction</Text>
                        <Text style={styles.settingDescription}>
                          Pole stays at motor 0 while driving. At each point the IMU levels the pole vertical above the mark.
                        </Text>
                      </View>
                      <Switch
                        value={slopeTiltEnabled ?? true}
                        onValueChange={(value) => void handleTiltToggle("slope", value)}
                        disabled={
                          isSavingTilt ||
                          connectionState !== "connected" ||
                          slopeTiltEnabled === null ||
                          isRetryMissionLocked
                        }
                        trackColor={{ false: "#CBD5E1", true: "#1475EE" }}
                        thumbColor="#FFFFFF"
                        accessibilityLabel="Slope Tilt Correction"
                      />
                    </View>

                    <View style={styles.divider} />

                    <View style={styles.settingRow}>
                      <View style={[styles.settingInfo, { paddingRight: 12 }]}>
                        <Text style={styles.settingLabel}>Along Correction Tilt</Text>
                        <Text style={styles.settingDescription}>
                          Pole stays at motor 0 while driving. At each point it tilts along the driving direction to remove along-track error.
                        </Text>
                      </View>
                      <Switch
                        value={alongTiltEnabled ?? false}
                        onValueChange={(value) => void handleTiltToggle("along", value)}
                        disabled={
                          isSavingTilt ||
                          connectionState !== "connected" ||
                          alongTiltEnabled === null ||
                          isRetryMissionLocked
                        }
                        trackColor={{ false: "#CBD5E1", true: "#1475EE" }}
                        thumbColor="#FFFFFF"
                        accessibilityLabel="Along Correction Tilt"
                      />
                    </View>

                    {isRetryMissionLocked && (
                      <View style={styles.warningBox}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <AppIcon name="warning" size="xs" color="#B45309" />
                          <Text style={styles.warningText}>
                            Stop the mission to change
                          </Text>
                        </View>
                      </View>
                    )}
                  </View>

                  <View style={styles.detailCard}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardHeaderLeft}>
                        <View style={styles.cardHeaderIconBadge}>
                          <AppIcon
                            name={missionMarkingTool === "LASER" ? "toolLaser" : "toolSpray"}
                            size="lg"
                            color="#1475EE"
                          />
                        </View>
                        <View>
                          <Text style={styles.cardEyebrow}>MARKING ACTUATOR</Text>
                          <Text style={styles.cardTitle}>Marking Tool</Text>
                        </View>
                      </View>
                      {isSavingMarkingTool && <ActivityIndicator color="#1475EE" />}
                    </View>

                    <Text style={styles.cardDescription}>
                      Choose whether the rover marks points with the Spray valve or the AUX2 Laser pointer.
                    </Text>

                    <View style={styles.segmentedContainer}>
                      {(["SPRAY", "LASER"] as const).map((toolOption) => {
                        const active = missionMarkingTool === toolOption;
                        return (
                          <TouchableOpacity
                            key={toolOption}
                            style={[
                              styles.segmentedButton,
                              active && styles.segmentedButtonActive,
                              (isRetryMissionLocked ||
                                isSavingMarkingTool ||
                                connectionState !== "connected") &&
                                styles.disabledControl,
                            ]}
                            disabled={
                              isRetryMissionLocked ||
                              isSavingMarkingTool ||
                              connectionState !== "connected"
                            }
                            onPress={() => void handleSelectTool(toolOption)}
                            accessibilityRole="button"
                            accessibilityLabel={`Select ${toolOption} marking tool`}
                            accessibilityState={{ selected: active }}
                          >
                            <AppIcon
                              name={toolOption === "LASER" ? "toolLaser" : "toolSpray"}
                              size="sm"
                              color={active ? "#FFFFFF" : "#475569"}
                            />
                            <Text
                              style={[
                                styles.segmentedButtonText,
                                active && styles.segmentedButtonTextActive,
                              ]}
                            >
                              {toolOption}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {missionDefaultSummary ? (
                      <Text style={styles.speedRangeHint}>{missionDefaultSummary}</Text>
                    ) : null}

                    {missionMarkingTool === "LASER" && (
                      <View style={styles.laserInfoCard}>
                        <View style={styles.laserInfoHeader}>
                          <AppIcon name="laserInfo" size="sm" color="#B45309" />
                          <Text style={styles.laserInfoTitle}>Laser Mode Active</Text>
                        </View>
                        <Text style={styles.laserInfoText}>
                          {`Laser works in both AUTO (ON for ${autoLaserOnSec} s, then drives on) and MANUAL (stays ON until STOP/NEXT).`}
                        </Text>
                      </View>
                    )}

                    <View style={[styles.speedRowCard, { marginTop: 10 }]}>
                      <View style={styles.speedInfo}>
                        <Text style={styles.settingLabel}>Laser time (s)</Text>
                        <Text style={styles.speedRangeHint}>
                          AUTO + LASER hold per point (1 – 60 s, allowed anytime)
                        </Text>
                      </View>
                      <View style={styles.speedStepper}>
                        <TouchableOpacity
                          style={[
                            styles.speedStepButton,
                            (isSavingLaserTime ||
                              connectionState !== "connected" ||
                              autoLaserOnSec <= 1) &&
                              styles.disabledControl,
                          ]}
                          disabled={
                            isSavingLaserTime ||
                            connectionState !== "connected" ||
                            autoLaserOnSec <= 1
                          }
                          onPress={() => handleStepLaserTime(-1)}
                          accessibilityRole="button"
                          accessibilityLabel="Decrease laser time"
                        >
                          <Text style={styles.speedStepButtonText}>-1</Text>
                        </TouchableOpacity>
                        <TextInput
                          style={[styles.laserPwmInput, { width: 64, textAlign: "center" }]}
                          value={laserTimeText}
                          onFocus={() => {
                            isEditingLaserTimeRef.current = true;
                          }}
                          onBlur={() => {
                            isEditingLaserTimeRef.current = false;
                          }}
                          onChangeText={setLaserTimeText}
                          keyboardType="decimal-pad"
                          maxLength={5}
                          editable={connectionState === "connected" && !isSavingLaserTime}
                          accessibilityLabel="AUTO laser time in seconds"
                        />
                        <TouchableOpacity
                          style={[
                            styles.speedStepButton,
                            (isSavingLaserTime ||
                              connectionState !== "connected" ||
                              autoLaserOnSec >= 60) &&
                              styles.disabledControl,
                          ]}
                          disabled={
                            isSavingLaserTime ||
                            connectionState !== "connected" ||
                            autoLaserOnSec >= 60
                          }
                          onPress={() => handleStepLaserTime(1)}
                          accessibilityRole="button"
                          accessibilityLabel="Increase laser time"
                        >
                          <Text style={styles.speedStepButtonText}>+1</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.laserPwmSaveBtn,
                            (connectionState !== "connected" || isSavingLaserTime) &&
                              styles.disabledControl,
                          ]}
                          disabled={connectionState !== "connected" || isSavingLaserTime}
                          onPress={() => void handleSaveLaserTime()}
                          accessibilityRole="button"
                          accessibilityLabel="Save laser time"
                        >
                          {isSavingLaserTime ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text style={styles.laserPwmSaveText}>Save</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>

                    {isRetryMissionLocked && (
                      <View style={styles.warningBox}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <AppIcon name="warning" size="xs" color="#B45309" />
                          <Text style={styles.warningText}>
                            Stop the mission to change
                          </Text>
                        </View>
                      </View>
                    )}
                  </View>

                  <View style={styles.detailCard}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardHeaderLeft}>
                        <View style={styles.cardHeaderIconBadge}>
                          <AppIcon name="toolLaser" size="lg" color="#1475EE" />
                        </View>
                        <View>
                          <Text style={styles.cardEyebrow}>AUX2 · MARKING LASER</Text>
                          <Text style={styles.cardTitle}>Laser Control & PWM</Text>
                        </View>
                      </View>
                      <View
                        style={[
                          styles.statusBadge,
                          sprayActuator.laserOn
                            ? styles.statusBadgeOn
                            : styles.statusBadgeOff,
                        ]}
                      >
                        <Text style={styles.statusBadgeText}>
                          {sprayActuator.laserBlinking
                            ? "BLINKING"
                            : sprayActuator.laserOn
                              ? "ON"
                              : "OFF"}
                        </Text>
                      </View>
                    </View>

                    {sprayActuator.laserManualOn && (
                      <View style={styles.infoWell}>
                        <Text style={styles.infoWellText}>
                          {sprayActuator.manualDeadlineRemainingSec !== null
                            ? `Operator laser ON · Auto-off in ${Math.ceil(sprayActuator.manualDeadlineRemainingSec)} s`
                            : "Operator laser ON"}
                        </Text>
                      </View>
                    )}

                    <View style={styles.laserButtonRow}>
                      <TouchableOpacity
                        style={[
                          styles.laserActionBtn,
                          styles.laserOnBtn,
                          (isRetryMissionLocked ||
                            sprayActuator.isLaserBusy ||
                            connectionState !== "connected") &&
                            styles.disabledControl,
                        ]}
                        disabled={
                          isRetryMissionLocked ||
                          sprayActuator.isLaserBusy ||
                          connectionState !== "connected"
                        }
                        onPress={() => void sprayActuator.turnOnLaser()}
                        accessibilityRole="button"
                        accessibilityLabel="Turn laser on"
                      >
                        <Text style={styles.laserActionBtnText}>Laser ON</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.laserActionBtn,
                          styles.laserOffBtn,
                          (sprayActuator.isLaserBusy || connectionState !== "connected") &&
                            styles.disabledControl,
                        ]}
                        disabled={
                          sprayActuator.isLaserBusy || connectionState !== "connected"
                        }
                        onPress={() => void sprayActuator.turnOffLaser()}
                        accessibilityRole="button"
                        accessibilityLabel="Turn laser off"
                      >
                        <Text style={styles.laserOffBtnText}>Laser OFF</Text>
                      </TouchableOpacity>
                    </View>

                    {sprayActuator.laserError && (
                      <View style={styles.dangerBox}>
                        <Text style={styles.dangerText}>{sprayActuator.laserError}</Text>
                      </View>
                    )}

                    <View style={styles.divider} />

                    <Text style={styles.subLabel}>Laser PWM (1000–2000 µs)</Text>
                    <View style={styles.laserPwmRow}>
                      <View style={styles.laserPwmField}>
                        <Text style={styles.speedRangeHint}>ON µs</Text>
                        <TextInput
                          style={styles.laserPwmInput}
                          value={laserOnPwmText}
                          onChangeText={setLaserOnPwmText}
                          keyboardType="number-pad"
                          maxLength={4}
                          editable={connectionState === "connected" && !sprayActuator.isSavingLaserPwm}
                          accessibilityLabel="Laser ON PWM microseconds"
                        />
                      </View>
                      <View style={styles.laserPwmField}>
                        <Text style={styles.speedRangeHint}>OFF µs</Text>
                        <TextInput
                          style={styles.laserPwmInput}
                          value={laserOffPwmText}
                          onChangeText={setLaserOffPwmText}
                          keyboardType="number-pad"
                          maxLength={4}
                          editable={connectionState === "connected" && !sprayActuator.isSavingLaserPwm}
                          accessibilityLabel="Laser OFF PWM microseconds"
                        />
                      </View>
                      <TouchableOpacity
                        style={[
                          styles.laserPwmSaveBtn,
                          (connectionState !== "connected" || sprayActuator.isSavingLaserPwm) &&
                            styles.disabledControl,
                        ]}
                        disabled={connectionState !== "connected" || sprayActuator.isSavingLaserPwm}
                        onPress={() => void handleSaveLaserPwm()}
                        accessibilityRole="button"
                        accessibilityLabel="Save laser PWM"
                      >
                        {sprayActuator.isSavingLaserPwm ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={styles.laserPwmSaveText}>Save PWM</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                    <Text style={[styles.speedRangeHint, { marginTop: 6 }]}>
                      The laser lights at 1200 µs and above
                    </Text>
                  </View>

                  <View style={styles.detailCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardHeaderLeft}>
                      <View style={styles.cardHeaderIconBadge}>
                        <AppIcon name="toolSpray" size="lg" color="#1475EE" />
                      </View>
                      <View>
                        <Text style={styles.cardEyebrow}>ACTUATOR CALIBRATION</Text>
                        <Text style={styles.cardTitle}>Spray Calibration & PWM</Text>
                      </View>
                    </View>
                  </View>

                  <Text style={styles.cardDescription}>
                    Configure and test physical spray servo pulse parameters (PRESS and RELEASE PWM) and hold duration.
                  </Text>

                  {/* Inline Spray Actuator Card */}
                  <SprayActuatorCard
                    draftServoEnabled={sprayActuator.draftServoEnabled}
                    onToggleEnabled={sprayActuator.setDraftServoEnabled}
                    draftDurationMs={sprayActuator.draftDurationMs}
                    onAdjustDuration={sprayActuator.adjustDuration}
                    onSetDirectDuration={sprayActuator.setDirectDuration}
                    isDirty={sprayActuator.isDirty}
                    channel={sprayActuator.channel}
                    pressPwmUs={sprayActuator.pressPwmUs}
                    releasePwmUs={sprayActuator.releasePwmUs}
                    draftPressPwmUs={sprayActuator.draftPressPwmUs}
                    draftReleasePwmUs={sprayActuator.draftReleasePwmUs}
                    onChangePressPwm={sprayActuator.setDraftPressPwmUs}
                    onChangeReleasePwm={sprayActuator.setDraftReleasePwmUs}
                    pwmError={sprayActuator.pwmError}
                    sprayValueSource={sprayActuator.sprayValueSource}
                    configLoaded={sprayActuator.configLoaded}
                    isLoadingConfig={sprayActuator.isLoadingConfig}
                    isOnline={connectionState === "connected"}
                    canTestSpray={sprayActuator.canTestSpray}
                    disabledTestReason={sprayActuator.disabledTestReason}
                    isTesting={sprayActuator.isTesting}
                    testStatus={sprayActuator.testStatus}
                    testErrorMessage={sprayActuator.testErrorMessage}
                    onExecuteTest={sprayActuator.executeSprayTest}
                  />

                  <TouchableOpacity
                    style={[
                      styles.primaryActionButton,
                      (isMissionActive ||
                        isSavingMissionMode ||
                        (missionMarkingTool === "SPRAY" && !sprayActuator.draftServoEnabled)) &&
                        styles.disabledControl,
                    ]}
                    onPress={() => void handleSaveMissionMode()}
                    disabled={
                      isMissionActive ||
                      isSavingMissionMode ||
                      (missionMarkingTool === "SPRAY" && !sprayActuator.draftServoEnabled)
                    }
                  >
                    {isSavingMissionMode ? (
                      <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 8 }} />
                    ) : (
                      <AppIcon name="save" size="md" color="#FFFFFF" style={{ marginRight: 8 }} />
                    )}
                    <Text style={styles.primaryActionText}>
                      {isSavingMissionMode
                        ? "Saving Defaults..."
                        : missionMarkingTool === "LASER"
                          ? "Save Laser Mode as Rover Default"
                          : "Save Spray Settings as Rover Default"}
                    </Text>
                  </TouchableOpacity>

                  {isMissionActive && (
                    <View style={styles.warningBox}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <AppIcon name="warning" size="xs" color="#B45309" />
                        <Text style={styles.warningText}>
                          Stop the mission before changing its default mode
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
                </>
              )}

              {/* 4. Obstacle Safety Category */}
              {selectedCategory === "obstacle" && (
                <View style={styles.detailCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardHeaderLeft}>
                      <View style={styles.cardHeaderIconBadge}>
                        <AppIcon name="categoryObstacle" size="lg" color="#DC2626" />
                      </View>
                      <View>
                        <Text style={styles.cardEyebrow}>COLLISION AVOIDANCE</Text>
                        <Text style={styles.cardTitle}>Obstacle Detection</Text>
                      </View>
                    </View>
                    {isLoadingObstacle ? (
                      <ActivityIndicator color="#1475EE" />
                    ) : (
                      <Switch
                        value={obstacleStatus?.enabled ?? false}
                        onValueChange={handleObstacleDetectionToggle}
                        disabled={!obstacleStatus}
                        trackColor={{ false: "#CBD5E1", true: "#1475EE" }}
                        thumbColor="#FFFFFF"
                      />
                    )}
                  </View>

                  <View style={styles.settingRow}>
                    <View style={styles.settingInfo}>
                      <Text style={styles.settingLabel}>Stop for obstacles ahead</Text>
                      <Text style={styles.settingDescription}>
                        {obstacleStatus && obstacleStatus.danger_mm !== null && obstacleStatus.warning_mm !== null
                          ? `Pauses the mission at ≤ ${formatMetres(obstacleStatus.danger_mm)} · announces at ≤ ${formatMetres(obstacleStatus.warning_mm)}`
                          : "Pauses the mission when something is close ahead in the forward corridor"}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.obstacleReadingCard}>
                    <View
                      style={[
                        styles.obstacleDot,
                        { backgroundColor: obstacleZoneColor(obstacleStatus) },
                      ]}
                    />
                    <Text style={styles.obstacleReadingText}>
                      {obstacleStatusError && !obstacleStatus
                        ? `Sensor status unavailable: ${obstacleStatusError}`
                        : obstacleReadingText(obstacleStatus)}
                    </Text>
                  </View>

                  {obstacleStatus && !obstacleStatus.healthy && (
                    <View style={styles.warningBox}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <AppIcon name="warning" size="xs" color="#B45309" />
                        <Text style={styles.warningText}>
                          Sensor not reporting
                          {obstacleStatus.serial_error ? `: ${obstacleStatus.serial_error}` : ""}.
                          {obstacleStatus.enabled
                            ? " Missions continue WITHOUT obstacle protection."
                            : ""}
                        </Text>
                      </View>
                    </View>
                  )}

                  {obstacleStatus?.enabled && obstacleStatus.zone === "danger" && (
                    <View style={styles.dangerBox}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <AppIcon name="danger" size="xs" color="#DC2626" />
                        <Text style={styles.dangerText}>
                          START, RESUME and NEXT are blocked while something is inside
                          the stop distance. Clear the path first.
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
              )}

              {/* 5. Voice Feedback Category */}
              {selectedCategory === "voice" && (
                <View style={styles.detailCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardHeaderLeft}>
                      <View style={styles.cardHeaderIconBadge}>
                        <AppIcon name="categoryVoice" size="lg" color="#1475EE" />
                      </View>
                      <View>
                        <Text style={styles.cardEyebrow}>AUDITORY TELEMETRY</Text>
                        <Text style={styles.cardTitle}>Voice Settings</Text>
                      </View>
                    </View>
                    <Switch
                      value={ttsEnabled}
                      onValueChange={handleTTSToggle}
                      disabled={isLoadingTTS}
                      trackColor={{ false: "#CBD5E1", true: "#1475EE" }}
                      thumbColor="#FFFFFF"
                    />
                  </View>

                  <View style={styles.settingRow}>
                    <View style={styles.settingInfo}>
                      <Text style={styles.settingLabel}>Enable Voice Feedback</Text>
                      <Text style={styles.settingDescription}>
                        Hear spoken mission updates, status announcements, and warnings
                      </Text>
                    </View>
                  </View>

                  {ttsEnabled && (
                    <>
                      <View style={styles.divider} />

                      <Text style={styles.subLabel}>Voice Gender</Text>
                      <View style={styles.segmentedContainer}>
                        {(["male", "female"] as const).map((g) => {
                          const isSelected = ttsGender === g;
                          return (
                            <TouchableOpacity
                              key={g}
                              style={[
                                styles.segmentedButton,
                                isSelected && styles.segmentedButtonActive,
                              ]}
                              onPress={() => handleGenderChange(g)}
                              disabled={isLoadingTTS}
                            >
                              <AppIcon
                                name={g === "male" ? "genderMale" : "genderFemale"}
                                size="sm"
                                color={isSelected ? "#FFFFFF" : "#475569"}
                                style={{ marginRight: 6 }}
                              />
                              <Text
                                style={[
                                  styles.segmentedButtonText,
                                  isSelected && styles.segmentedButtonTextActive,
                                ]}
                              >
                                {g === "male" ? "Male Voice" : "Female Voice"}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      <Text style={[styles.subLabel, { marginTop: 14 }]}>Language</Text>
                      <View style={styles.segmentedContainer}>
                        {(["en", "ta", "hi"] as const).map((lang) => {
                          const isSelected = ttsLanguage === lang;
                          const isSupported = ttsSupportedLanguages.includes(lang);
                          return (
                            <TouchableOpacity
                              key={lang}
                              style={[
                                styles.segmentedButton,
                                isSelected && styles.segmentedButtonActive,
                                !isSupported && { opacity: 0.45 },
                              ]}
                              onPress={() => handleLanguageChange(lang)}
                              disabled={isLoadingTTS || !isSupported}
                            >
                              <Text
                                style={[
                                  styles.segmentedButtonText,
                                  isSelected && styles.segmentedButtonTextActive,
                                ]}
                              >
                                {isSupported ? getLanguageLabel(lang) : `${getLanguageLabel(lang)} (N/A)`}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      <Text style={[styles.subLabel, { marginTop: 14 }]}>
                        Audio Output Device {ttsRunning === false ? "(service stopped)" : ""}
                      </Text>
                      <View style={{ flexDirection: "row", gap: 8, alignItems: "center", marginBottom: 4 }}>
                        <TextInput
                          style={[
                            styles.segmentedContainer,
                            {
                              flex: 1,
                              paddingHorizontal: 10,
                              paddingVertical: 8,
                              color: "#0F172A",
                              fontSize: 12,
                            },
                          ]}
                          value={ttsAudioDevice}
                          onChangeText={setTtsAudioDevice}
                          placeholder="plughw:CARD=Speaker,DEV=0"
                          placeholderTextColor="#94A3B8"
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                        <TouchableOpacity
                          style={[styles.segmentedButton, styles.segmentedButtonActive, { flex: 0, paddingHorizontal: 14 }]}
                          onPress={handleSaveAudioDevice}
                          disabled={isLoadingTTS}
                        >
                          <Text style={[styles.segmentedButtonText, styles.segmentedButtonTextActive]}>
                            Apply
                          </Text>
                        </TouchableOpacity>
                      </View>

                      <TouchableOpacity
                        style={styles.testVoiceButton}
                        onPress={handleTestTTS}
                        disabled={isLoadingTTS}
                      >
                        <AppIcon name="audioTest" size="sm" color="#1475EE" style={{ marginRight: 6 }} />
                        <Text style={styles.testVoiceButtonText}>Test Voice Output</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              )}

              {/* 6. LED Controller Category */}
              {selectedCategory === "led" && (
                <View style={styles.detailCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardHeaderLeft}>
                      <View style={styles.cardHeaderIconBadge}>
                        <AppIcon name="categoryLed" size="lg" color="#F59E0B" />
                      </View>
                      <View>
                        <Text style={styles.cardEyebrow}>CHASSIS LIGHTING</Text>
                        <Text style={styles.cardTitle}>LED Controller</Text>
                      </View>
                    </View>
                    <Switch
                      value={ledEnabled}
                      onValueChange={handleLedToggle}
                      disabled={isLoadingLed}
                      trackColor={{ false: "#CBD5E1", true: "#F59E0B" }}
                      thumbColor="#FFFFFF"
                    />
                  </View>

                  <View style={styles.settingRow}>
                    <View style={styles.settingInfo}>
                      <Text style={styles.settingLabel}>Enable LED Indicator Lights</Text>
                      <Text style={styles.settingDescription}>
                        Control high-visibility status LED indicators mounted on the rover body
                      </Text>
                    </View>
                  </View>

                  {lastLedUpdate ? (
                    <View style={styles.infoWell}>
                      <Text style={styles.infoWellText}>
                        Last confirmed by rover: {lastLedUpdate}
                      </Text>
                    </View>
                  ) : null}
                </View>
              )}

              {/* 7. Appearance Category */}
              {selectedCategory === "appearance" && <AppearanceSettingsCard />}

              {/* 8. MAVLink Parameters Category */}
              {ENABLE_MAVLINK_PARAMS && selectedCategory === "mavlink" && (
                <View style={styles.detailCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardHeaderLeft}>
                      <View style={styles.cardHeaderIconBadge}>
                        <AppIcon name="categoryMavlink" size="lg" color="#1475EE" />
                      </View>
                      <View>
                        <Text style={styles.cardEyebrow}>AUTOPILOT CONFIGURATION</Text>
                        <Text style={styles.cardTitle}>MAVLink Parameters</Text>
                      </View>
                    </View>
                  </View>

                  <Text style={styles.cardDescription}>
                    Inspect and configure low-level ArduRover autopilot parameters grouped by subsystems (NAVL1, ATC_STR, WP, GPS).
                  </Text>

                  <TouchableOpacity
                    style={styles.configureTile}
                    onPress={() => setShowParamBrowser(true)}
                    disabled={connectionState !== "connected"}
                  >
                    <View style={styles.configureTileIconWrap}>
                      <AppIcon name="paramBrowser" size="lg" color="#1475EE" />
                    </View>
                    <View style={styles.configureTileContent}>
                      <Text style={styles.configureTileTitle}>
                        Browse & Edit Parameters
                      </Text>
                      <Text style={styles.configureTileDescription}>
                        {connectionState !== "connected"
                          ? "Connect to rover to access parameters"
                          : "View and modify ArduRover parameters by group"}
                      </Text>
                    </View>
                    <View style={styles.chevronCircle}>
                      <AppIcon name="chevronRight" size="sm" color="#94A3B8" />
                    </View>
                  </TouchableOpacity>

                  {connectionState === "connected" && (
                    <View style={[styles.infoWell, { marginTop: 14 }]}>
                      <Text style={styles.infoWellText}>
                        Tip: Use group filters inside the browser to find params faster (NAVL1, ATC_STR, WP, etc.)
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </ScrollView>
          )}
        </View>
      </View>

      {/* Bottom Footer */}
      <View style={styles.footer}>
        <TouchableOpacity
          style={styles.logoutButton}
          onPress={handleLogout}
          accessibilityRole="button"
          accessibilityLabel="Logout from rover"
        >
          <Text style={styles.logoutButtonText}>Logout</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.doneButton}
          onPress={handleRequestClose}
          accessibilityRole="button"
          accessibilityLabel="Close settings"
        >
          <Text style={styles.doneButtonText}>Done</Text>
        </TouchableOpacity>
      </View>

      {/* MAVLink Param Browser Modal */}
      {ENABLE_MAVLINK_PARAMS && (
        <ParamBrowserModal
          visible={showParamBrowser}
          onClose={() => setShowParamBrowser(false)}
        />
      )}
    </SafeAreaView>
    </Modal>
  );
};

// Wrap with React.memo to prevent unnecessary re-renders
// Only re-render when visible or onClose changes
export const SettingsScreen = React.memo(
  SettingsScreenComponent,
  (prevProps, nextProps) => {
    return (
      prevProps.visible === nextProps.visible &&
      prevProps.onClose === nextProps.onClose
    );
  },
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: "100%",
    height: "100%",
    backgroundColor: "#F1F5F9",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 24,
    paddingVertical: 14,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#D8E0EA",
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  headerIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#EAF3FF",
    borderWidth: 1,
    borderColor: "#D6E6FF",
    justifyContent: "center",
    alignItems: "center",
  },
  headerIconText: {
    fontSize: 20,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#10244B",
    letterSpacing: -0.2,
  },
  onlineBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#E6F8F1",
    borderWidth: 1,
    borderColor: "#A7F3D0",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
    gap: 5,
  },
  onlineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "#16B980",
  },
  onlineBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    color: "#059669",
    letterSpacing: 0.5,
  },
  headerSubtitle: {
    color: "#526B93",
    fontSize: 12,
    fontWeight: "500",
    marginTop: 2,
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: "#F1F5F9",
    borderWidth: 1,
    borderColor: "#D8E0EA",
    justifyContent: "center",
    alignItems: "center",
  },
  closeButtonText: {
    fontSize: 16,
    color: "#526B93",
    fontWeight: "700",
    lineHeight: 18,
  },
  bodySplit: {
    flex: 1,
    flexDirection: "row",
    overflow: "hidden",
  },
  sidebar: {
    width: 250,
    backgroundColor: "#FFFFFF",
    borderRightWidth: 1,
    borderRightColor: "#D8E0EA",
    paddingVertical: 14,
    paddingHorizontal: 12,
  },
  sidebarHeading: {
    fontSize: 11,
    fontWeight: "800",
    color: "#6681AD",
    letterSpacing: 0.8,
    paddingHorizontal: 8,
    marginBottom: 8,
  },
  sidebarList: {
    paddingBottom: 20,
    gap: 4,
  },
  sidebarItem: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "transparent",
  },
  sidebarItemActive: {
    backgroundColor: "#EAF3FF",
    borderColor: "#D6E6FF",
  },
  sidebarItemIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#F1F5F9",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
  },
  sidebarItemIconWrapActive: {
    backgroundColor: "#D6E6FF",
  },
  sidebarItemIcon: {
    fontSize: 17,
  },
  sidebarItemTextContainer: {
    flex: 1,
  },
  sidebarItemTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#315987",
  },
  sidebarItemTitleActive: {
    color: "#1475EE",
    fontWeight: "800",
  },
  sidebarItemSubtitle: {
    fontSize: 11,
    color: "#889BB7",
    fontWeight: "500",
    marginTop: 1,
  },
  sidebarItemSubtitleActive: {
    color: "#3B82F6",
  },
  sidebarActiveArrow: {
    fontSize: 16,
    fontWeight: "800",
    color: "#1475EE",
    marginLeft: 4,
  },
  detailContainer: {
    flex: 1,
    backgroundColor: "#F8FAFC",
  },
  rtkDetailContainer: {
    flex: 1,
    padding: 16,
  },
  detailScroll: {
    flex: 1,
  },
  detailScrollContent: {
    padding: 24,
    maxWidth: 820,
    width: "100%",
  },
  detailCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#DDE8F7",
    padding: 20,
    shadowColor: "#173563",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
    marginBottom: 16,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  cardHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  cardHeaderIconBadge: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: "#EAF3FF",
    borderWidth: 1,
    borderColor: "#D6E6FF",
    justifyContent: "center",
    alignItems: "center",
  },
  cardHeaderIcon: {
    fontSize: 20,
  },
  cardEyebrow: {
    fontSize: 10,
    fontWeight: "800",
    color: "#6681AD",
    letterSpacing: 0.8,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: "#10244B",
    marginTop: 2,
  },
  cardDescription: {
    fontSize: 13,
    color: "#526B93",
    lineHeight: 19,
    marginBottom: 14,
  },
  statusBadge: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  statusBadgeOn: {
    backgroundColor: "#E6F8F1",
    borderColor: "#A7F3D0",
  },
  statusBadgeOff: {
    backgroundColor: "#F1F5F9",
    borderColor: "#CBD5E1",
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#10244B",
  },
  settingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginVertical: 4,
  },
  settingInfo: {
    flex: 1,
  },
  settingLabel: {
    fontSize: 14,
    fontWeight: "700",
    color: "#10244B",
    marginBottom: 3,
  },
  settingDescription: {
    fontSize: 13,
    color: "#526B93",
    lineHeight: 18,
  },
  divider: {
    height: 1,
    backgroundColor: "#E2E8F0",
    marginVertical: 14,
  },
  configureTile: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F7FAFF",
    borderWidth: 1,
    borderColor: "#D0E1FD",
    borderRadius: 12,
    padding: 14,
  },
  configureTileIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: "#EAF3FF",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  configureTileIcon: {
    fontSize: 18,
  },
  configureTileContent: {
    flex: 1,
  },
  configureTileTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: "#1475EE",
  },
  configureTileDescription: {
    fontSize: 12,
    color: "#526B93",
    marginTop: 2,
  },
  chevronCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#EAF3FF",
    justifyContent: "center",
    alignItems: "center",
  },
  chevronText: {
    fontSize: 16,
    fontWeight: "800",
    color: "#1475EE",
  },
  stopRtkButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFF5F5",
    borderWidth: 1,
    borderColor: "#FED7D7",
    borderRadius: 12,
    padding: 14,
    gap: 12,
  },
  stopRtkButtonIcon: {
    fontSize: 20,
  },
  stopRtkButtonTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: "#E53E3E",
  },
  stopRtkButtonDescription: {
    fontSize: 12,
    color: "#9B2C2C",
    marginTop: 2,
  },
  telemetryWell: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 12,
    padding: 14,
    marginVertical: 12,
  },
  telemetryWellRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  telemetryWellLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#64748B",
  },
  telemetryWellBadge: {
    fontSize: 11,
    fontWeight: "800",
    color: "#1475EE",
    backgroundColor: "#EAF3FF",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: "hidden",
  },
  telemetryWellDivider: {
    height: 1,
    backgroundColor: "#E2E8F0",
    marginVertical: 10,
  },
  telemetryWellGrid: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  telemetryWellItem: {
    flex: 1,
    alignItems: "center",
  },
  telemetryWellItemLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#64748B",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  telemetryWellItemValue: {
    fontSize: 14,
    fontWeight: "800",
    color: "#10244B",
  },
  segmentedContainer: {
    flexDirection: "row",
    backgroundColor: "#F1F5F9",
    borderRadius: 10,
    padding: 4,
    gap: 6,
    marginVertical: 8,
  },
  segmentedButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 6,
  },
  segmentedButtonActive: {
    backgroundColor: "#1475EE",
    shadowColor: "#1475EE",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 2,
  },
  segmentedButtonIcon: {
    fontSize: 14,
  },
  segmentedButtonText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#475569",
  },
  segmentedButtonTextActive: {
    color: "#FFFFFF",
  },
  subLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#315987",
    marginBottom: 6,
    marginTop: 10,
  },
  infoWell: {
    backgroundColor: "#F0FDF4",
    borderWidth: 1,
    borderColor: "#BBF7D0",
    borderRadius: 10,
    padding: 12,
    marginVertical: 8,
  },
  infoWellText: {
    fontSize: 12,
    color: "#166534",
    lineHeight: 17,
    fontWeight: "500",
  },
  primaryActionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1475EE",
    borderRadius: 12,
    paddingVertical: 13,
    marginVertical: 10,
    shadowColor: "#1475EE",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 2,
  },
  primaryActionIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  primaryActionText: {
    fontSize: 14,
    fontWeight: "800",
    color: "#FFFFFF",
  },
  warningBox: {
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: 10,
    padding: 12,
    marginVertical: 8,
  },
  warningText: {
    fontSize: 12,
    color: "#B45309",
    lineHeight: 17,
    fontWeight: "500",
  },
  dangerBox: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 10,
    padding: 12,
    marginVertical: 8,
  },
  dangerText: {
    fontSize: 12,
    color: "#B91C1C",
    lineHeight: 17,
    fontWeight: "500",
  },
  obstacleReadingCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 10,
    padding: 12,
    gap: 10,
    marginVertical: 8,
  },
  obstacleDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  obstacleReadingText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#1E293B",
  },
  testVoiceButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F1F5F9",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 12,
  },
  testVoiceButtonIcon: {
    fontSize: 14,
    marginRight: 6,
  },
  testVoiceButtonText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#1E293B",
  },
  disabledControl: {
    opacity: 0.5,
  },
  successToast: {
    position: "absolute",
    top: 20,
    left: 20,
    right: 20,
    backgroundColor: "#10b981",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
    zIndex: 9999,
  },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: "#D8E0EA",
    paddingHorizontal: 24,
    paddingVertical: 14,
    gap: 14,
  },
  logoutButton: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: "#FFF5F3",
    borderWidth: 1,
    borderColor: "#FFD9D2",
    alignItems: "center",
    justifyContent: "center",
  },
  logoutButtonText: {
    fontSize: 14,
    fontWeight: "800",
    color: "#D94A42",
  },
  doneButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: "#1475EE",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#1475EE",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 2,
  },
  doneButtonText: {
    fontSize: 14,
    fontWeight: "800",
    color: "#FFFFFF",
  },
  laserInfoCard: {
    backgroundColor: "#FFFBEB",
    borderWidth: 1.5,
    borderColor: "#FDE68A",
    borderRadius: 12,
    padding: 14,
    marginVertical: 12,
  },
  laserInfoHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
  },
  laserInfoIcon: {
    fontSize: 16,
  },
  laserInfoTitle: {
    fontSize: 13,
    fontWeight: "900",
    color: "#B45309",
  },
  laserInfoText: {
    fontSize: 12,
    color: "#92400E",
    lineHeight: 18,
  },
  speedRowCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  speedInfo: {
    flex: 1,
  },
  speedRangeHint: {
    fontSize: 12,
    color: "#64748B",
    fontWeight: "600",
  },
  speedStepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  speedStepButton: {
    minWidth: 56,
    height: 36,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  speedStepButtonText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#10244B",
  },
  speedValuePill: {
    minWidth: 88,
    height: 36,
    borderRadius: 8,
    backgroundColor: "#EAF3FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  speedValueText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#1475EE",
  },
  laserButtonRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  laserActionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  laserOnBtn: {
    backgroundColor: "#16B980",
    borderColor: "#148263",
  },
  laserOffBtn: {
    backgroundColor: "#F1F5F9",
    borderColor: "#CBD5E1",
  },
  laserActionBtnText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#FFFFFF",
  },
  laserOffBtnText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#1E293B",
  },
  laserPwmRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
  },
  laserPwmField: {
    flex: 1,
    gap: 4,
  },
  laserPwmInput: {
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    backgroundColor: "#F8FAFC",
    paddingHorizontal: 10,
    fontSize: 14,
    fontWeight: "700",
    color: "#10244B",
  },
  laserPwmSaveBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: "#1475EE",
    alignItems: "center",
    justifyContent: "center",
  },
  laserPwmSaveText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#FFFFFF",
  },
});
