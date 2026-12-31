import React, { useState } from "react";
import {
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

import type { StartMissionOptions } from "../../services/missionApi";

export interface StartSuggestion {
  pile: string;
  index: number;
  distance_m: number;
}

interface Props {
  visible: boolean;
  suggestion: StartSuggestion | null;
  busy?: boolean;
  errorMessage?: string | null;
  onStart: (options?: StartMissionOptions) => Promise<void> | void;
  onPickOnMap?: () => void;
  onCancel: () => void;
}

/**
 * Start-point selector shown when `start_choice_available` is true.
 * Lets the operator start at the nearest suggested pile (with RTK FIXED),
 * start from P1, or enter a pile number / name.
 */
export const MissionStartChoiceModal: React.FC<Props> = ({
  visible,
  suggestion,
  busy = false,
  errorMessage,
  onStart,
  onPickOnMap,
  onCancel,
}) => {
  const [pileInput, setPileInput] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const handleCustomStart = () => {
    const raw = pileInput.trim();
    if (!raw) {
      setLocalError("Enter a pile number (e.g. 123) or name (e.g. P0123).");
      return;
    }
    setLocalError(null);
    if (/^\d+$/.test(raw)) {
      const idx = Number.parseInt(raw, 10);
      if (!Number.isFinite(idx) || idx < 1) {
        setLocalError("Pile number must be 1 or greater.");
        return;
      }
      void onStart({ start_index: idx });
      return;
    }
    void onStart({ start_pile: raw });
  };

  const displayError = errorMessage || localError;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>Choose start point</Text>
          <Text style={styles.subtitle}>
            Earlier points before your start pile can be marked at the end of
            the run.
          </Text>

          {suggestion ? (
            <TouchableOpacity
              style={[styles.nearestBtn, busy && styles.disabled]}
              disabled={busy}
              onPress={() => onStart({ start_pile: suggestion.pile })}
            >
              <View>
                <Text style={styles.nearestLabel}>Start at the nearest pile</Text>
                <Text style={styles.nearestPile}>
                  {suggestion.pile} · {suggestion.distance_m.toFixed(1)} m away
                </Text>
              </View>
              <Text style={styles.startBadge}>START</Text>
            </TouchableOpacity>
          ) : null}

          <View style={styles.row}>
            <TouchableOpacity
              style={[styles.secondaryBtn, busy && styles.disabled]}
              disabled={busy}
              onPress={() => onStart({})}
            >
              <Text style={styles.secondaryText}>Start at P1</Text>
            </TouchableOpacity>
            {onPickOnMap ? (
              <TouchableOpacity
                style={[styles.secondaryBtn, busy && styles.disabled]}
                disabled={busy}
                onPress={onPickOnMap}
              >
                <Text style={styles.secondaryText}>Pick on map</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="Pile number or name (e.g. 123 or P0123)"
              placeholderTextColor="#64748B"
              value={pileInput}
              onChangeText={(text) => {
                setPileInput(text);
                if (localError) setLocalError(null);
              }}
              editable={!busy}
              autoCapitalize="characters"
            />
            <TouchableOpacity
              style={[styles.goBtn, busy && styles.disabled]}
              disabled={busy}
              onPress={handleCustomStart}
            >
              <Text style={styles.goText}>Go</Text>
            </TouchableOpacity>
          </View>

          {displayError ? (
            <Text style={styles.error}>{displayError}</Text>
          ) : null}

          <TouchableOpacity
            style={styles.cancelBtn}
            disabled={busy}
            onPress={onCancel}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.72)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 460,
    backgroundColor: "#111827",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#263248",
    padding: 20,
    gap: 12,
  },
  title: {
    color: "#F8FAFC",
    fontSize: 18,
    fontWeight: "700",
  },
  subtitle: {
    color: "#94A3B8",
    fontSize: 13,
  },
  nearestBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#14532D",
    borderWidth: 1,
    borderColor: "#22C55E",
    borderRadius: 12,
    padding: 14,
  },
  nearestLabel: {
    color: "#86EFAC",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  nearestPile: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "800",
    marginTop: 2,
  },
  startBadge: {
    backgroundColor: "#22C55E",
    color: "#052E16",
    fontWeight: "800",
    fontSize: 13,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    gap: 10,
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: "#1E293B",
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  secondaryText: {
    color: "#E2E8F0",
    fontSize: 14,
    fontWeight: "700",
  },
  inputRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  input: {
    flex: 1,
    backgroundColor: "#0B1120",
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 10,
    color: "#F8FAFC",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  goBtn: {
    backgroundColor: "#0284C7",
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  goText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 14,
  },
  error: {
    color: "#FCA5A5",
    fontSize: 12,
    backgroundColor: "rgba(239, 68, 68, 0.14)",
    borderRadius: 8,
    padding: 8,
  },
  cancelBtn: {
    alignSelf: "flex-end",
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  cancelText: {
    color: "#94A3B8",
    fontSize: 13,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.5,
  },
});
