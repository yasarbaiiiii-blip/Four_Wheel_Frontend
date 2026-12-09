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
  type JoystickVector,
} from "../manual/PrecisionGimbalJoystick";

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

  const handleVectorChange = useCallback(
    (vec: JoystickVector) => {
      setThrowPct(Math.round(vec.throwRatio * 100));
      onStickCommand(vec.y, vec.x);
    },
    [onStickCommand],
  );

  const handleVectorRelease = useCallback(() => {
    setThrowPct(0);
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
            <Text style={styles.titleText}>
              {offlinePreview ? "REMOTE PREVIEW" : "REMOTE DRIVE"}
            </Text>
            <Text style={styles.subtitleText}>
              Max {ceilingSpeed.toFixed(2)} m/s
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

      <View style={styles.gimbalWrap}>
        <PrecisionGimbalJoystick
          size={196}
          enabled={stickEnabled}
          onChange={handleVectorChange}
          onRelease={handleVectorRelease}
        />
      </View>

      <View style={styles.telemetryStrip}>
        <View style={styles.telemetryCell}>
          <Text style={styles.telemetryLabel}>SPEED</Text>
          <Text style={styles.telemetryValue}>
            {displayedSpeed.toFixed(2)} m/s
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
  titleText: {
    color: "#F8FAFC",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.7,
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
  gimbalWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 2,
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
