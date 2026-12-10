import React, { useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";

import type {
  FailDecisionAction,
  FailDecisionInfo,
} from "../../services/missionApi";

export interface FailedPointDialogProps {
  visible: boolean;
  failDecision: FailDecisionInfo | null | undefined;
  fallbackPointId?: string | null;
  onDecide: (action: FailDecisionAction) => Promise<unknown> | void;
  isSubmitting?: boolean;
}

const FAIL_REASON_LABELS: Record<string, string> = {
  GNSS_FAIL: "Point is outside tolerance",
  ARRIVAL_FAILED: "Rover could not reach the point",
  TILT_FAILED: "Pole tilt failed",
};

/** Maps a backend `fail_decision.reason` code into clear operator text. */
export function formatFailDecisionReason(reason: string | null | undefined): string {
  const key = typeof reason === "string" ? reason.trim().toUpperCase() : "";
  if (!key) return "Point failed verification";
  return FAIL_REASON_LABELS[key] ?? reason!.trim();
}

/** Formats radial error in mm or returns `"not measured"` when unmeasured. */
export function formatFailDecisionError(
  measured: boolean | undefined,
  radialErrorMm: number | null | undefined,
): string {
  if (
    measured === false ||
    typeof radialErrorMm !== "number" ||
    !Number.isFinite(radialErrorMm)
  ) {
    return "not measured";
  }
  return `${Number(radialErrorMm.toFixed(1))} mm`;
}

/**
 * Operator recovery prompt when a marking point fails tolerance, arrival, or
 * pole-tilt verification. Mission stays paused until RETRY, PAUSE RC, or SKIP.
 */
export const FailedPointDialog: React.FC<FailedPointDialogProps> = ({
  visible,
  failDecision,
  fallbackPointId = null,
  onDecide,
  isSubmitting = false,
}) => {
  const [pendingAction, setPendingAction] = useState<FailDecisionAction | null>(
    null,
  );

  if (!visible || !failDecision) return null;

  const pointId =
    (typeof failDecision.point_id === "string" && failDecision.point_id.trim()) ||
    fallbackPointId ||
    "Point";
  const reasonLabel = formatFailDecisionReason(failDecision.reason);
  const errorLabel = formatFailDecisionError(
    failDecision.measured,
    failDecision.radial_error_mm,
  );
  const busy = isSubmitting || pendingAction !== null;

  const handleAction = async (action: FailDecisionAction) => {
    if (busy) return;
    setPendingAction(action);
    try {
      await onDecide(action);
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <View style={styles.container} pointerEvents="box-none">
      <View
        style={styles.card}
        accessibilityRole="alert"
        accessibilityLabel={`Point ${pointId} failed: ${reasonLabel}`}
      >
        <View style={styles.headerRow}>
          <View style={styles.badgeGroup}>
            <View style={styles.dangerDot} />
            <Text style={styles.badgeText}>POINT FAILED — ACTION REQUIRED</Text>
          </View>
          <View style={styles.limitTag}>
            <Text style={styles.limitTagText}>LIMIT 30 mm</Text>
          </View>
        </View>

        <View style={styles.contentRow}>
          <View style={styles.iconWrap}>
            <MaterialCommunityIcons
              name="alert-circle-outline"
              size={28}
              color="#DC2626"
            />
          </View>
          <View style={styles.textWrap}>
            <Text style={styles.questionText}>
              <Text style={styles.highlightPoint}>{pointId}</Text>
              {" · "}
              {reasonLabel}
            </Text>
            <Text style={styles.errorLine}>
              Measured error:{" "}
              <Text style={styles.highlightError}>{errorLabel}</Text>
            </Text>
            <Text style={styles.subtext}>
              RETRY reverses and re-marks, PAUSE RC unlocks the remote to
              reposition before RESUME, or SKIP marks the point failed.
            </Text>
          </View>
        </View>

        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.button, styles.retryButton, busy && styles.buttonDisabled]}
            onPress={() => void handleAction("retry")}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Retry failed point"
          >
            {pendingAction === "retry" ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <MaterialCommunityIcons name="refresh" size={18} color="#FFFFFF" />
                <Text style={styles.primaryButtonText}>RETRY</Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.button, styles.pauseRcButton, busy && styles.buttonDisabled]}
            onPress={() => void handleAction("pause_rc")}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Pause for remote control"
          >
            {pendingAction === "pause_rc" ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <MaterialCommunityIcons
                  name="gamepad-variant-outline"
                  size={18}
                  color="#FFFFFF"
                />
                <Text style={styles.primaryButtonText}>PAUSE RC</Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.button, styles.skipButton, busy && styles.buttonDisabled]}
            onPress={() => void handleAction("skip")}
            disabled={busy}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Skip failed point"
          >
            {pendingAction === "skip" ? (
              <ActivityIndicator size="small" color="#DC2626" />
            ) : (
              <>
                <MaterialCommunityIcons
                  name="skip-next-circle-outline"
                  size={18}
                  color="#DC2626"
                />
                <Text style={styles.skipButtonText}>SKIP</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    top: 72,
    left: 20,
    right: 20,
    zIndex: 9999,
    alignItems: "center",
  },
  card: {
    width: "100%",
    maxWidth: 620,
    backgroundColor: "#FEF2F2",
    borderRadius: 16,
    borderWidth: 2,
    borderColor: "#EF4444",
    padding: 16,
    shadowColor: "#7F1D1D",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 14,
    elevation: 12,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  badgeGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dangerDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: "#DC2626",
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    color: "#991B1B",
  },
  limitTag: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  limitTagText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#991B1B",
  },
  contentRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 14,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: "#FEE2E2",
    borderWidth: 1,
    borderColor: "#FECACA",
    alignItems: "center",
    justifyContent: "center",
  },
  textWrap: {
    flex: 1,
  },
  questionText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#1E293B",
    lineHeight: 21,
  },
  highlightPoint: {
    fontWeight: "900",
    color: "#DC2626",
  },
  errorLine: {
    marginTop: 3,
    fontSize: 13,
    fontWeight: "600",
    color: "#334155",
  },
  highlightError: {
    fontWeight: "800",
    color: "#DC2626",
  },
  subtext: {
    marginTop: 4,
    fontSize: 12,
    fontWeight: "500",
    color: "#64748B",
    lineHeight: 17,
  },
  actionRow: {
    flexDirection: "row",
    gap: 8,
  },
  button: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 10,
  },
  retryButton: {
    backgroundColor: "#1475EE",
  },
  pauseRcButton: {
    backgroundColor: "#D97706",
  },
  skipButton: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: "#FCA5A5",
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  primaryButtonText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  skipButtonText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#DC2626",
    letterSpacing: 0.4,
  },
});
