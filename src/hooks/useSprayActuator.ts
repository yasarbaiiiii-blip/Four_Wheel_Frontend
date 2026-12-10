import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, AppStateStatus } from "react-native";
import {
  cancelSprayTest,
  disableSpray,
  enableSpray,
  formatLaserErrorMessage,
  getSprayConfig,
  laserPwmError,
  setLaserConfig,
  setSprayDuration,
  setSprayPwm,
  sprayPwmError,
  testSpray,
  turnLaserOff,
  turnLaserOn,
  SPRAY_DURATION_MAX_SEC,
  SPRAY_PWM_MAX_US,
  SPRAY_PWM_MIN_US,
} from "../services/sprayConfigService";

export const SPRAY_DURATION_MIN_MS = 100;
export const SPRAY_DURATION_MAX_MS = Math.round(SPRAY_DURATION_MAX_SEC * 1000); // 3000 ms
export const SPRAY_DURATION_STEP_MS = 100;

export type SprayTestStatus =
  | "idle"
  | "holding"
  | "pulsing"
  | "success"
  | "error";

export interface UseSprayActuatorOptions {
  connectionState?: string;
  isMissionActive?: boolean;
  isArmed?: boolean;
  groundSpeed?: number; // m/s
  onSuccessMessage?: (msg: string) => void;
}

export function useSprayActuator(options: UseSprayActuatorOptions = {}) {
  const {
    connectionState = "disconnected",
    isMissionActive = false,
    isArmed = false,
    groundSpeed = 0,
    onSuccessMessage,
  } = options;

  // Persisted (saved on rover) state
  const [savedServoEnabled, setSavedServoEnabled] = useState(false);
  const [savedDurationMs, setSavedDurationMs] = useState(500);

  // Local draft state
  const [draftServoEnabled, setDraftServoEnabled] = useState(false);
  const [draftDurationMs, setDraftDurationMs] = useState(500);

  // Hardware telemetry (read-only from rover)
  const [channel, setChannel] = useState(5);
  // Spray PWM: "applied" = what the rover uses now; "saved" = kept for every start; "draft" = being edited here.
  const [pressPwmUs, setPressPwmUs] = useState(2000); // applied
  const [releasePwmUs, setReleasePwmUs] = useState(1500);
  const [savedPressPwmUs, setSavedPressPwmUs] = useState(2000);
  const [savedReleasePwmUs, setSavedReleasePwmUs] = useState(1500);
  const [draftPressPwmUs, setDraftPressPwmUsState] = useState(2000);
  const [draftReleasePwmUs, setDraftReleasePwmUsState] = useState(1500);
  const [sprayValueSource, setSprayValueSource] = useState<string | null>(null);
  const [controllerState, setControllerState] = useState<string | null>(null);

  // Laser state (backend-confirmed via GET /api/spray/status)
  const [laserOn, setLaserOn] = useState(false);
  const [laserManualOn, setLaserManualOn] = useState(false);
  const [laserBlinking, setLaserBlinking] = useState(false);
  const [manualDeadlineRemainingSec, setManualDeadlineRemainingSec] = useState<number | null>(null);
  const [laserOnPwmUs, setLaserOnPwmUs] = useState(2000);
  const [laserOffPwmUs, setLaserOffPwmUs] = useState(1000);
  const [laserValueSource, setLaserValueSource] = useState<string | null>(null);
  const [isLaserBusy, setIsLaserBusy] = useState(false);
  const [isSavingLaserPwm, setIsSavingLaserPwm] = useState(false);
  const [laserError, setLaserError] = useState<string | null>(null);

  // Loading states
  const [isLoadingConfig, setIsLoadingConfig] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  // Test pulse state
  const [isTesting, setIsTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<SprayTestStatus>("idle");
  const [testErrorMessage, setTestErrorMessage] = useState<string | null>(null);

  // In-flight mutex & timer references
  const inFlightRef = useRef(false);
  const safetyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Dirty tracking: true if draft differs from saved state
  const isPwmDirty =
    draftPressPwmUs !== savedPressPwmUs ||
    draftReleasePwmUs !== savedReleasePwmUs ||
    sprayValueSource === "unsaved";
  const pwmError = sprayPwmError(draftPressPwmUs, draftReleasePwmUs);
  const isDirty =
    draftServoEnabled !== savedServoEnabled ||
    draftDurationMs !== savedDurationMs ||
    isPwmDirty;

  // 1. Fetch hardware configuration from rover
  const refreshConfig = useCallback(async () => {
    setIsLoadingConfig(true);
    setConfigError(null);
    try {
      const response = await getSprayConfig();
      if (!response.success || !response.config) {
        throw new Error(response.message || "Failed to load spray configuration");
      }
      const config = response.config;

      // Master enabled state from controller
      const isEnabled =
        config.available === true &&
        config.fault_latched !== true &&
        config.enabled !== false;

      setSavedServoEnabled(isEnabled);
      setDraftServoEnabled(isEnabled);

      setChannel(5); // Contractually AUX5

      if (
        typeof config.press_pwm_us === "number" && Number.isFinite(config.press_pwm_us) &&
        typeof config.release_pwm_us === "number" && Number.isFinite(config.release_pwm_us)
      ) {
        const press = Math.round(config.press_pwm_us);
        const release = Math.round(config.release_pwm_us);
        setPressPwmUs(press);
        setReleasePwmUs(release);
        setDraftPressPwmUsState(press);
        setDraftReleasePwmUsState(release);
        // Values only applied for a test are not the saved ones; keep the saved baseline from before.
        if (config.spray_value_source !== "unsaved") {
          setSavedPressPwmUs(press);
          setSavedReleasePwmUs(release);
        }
      }
      setSprayValueSource(config.spray_value_source ?? null);
      if (config.controller_state) {
        setControllerState(config.controller_state);
      }

      setLaserOn(config.laser_on === true);
      setLaserManualOn(config.laser_manual_on === true);
      setLaserBlinking(config.laser_blinking === true);
      setManualDeadlineRemainingSec(
        typeof config.manual_deadline_remaining_sec === "number" &&
          Number.isFinite(config.manual_deadline_remaining_sec) &&
          config.manual_deadline_remaining_sec >= 0
          ? config.manual_deadline_remaining_sec
          : null,
      );
      if (typeof config.laser_on_pwm_us === "number" && Number.isFinite(config.laser_on_pwm_us)) {
        setLaserOnPwmUs(Math.round(config.laser_on_pwm_us));
      }
      if (typeof config.laser_off_pwm_us === "number" && Number.isFinite(config.laser_off_pwm_us)) {
        setLaserOffPwmUs(Math.round(config.laser_off_pwm_us));
      }
      setLaserValueSource(config.laser_value_source ?? null);

      if (
        typeof config.spray_duration_sec === "number" &&
        Number.isFinite(config.spray_duration_sec) &&
        config.spray_duration_sec > 0
      ) {
        const ms = Math.min(
          SPRAY_DURATION_MAX_MS,
          Math.max(
            SPRAY_DURATION_MIN_MS,
            Math.round(config.spray_duration_sec * 1000),
          ),
        );
        setSavedDurationMs(ms);
        setDraftDurationMs(ms);
      }

      setConfigLoaded(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      setConfigError(msg);
      setConfigLoaded(false);
    } finally {
      setIsLoadingConfig(false);
    }
  }, []);

  // Initial load when connected
  useEffect(() => {
    if (connectionState === "connected") {
      void refreshConfig();
    }
  }, [connectionState, refreshConfig]);

  // Poll status at 1 Hz while operator manual laser is active so countdown and
  // auto-off stay truthful to the rover (status drives the lamp, never the reply).
  useEffect(() => {
    if (connectionState !== "connected" || !laserManualOn) return;
    const interval = setInterval(() => {
      void refreshConfig();
    }, 1000);
    return () => clearInterval(interval);
  }, [connectionState, laserManualOn, refreshConfig]);

  // 2. Stepper math & clamping
  const adjustDuration = useCallback((deltaMs: number) => {
    setDraftDurationMs((prev) => {
      const next = prev + deltaMs;
      return Math.min(
        SPRAY_DURATION_MAX_MS,
        Math.max(SPRAY_DURATION_MIN_MS, next),
      );
    });
  }, []);

  const setDirectDuration = useCallback((ms: number) => {
    if (!Number.isFinite(ms)) return;
    const clamped = Math.min(
      SPRAY_DURATION_MAX_MS,
      Math.max(SPRAY_DURATION_MIN_MS, Math.round(ms)),
    );
    setDraftDurationMs(clamped);
  }, []);

  const clampPwm = (us: number) => Math.min(SPRAY_PWM_MAX_US, Math.max(SPRAY_PWM_MIN_US, Math.round(us)));
  const setDraftPressPwmUs = useCallback((us: number) => {
    if (Number.isFinite(us)) setDraftPressPwmUsState(clampPwm(us));
  }, []);
  const setDraftReleasePwmUs = useCallback((us: number) => {
    if (Number.isFinite(us)) setDraftReleasePwmUsState(clampPwm(us));
  }, []);

  // Apply the draft PWM on the rover (not saved) so that the next test uses it.
  const applyDraftPwm = useCallback(async (save: boolean) => {
    const res = await setSprayPwm(draftPressPwmUs, draftReleasePwmUs, save);
    if (!res.success) throw new Error(res.message || "Rover rejected the spray PWM");
    setPressPwmUs(draftPressPwmUs);
    setReleasePwmUs(draftReleasePwmUs);
    setSprayValueSource(res.config?.spray_value_source ?? (save ? "saved" : "unsaved"));
    if (save) {
      setSavedPressPwmUs(draftPressPwmUs);
      setSavedReleasePwmUs(draftReleasePwmUs);
    }
  }, [draftPressPwmUs, draftReleasePwmUs]);

  // 3. Safety interlocks for spray test (Option B Policy)
  // Permitted while DISARMED (bench testing); blocked if armed and moving or mission running.
  const isMoving = groundSpeed >= 0.1;
  const isOnline = connectionState === "connected";

  let disabledTestReason: string | null = null;
  if (!isOnline) {
    disabledTestReason = "Rover not connected";
  } else if (isMissionActive) {
    disabledTestReason = "Cannot test while mission running";
  } else if (isMoving) {
    disabledTestReason = "Rover must be stationary to test";
  } else if (!draftServoEnabled) {
    disabledTestReason = "Enable spray controller switch first";
  } else if (inFlightRef.current || isTesting) {
    disabledTestReason = "Test pulse in progress";
  } else if (pwmError) {
    disabledTestReason = pwmError;
  }

  const canTestSpray = disabledTestReason === null;

  // 4. Guaranteed Hardware Release on cleanup / background
  const emergencyRelease = useCallback(async () => {
    if (safetyTimeoutRef.current) {
      clearTimeout(safetyTimeoutRef.current);
      safetyTimeoutRef.current = null;
    }
    try {
      await cancelSprayTest();
    } catch {
      // Best-effort release
    } finally {
      inFlightRef.current = false;
      setIsTesting(false);
    }
  }, []);

  useEffect(() => {
    const handleAppStateChange = (state: AppStateStatus) => {
      if (state !== "active" && inFlightRef.current) {
        void emergencyRelease();
      }
    };
    const sub = AppState.addEventListener("change", handleAppStateChange);
    return () => {
      sub.remove();
      if (inFlightRef.current) {
        void emergencyRelease();
      }
    };
  }, [emergencyRelease]);

  // 5. Test pulse execution
  const executeSprayTest = useCallback(async (): Promise<{ success: boolean; message?: string }> => {
    if (!canTestSpray || inFlightRef.current) {
      return { success: false, message: disabledTestReason ?? "Test unavailable" };
    }

    inFlightRef.current = true;
    setIsTesting(true);
    setTestStatus("pulsing");
    setTestErrorMessage(null);

    const durationSec = draftDurationMs / 1000;

    // Safety timeout release: duration + 300ms buffer
    safetyTimeoutRef.current = setTimeout(() => {
      if (inFlightRef.current) {
        void emergencyRelease();
      }
    }, draftDurationMs + 300);

    try {
      // Test the PWM being edited: apply it on the rover first (not saved until Save).
      if (draftPressPwmUs !== pressPwmUs || draftReleasePwmUs !== releasePwmUs) {
        await applyDraftPwm(false);
      }
      const response = await testSpray(durationSec);
      if (!response.success) {
        throw new Error(response.message || "Rover rejected test spray");
      }

      // Keep pulse indication active for the duration
      await new Promise((resolve) => setTimeout(resolve, draftDurationMs));

      setTestStatus("success");
      setTimeout(() => setTestStatus("idle"), 2000);
      return { success: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Spray test failed";
      setTestStatus("error");
      setTestErrorMessage(msg);
      // Guarantee release on error
      await emergencyRelease();
      return { success: false, message: msg };
    } finally {
      if (safetyTimeoutRef.current) {
        clearTimeout(safetyTimeoutRef.current);
        safetyTimeoutRef.current = null;
      }
      inFlightRef.current = false;
      setIsTesting(false);
    }
  }, [applyDraftPwm, canTestSpray, disabledTestReason, draftDurationMs, draftPressPwmUs, draftReleasePwmUs, emergencyRelease, pressPwmUs, releasePwmUs]);

  // 6. Commit changes to rover (Option B Save Model; LASER keeps marking enabled)
  const commitSpraySettings = useCallback(
    async (tool: "SPRAY" | "LASER"): Promise<{ success: boolean; message?: string }> => {
      try {
        if (tool === "LASER") {
          // On feat/tilt-compensation, /api/spray/disable disables the marking
          // master switch for BOTH spray and laser (MARKING_DISABLED). Keep it
          // enabled so laser marking and /api/laser/on stay permitted.
          if (!savedServoEnabled) {
            const enableRes = await enableSpray();
            if (!enableRes.success) {
              throw new Error(enableRes.message || "Failed to enable marking controller");
            }
            setSavedServoEnabled(true);
            setDraftServoEnabled(true);
          }
          return { success: true, message: "Laser mode ready" };
        }

        // Tool is SPRAY: Commit master switch & duration atomically
        if (draftServoEnabled !== savedServoEnabled) {
          const switchRes = draftServoEnabled ? await enableSpray() : await disableSpray();
          if (!switchRes.success) {
            throw new Error(switchRes.message || "Failed to set spray power");
          }
          setSavedServoEnabled(draftServoEnabled);
        }

        if (isPwmDirty) {
          if (pwmError) throw new Error(pwmError);
          await applyDraftPwm(true); // applied and kept for every start
        }

        if (draftDurationMs !== savedDurationMs) {
          const durSec = draftDurationMs / 1000;
          const durRes = await setSprayDuration(durSec);
          if (!durRes.success) {
            throw new Error(durRes.message || "Failed to save spray duration");
          }
          const applied = durRes.config?.spray_duration_sec;
          const appliedMs =
            typeof applied === "number" && Number.isFinite(applied)
              ? Math.round(applied * 1000)
              : draftDurationMs;
          setSavedDurationMs(appliedMs);
          setDraftDurationMs(appliedMs);
        }

        if (onSuccessMessage) {
          onSuccessMessage("Spray configuration saved on rover");
        }
        return { success: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to commit spray settings";
        return { success: false, message: msg };
      }
    },
    [applyDraftPwm, draftDurationMs, draftServoEnabled, isPwmDirty, onSuccessMessage, pwmError, savedDurationMs, savedServoEnabled],
  );

  // 7. Discard draft changes
  const discardDraft = useCallback(() => {
    setDraftServoEnabled(savedServoEnabled);
    setDraftDurationMs(savedDurationMs);
    setDraftPressPwmUsState(savedPressPwmUs);
    setDraftReleasePwmUsState(savedReleasePwmUs);
    // A tested but unsaved PWM is still in use on the rover: put the saved values back.
    if (pressPwmUs !== savedPressPwmUs || releasePwmUs !== savedReleasePwmUs) {
      void setSprayPwm(savedPressPwmUs, savedReleasePwmUs, true)
        .then(() => {
          setPressPwmUs(savedPressPwmUs);
          setReleasePwmUs(savedReleasePwmUs);
          setSprayValueSource("saved");
        })
        .catch(() => undefined);
    }
  }, [pressPwmUs, releasePwmUs, savedDurationMs, savedPressPwmUs, savedReleasePwmUs, savedServoEnabled]);

  const turnOnLaser = useCallback(async (): Promise<{ success: boolean; message?: string }> => {
    setIsLaserBusy(true);
    setLaserError(null);
    try {
      const res = await turnLaserOn();
      if (!res.success) {
        throw new Error(res.detail || res.message || "Laser ON refused");
      }
      if (typeof res.auto_off_s === "number" && Number.isFinite(res.auto_off_s)) {
        setManualDeadlineRemainingSec(res.auto_off_s);
      }
      await refreshConfig();
      onSuccessMessage?.(res.message || "Laser ON requested");
      return { success: true, message: res.message };
    } catch (err) {
      const msg = formatLaserErrorMessage(err, "Failed to turn laser ON.");
      setLaserError(msg);
      return { success: false, message: msg };
    } finally {
      setIsLaserBusy(false);
    }
  }, [onSuccessMessage, refreshConfig]);

  const turnOffLaser = useCallback(async (): Promise<{ success: boolean; message?: string }> => {
    setIsLaserBusy(true);
    setLaserError(null);
    try {
      const res = await turnLaserOff();
      if (!res.success) {
        throw new Error(res.detail || res.message || "Laser OFF refused");
      }
      await refreshConfig();
      onSuccessMessage?.(res.message || "Laser OFF requested");
      return { success: true, message: res.message };
    } catch (err) {
      const msg = formatLaserErrorMessage(err, "Failed to turn laser OFF.");
      setLaserError(msg);
      return { success: false, message: msg };
    } finally {
      setIsLaserBusy(false);
    }
  }, [onSuccessMessage, refreshConfig]);

  const saveLaserPwm = useCallback(
    async (onUs: number, offUs: number): Promise<{ success: boolean; message?: string }> => {
      const validation = laserPwmError(onUs, offUs);
      if (validation) {
        setLaserError(validation);
        return { success: false, message: validation };
      }
      setIsSavingLaserPwm(true);
      setLaserError(null);
      try {
        const res = await setLaserConfig(onUs, offUs);
        if (!res.success) {
          throw new Error(res.message || "Failed to save laser PWM.");
        }
        if (typeof res.config?.laser_on_pwm_us === "number") {
          setLaserOnPwmUs(Math.round(res.config.laser_on_pwm_us));
        } else {
          setLaserOnPwmUs(onUs);
        }
        if (typeof res.config?.laser_off_pwm_us === "number") {
          setLaserOffPwmUs(Math.round(res.config.laser_off_pwm_us));
        } else {
          setLaserOffPwmUs(offUs);
        }
        if (res.config?.laser_value_source !== undefined) {
          setLaserValueSource(res.config.laser_value_source ?? null);
        }
        onSuccessMessage?.(res.message || "Laser PWM saved");
        return { success: true, message: res.message };
      } catch (err) {
        const msg = formatLaserErrorMessage(err, "Failed to save laser PWM.");
        setLaserError(msg);
        return { success: false, message: msg };
      } finally {
        setIsSavingLaserPwm(false);
      }
    },
    [onSuccessMessage],
  );

  return {
    // Draft & saved values
    draftServoEnabled,
    setDraftServoEnabled,
    savedServoEnabled,
    draftDurationMs,
    savedDurationMs,
    isDirty,

    // Hardware telemetry
    channel,
    pressPwmUs,
    releasePwmUs,
    draftPressPwmUs,
    draftReleasePwmUs,
    setDraftPressPwmUs,
    setDraftReleasePwmUs,
    savedPressPwmUs,
    savedReleasePwmUs,
    sprayValueSource,
    pwmError,
    controllerState,
    configLoaded,
    isLoadingConfig,
    configError,
    refreshConfig,

    // Stepper actions
    adjustDuration,
    setDirectDuration,

    // Test pulse
    canTestSpray,
    disabledTestReason,
    isTesting,
    testStatus,
    testErrorMessage,
    executeSprayTest,

    // Save & discard actions
    commitSpraySettings,
    discardDraft,

    // Laser state & actions
    laserOn,
    laserManualOn,
    laserBlinking,
    manualDeadlineRemainingSec,
    laserOnPwmUs,
    laserOffPwmUs,
    laserValueSource,
    isLaserBusy,
    isSavingLaserPwm,
    laserError,
    turnOnLaser,
    turnOffLaser,
    saveLaserPwm,
  };
}
