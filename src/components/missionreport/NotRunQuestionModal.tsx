import React from "react";
import { Modal, StyleSheet, Text, TouchableOpacity, View } from "react-native";

export interface NotRunInfo {
  count: number;
  first: string;
  last: string;
}

interface Props {
  visible: boolean;
  notRun: NotRunInfo | null;
  busy?: boolean;
  errorMessage?: string | null;
  onAnswer: (mark: boolean) => Promise<void> | void;
  onStop?: () => Promise<void> | void;
}

/**
 * End-of-run dialog shown when `asking_not_run` is true
 * (`pause_reason === "NOT_RUN_QUESTION"`).
 */
export const NotRunQuestionModal: React.FC<Props> = ({
  visible,
  notRun,
  busy = false,
  errorMessage,
  onAnswer,
  onStop,
}) => {
  const count = notRun?.count ?? 0;
  const rangeText =
    notRun?.first && notRun?.last
      ? `${notRun.first} – ${notRun.last}`
      : "earlier points";

  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>
            {count} {count === 1 ? "point" : "points"} not run ({rangeText})
          </Text>
          <Text style={styles.subtitle}>
            Mark them now in file order? Choosing NO completes the mission and
            reports them as NOT_RUN.
          </Text>

          {errorMessage ? (
            <Text style={styles.error}>{errorMessage}</Text>
          ) : null}

          <View style={styles.row}>
            <TouchableOpacity
              style={[styles.yesBtn, busy && styles.disabled]}
              disabled={busy}
              onPress={() => onAnswer(true)}
            >
              <Text style={styles.yesText}>YES — Mark now</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.noBtn, busy && styles.disabled]}
              disabled={busy}
              onPress={() => onAnswer(false)}
            >
              <Text style={styles.noText}>NO — Finish</Text>
            </TouchableOpacity>
          </View>

          {onStop ? (
            <TouchableOpacity
              style={[styles.stopBtn, busy && styles.disabled]}
              disabled={busy}
              onPress={onStop}
            >
              <Text style={styles.stopText}>STOP MISSION</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.75)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: "#111827",
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "#F59E0B",
    padding: 20,
    gap: 14,
  },
  title: {
    color: "#FEF3C7",
    fontSize: 18,
    fontWeight: "800",
  },
  subtitle: {
    color: "#CBD5E1",
    fontSize: 13,
    lineHeight: 19,
  },
  error: {
    color: "#FCA5A5",
    fontSize: 12,
    backgroundColor: "rgba(239, 68, 68, 0.14)",
    borderRadius: 8,
    padding: 8,
  },
  row: {
    flexDirection: "row",
    gap: 10,
  },
  yesBtn: {
    flex: 1,
    backgroundColor: "#22C55E",
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: "center",
  },
  yesText: {
    color: "#052E16",
    fontWeight: "800",
    fontSize: 14,
  },
  noBtn: {
    flex: 1,
    backgroundColor: "#1E293B",
    borderWidth: 1,
    borderColor: "#475569",
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: "center",
  },
  noText: {
    color: "#F1F5F9",
    fontWeight: "700",
    fontSize: 14,
  },
  stopBtn: {
    alignSelf: "flex-start",
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  stopText: {
    color: "#FCA5A5",
    fontSize: 12,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.5,
  },
});
