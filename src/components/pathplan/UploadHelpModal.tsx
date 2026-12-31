import React from "react";
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";

interface Props {
  visible: boolean;
  onClose: () => void;
}

const FORMATS = [
  {
    file: ".csv (lat / lon)",
    content: "Columns: latitude, longitude (as today)",
    example: "name,lat,lon  /  P1,11.05473145,78.66015410",
  },
  {
    file: ".csv / .txt (UTM with header)",
    content: "Easting & northing; optional name, height (comma, semicolon, tab, or spaces)",
    example: "pile,easting,northing  /  P1,244841.34,1223684.34",
  },
  {
    file: ".csv / .txt (UTM, no header)",
    content: "Survey order P,E,N,Z or P,N,E,Z (auto-detected)",
    example: "1,244841.34,1223684.34,129.8",
  },
  {
    file: ".dwg / .dxf",
    content: "Pile layout in UTM inside pink (color 6) site fence; DXF saved as ASCII",
    example: "NAVIA C2.dwg",
  },
];

/**
 * Operator guide: "Which files can I upload?"
 */
export const UploadHelpModal: React.FC<Props> = ({ visible, onClose }) => {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>Which files can I upload?</Text>
          <ScrollView style={styles.list}>
            {FORMATS.map((item) => (
              <View key={item.file} style={styles.item}>
                <Text style={styles.file}>{item.file}</Text>
                <Text style={styles.content}>{item.content}</Text>
                <Text style={styles.example}>{item.example}</Text>
              </View>
            ))}
          </ScrollView>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeText}>Got it</Text>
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
    maxWidth: 480,
    maxHeight: "82%",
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
  list: {
    flexGrow: 0,
  },
  item: {
    backgroundColor: "#0B1120",
    borderWidth: 1,
    borderColor: "#1E293B",
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    gap: 4,
  },
  file: {
    color: "#38BDF8",
    fontSize: 14,
    fontWeight: "700",
  },
  content: {
    color: "#CBD5E1",
    fontSize: 12.5,
  },
  example: {
    color: "#94A3B8",
    fontSize: 11.5,
    fontFamily: "monospace",
  },
  closeBtn: {
    alignSelf: "flex-end",
    backgroundColor: "#0284C7",
    borderRadius: 9,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  closeText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 13.5,
  },
});
