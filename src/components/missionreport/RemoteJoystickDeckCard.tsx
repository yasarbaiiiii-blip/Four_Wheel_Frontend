/**
 * In-place Mission Controls <-> Precision Gimbal Joystick deck container.
 *
 * When remote control is active (remote_state === "ON" or Offline UI Preview),
 * swaps out the Mission Controls buttons in-place inside `deckRightBaseCard`,
 * expanding cleanly upward while leaving Waypoints Route static on the left.
 */

import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

import type { RemoteState } from "../../services/missionApi";
import type { RemoteDriveVector } from "../../hooks/useRemoteDrive";
import {
  PrecisionGimbalJoystick,
  type JoystickCardinalAxis,
  type JoystickVector,
} from "../manual/PrecisionGimbalJoystick";

export function formatCardinalAxisLabel(axis: JoystickCardinalAxis): string {
  switch (axis) {
    case "FWD":
      return "STRAIGHT ▲";
    case "REV":
      return "REVERSE ▼";
    case "PIVOT_L":
      return "PIVOT ↺";
    case "PIVOT_R":
      return "PIVOT ↻";
    default:
      return "IDLE";
  }
}

export function deriveActiveAxis(command: RemoteDriveVector): JoystickCardinalAxis {
  if (Math.abs(command.forward) >= Math.abs(command.turn)) {
    if (command.forward > 0.02) return "FWD";
    if (command.forward < -0.02) return "REV";
    return "IDLE";
  }
  if (command.turn < -0.02) return "PIVOT_L";
  if (command.turn > 0.02) return "PIVOT_R";
  return "IDLE";
}

export interface RemoteJoystickDeckCardProps {
  /** Whether the gimbal joystick panel replaces the controls card */
  isRemoteOn: boolean;
  remoteState: RemoteState;
  isDisabling: boolean;
  stopLatched: boolean;
  offlinePreview?: boolean;
  remoteMaxSpeedMps?: number | null;
  groundSpeedMps?: number | null;
  activeCommand: RemoteDriveVector;
  onStickCommand: (forward: number, turn: number) => void;
  onStickRelease: () => void;
  onCloseRemote: () => void;
  children: React.ReactNode;
}

export const RemoteJoystickDeckCard: React.FC<RemoteJoystickDeckCardProps> = ({
  isRemoteOn,
  remoteState,
  isDisabling,
  stopLatched,
  offlinePreview = false,
  remoteMaxSpeedMps,
  groundSpeedMps,
  activeCommand,
  onStickCommand,
  onStickRelease,
  onCloseRemote,
  children,
}) => {
  const [throwPct, setThrowPct] = useState(0);
  const [liveAxis, setLiveAxis] = useState<JoystickCardinalAxis>("IDLE");

  const handleVectorChange = useCallback(
    (vec: JoystickVector) => {
      setThrowPct(Math.round(vec.throwRatio * 100));
      setLiveAxis(vec.axis);
      onStickCommand(vec.y, vec.x);
    },
    [onStickCommand],
  );

  const handleVectorRelease = useCallback(() => {
    setThrowPct(0);
    setLiveAxis("IDLE");
    onStickRelease();
  }, [onStickRelease]);

  if (!isRemoteOn) {
    return <>{children}</>;
  }

  const ceilingSpeed =
    typeof remoteMaxSpeedMps === "number" && Number.isFinite(remoteMaxSpeedMps)
      ? remoteMaxSpeedMps
      : 0.5;

  const displayedSpeed = offlinePreview
    ? Math.abs(activeCommand.forward) * ceilingSpeed
    : typeof groundSpeedMps === "number" && Number.isFinite(groundSpeedMps)
      ? Math.abs(groundSpeedMps)
      : 0;

  const isTransitioningOut = remoteState === "DISARMING" || isDisabling;
  const stickEnabled = !isTransitioningOut && !stopLatched;
  const activeAxis =
    liveAxis !== "IDLE" ? liveAxis : deriveActiveAxis(activeCommand);

  return (
    <View
      style={styles.shell}
      accessibilityLabel="Remote drive joystick deck"
    >
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View
            style={[
              styles.statusDot,
              offlinePreview ? styles.statusDotPreview : styles.statusDotLive,
            ]}
          />
          <View>
            <View style={styles.titleRow}>
              <Text style={styles.titleText}>
                {offlinePreview ? "REMOTE PREVIEW" : "REMOTE DRIVE"}
              </Text>
              <View style={styles.modeTag}>
                <Text style={styles.modeTagText}>4-WAY</Text>
              </View>
            </View>
            <Text style={styles.subtitleText}>
              {displayedSpeed.toFixed(2)} / Max {ceilingSpeed.toFixed(2)} m/s
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.closeButton, isTransitioningOut && styles.closeButtonDisabled]}
          onPress={onCloseRemote}
          disabled={isTransitioningOut}
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityLabel="Exit remote drive"
        >
          {isTransitioningOut ? (
            <ActivityIndicator size="small" color="#F8FAFC" />
          ) : (
            <Text style={styles.closeButtonText}>✕ OFF</Text>
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.bezelFrame}>
        <Text
          style={[
            styles.bezelLabel,
            styles.bezelTop,
            activeAxis === "FWD" && styles.bezelLabelFwd,
          ]}
        >
          FWD
        </Text>

        <View style={styles.bezelMiddleRow}>
          <Text
            style={[
              styles.bezelLabel,
              styles.bezelSide,
              activeAxis === "PIVOT_L" && styles.bezelLabelPivot,
            ]}
          >
            ↺ L
          </Text>

          <PrecisionGimbalJoystick
            size={188}
            enabled={stickEnabled}
            onChange={handleVectorChange}
            onRelease={handleVectorRelease}
          />

          <Text
            style={[
              styles.bezelLabel,
              styles.bezelSide,
              activeAxis === "PIVOT_R" && styles.bezelLabelPivot,
            ]}
          >
            R ↻
          </Text>
        </View>

        <Text
          style={[
            styles.bezelLabel,
            styles.bezelBottom,
            activeAxis === "REV" && styles.bezelLabelRev,
          ]}
        >
          REV
        </Text>
      </View>

      <View style={styles.telemetryStrip}>
        <View style={styles.telemetryCell}>
          <Text style={styles.telemetryLabel}>DRIVE AXIS</Text>
          <Text
            style={[
              styles.telemetryValue,
              activeAxis === "FWD"
                ? styles.axisFwd
                : activeAxis === "REV"
                  ? styles.axisRev
                  : activeAxis === "PIVOT_L" || activeAxis === "PIVOT_R"
                    ? styles.axisPivot
                    : null,
            ]}
          >
            {formatCardinalAxisLabel(activeAxis)}
          </Text>
        </View>

        <View style={styles.telemetryDivider} />

        <View style={styles.telemetryCell}>
          <Text style={styles.telemetryLabel}>FWD / TURN</Text>
          <Text style={styles.telemetryValue}>
            {activeCommand.forward.toFixed(2)} / {activeCommand.turn.toFixed(2)}
          </Text>
        </View>

        <View style={styles.telemetryDivider} />

        <View style={styles.telemetryCell}>
          <Text style={styles.telemetryLabel}>THROW</Text>
          <Text
            style={[
              styles.telemetryValue,
              throwPct >= 98
                ? styles.throwFull
                : throwPct > 0
                  ? styles.throwActive
                  : null,
            ]}
          >
            {throwPct}%
          </Text>
        </View>
      </View>

      {isTransitioningOut ? (
        <Text style={styles.footerNotice}>Disarming rover remote…</Text>
      ) : stopLatched ? (
        <Text style={styles.footerWarning}>E-STOP active — release to drive</Text>
      ) : offlinePreview ? (
        <Text style={styles.footerNotice}>Offline preview — no rover commands sent</Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  shell: {
    backgroundColor: "#14171E",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2C3340",
    padding: 10,
    gap: 10,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  statusDotLive: {
    backgroundColor: "#16A34A",
  },
  statusDotPreview: {
    backgroundColor: "#F97316",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  titleText: {
    color: "#F8FAFC",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.7,
  },
  modeTag: {
    backgroundColor: "#1E293B",
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  modeTagText: {
    color: "#38BDF8",
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  subtitleText: {
    color: "#94A3B8",
    fontSize: 10,
    fontWeight: "600",
    marginTop: 1,
  },
  closeButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: "#252B36",
    borderWidth: 1,
    borderColor: "#3D4657",
    minWidth: 58,
    alignItems: "center",
    justifyContent: "center",
  },
  closeButtonDisabled: {
    opacity: 0.6,
  },
  closeButtonText: {
    color: "#F8FAFC",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  bezelFrame: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 2,
    gap: 4,
  },
  bezelMiddleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  bezelLabel: {
    color: "#64748B",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  bezelTop: {
    marginBottom: 1,
  },
  bezelBottom: {
    marginTop: 1,
  },
  bezelSide: {
    minWidth: 26,
    textAlign: "center",
  },
  bezelLabelFwd: {
    color: "#4ADE80",
  },
  bezelLabelRev: {
    color: "#FB923C",
  },
  bezelLabelPivot: {
    color: "#38BDF8",
  },
  telemetryStrip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#0D0F13",
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "#272C37",
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  telemetryCell: {
    flex: 1,
    alignItems: "center",
  },
  telemetryDivider: {
    width: 1,
    height: 22,
    backgroundColor: "#262B36",
  },
  telemetryLabel: {
    color: "#64748B",
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  telemetryValue: {
    color: "#E2E8F0",
    fontSize: 11,
    fontWeight: "700",
    marginTop: 1,
  },
  axisFwd: {
    color: "#4ADE80",
  },
  axisRev: {
    color: "#FB923C",
  },
  axisPivot: {
    color: "#38BDF8",
  },
  throwActive: {
    color: "#F97316",
  },
  throwFull: {
    color: "#16A34A",
  },
  footerNotice: {
    color: "#94A3B8",
    fontSize: 10,
    fontWeight: "600",
    textAlign: "center",
  },
  footerWarning: {
    color: "#F87171",
    fontSize: 10,
    fontWeight: "700",
    textAlign: "center",
  },
});
