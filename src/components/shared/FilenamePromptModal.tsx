import React, { useEffect, useState } from "react";
import {
  Alert,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

export interface FilenamePromptModalProps {
  visible: boolean;
  title?: string;
  formatLabel: string;
  initialFilename: string;
  confirmLabel?: string;
  maxLength?: number;
  onConfirm: (filename: string) => void;
  onCancel: () => void;
}

/**
 * Reusable modal that prompts the operator for a custom export filename before saving.
 */
export const FilenamePromptModal: React.FC<FilenamePromptModalProps> = ({
  visible,
  title = "Enter Filename",
  formatLabel,
  initialFilename,
  confirmLabel = "Export",
  maxLength = 64,
  onConfirm,
  onCancel,
}) => {
  const [value, setValue] = useState(initialFilename);

  useEffect(() => {
    if (visible) {
      setValue(initialFilename);
    }
  }, [visible, initialFilename]);

  const handleConfirm = () => {
    const trimmed = value.trim();
    if (!trimmed) {
      Alert.alert("Invalid Filename", "Please enter a filename.");
      return;
    }
    onConfirm(trimmed);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.hint}>{formatLabel}</Text>
          <TextInput
            style={styles.input}
            placeholder="Enter filename"
            placeholderTextColor="#94A3B8"
            value={value}
            onChangeText={setValue}
            maxLength={maxLength}
            autoFocus
            selectTextOnFocus
            returnKeyType="done"
            onSubmitEditing={handleConfirm}
          />
          <View style={styles.row}>
            <TouchableOpacity
              style={[styles.btn, styles.cancelBtn]}
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="Cancel export"
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, styles.confirmBtn]}
              onPress={handleConfirm}
              accessibilityRole="button"
              accessibilityLabel="Confirm export filename"
            >
              <Text style={styles.confirmText}>{confirmLabel}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  card: {
    backgroundColor: "#001F3F",
    borderRadius: 14,
    padding: 20,
    width: "100%",
    maxWidth: 400,
    borderWidth: 1,
    borderColor: "rgba(103, 232, 249, 0.35)",
  },
  title: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 8,
    textAlign: "center",
  },
  hint: {
    color: "#BAE6FD",
    fontSize: 12,
    marginBottom: 12,
    fontStyle: "italic",
    textAlign: "center",
  },
  input: {
    backgroundColor: "#002244",
    borderWidth: 1,
    borderColor: "rgba(103, 232, 249, 0.35)",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#FFFFFF",
    marginBottom: 16,
    fontSize: 14,
  },
  row: {
    flexDirection: "row",
    gap: 10,
  },
  btn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelBtn: {
    backgroundColor: "#003366",
  },
  confirmBtn: {
    backgroundColor: "#10B981",
  },
  cancelText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 14,
  },
  confirmText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 14,
  },
});
