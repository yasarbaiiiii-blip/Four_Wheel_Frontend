import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { Circle, Line, Polygon } from "react-native-svg";
import { ApiError } from "../../services/apiError";
import {
  clearSiteLayout,
  getSiteLayout,
  loadLayoutMission,
  updateLayoutBlocks,
  type LayoutBlock,
  type LayoutCorner,
  type LayoutExtensionOption,
  type LoadLayoutMissionResponse,
  type SiteLayoutData,
} from "../../services/layoutApi";

const BLOCK_COLORS = [
  "#38BDF8",
  "#A78BFA",
  "#34D399",
  "#FB923C",
  "#F472B6",
  "#FACC15",
  "#60A5FA",
  "#2DD4BF",
];

function blockColor(blockId: number): string {
  if (blockId <= 0) return "#64748B";
  return BLOCK_COLORS[(blockId - 1) % BLOCK_COLORS.length];
}

export interface SiteLayoutBlockModalProps {
  visible: boolean;
  onClose: () => void;
  extension?: LayoutExtensionOption;
  onMissionLoaded?: (response: LoadLayoutMissionResponse) => void;
}

export const SiteLayoutBlockModal: React.FC<SiteLayoutBlockModalProps> = ({
  visible,
  onClose,
  extension,
  onMissionLoaded,
}) => {
  const [layout, setLayout] = useState<SiteLayoutData | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);
  const [selectedCorner, setSelectedCorner] = useState<string | null>(null);

  const syncSelection = useCallback((data: SiteLayoutData, keepBlockId?: number | null) => {
    const blocks = data.blocks ?? [];
    if (blocks.length === 0) {
      setSelectedBlockId(null);
      setSelectedCorner(null);
      return;
    }
    const existing =
      keepBlockId != null ? blocks.find((b) => b.block === keepBlockId) : undefined;
    const nextBlock =
      existing ?? blocks.find((b) => b.remaining > 0) ?? blocks[0];
    setSelectedBlockId(nextBlock.block);
    const suggested =
      nextBlock.corners.find((c) => c.suggested) ?? nextBlock.corners[0] ?? null;
    setSelectedCorner(suggested ? suggested.pile : null);
  }, []);

  const fetchLayout = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await getSiteLayout();
      if (!res.success || !res.layout) {
        throw new Error("Could not load site layout.");
      }
      setLayout(res.layout);
      syncSelection(res.layout, selectedBlockId);
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      const reason = (apiErr?.reason ?? apiErr?.code ?? "").toUpperCase();
      if (reason === "NO_LAYOUT") {
        setErrorMsg("No site layout uploaded yet. Upload a .dwg, .dxf, or UTM list first.");
      } else if (reason === "LAYOUT_OFF") {
        setErrorMsg("Block planning is switched off on this rover (layout.enabled).");
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to load site layout from rover.",
        );
      }
      setLayout(null);
    } finally {
      setLoading(false);
    }
  }, [selectedBlockId, syncSelection]);

  useEffect(() => {
    if (visible) {
      void fetchLayout();
    }
  }, [visible, fetchLayout]);

  const activeBlock: LayoutBlock | null = useMemo(() => {
    if (!layout || selectedBlockId == null) return null;
    return layout.blocks.find((b) => b.block === selectedBlockId) ?? null;
  }, [layout, selectedBlockId]);

  const handleSelectBlock = (block: LayoutBlock) => {
    setSelectedBlockId(block.block);
    const suggested =
      block.corners.find((c) => c.suggested) ?? block.corners[0] ?? null;
    setSelectedCorner(suggested ? suggested.pile : null);
  };

  const handleLoadBlockMission = async () => {
    if (!activeBlock) return;
    if (activeBlock.remaining <= 0) {
      Alert.alert("Block Completed", "Every pile in this block is already marked done.");
      return;
    }
    setBusyAction("load");
    try {
      const res = await loadLayoutMission({
        block: activeBlock.block,
        ...(selectedCorner ? { start: selectedCorner } : {}),
        ...(extension ? { extension } : {}),
      });
      if (!res.success) {
        throw new Error(res.message || "Could not load block mission.");
      }
      onMissionLoaded?.(res);
      onClose();
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      const reason = (apiErr?.reason ?? apiErr?.code ?? "").toUpperCase();
      const msg =
        err instanceof Error ? err.message : "The rover could not build this block mission.";
      if (reason === "NOTHING_TO_MARK") {
        Alert.alert("Nothing To Mark", msg);
      } else if (reason === "START_NOT_CORNER" || reason === "START_UNKNOWN") {
        Alert.alert("Choose a Valid Start Corner", msg);
      } else if (reason === "BAD_SELECTION") {
        Alert.alert("Invalid Block Selection", msg);
      } else {
        Alert.alert("Block Mission Failed", msg);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleAutoCut = async () => {
    setBusyAction("auto");
    try {
      const res = await updateLayoutBlocks({ auto: true });
      if (res.success && res.layout) {
        setLayout(res.layout);
        syncSelection(res.layout, null);
      }
    } catch (err) {
      Alert.alert(
        "Auto-Cut Failed",
        err instanceof Error ? err.message : "Could not recompute blocks.",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearLayout = () => {
    Alert.alert(
      "Clear Site Layout?",
      "Removes the stored site layout from the rover. Any currently loaded mission stays ready.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear Layout",
          style: "destructive",
          onPress: async () => {
            setBusyAction("clear");
            try {
              await clearSiteLayout();
              setLayout(null);
              setErrorMsg("Site layout cleared.");
            } catch (err) {
              Alert.alert(
                "Clear Failed",
                err instanceof Error ? err.message : "Could not clear layout.",
              );
            } finally {
              setBusyAction(null);
            }
          },
        },
      ],
    );
  };

  // Project lat/lon piles + survey_points into SVG 280x200 viewport
  const projected = useMemo(() => {
    if (!layout || layout.pile_list.length === 0) return null;
    const piles = layout.pile_list;
    const survey = layout.survey_points ?? [];
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const p of piles) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }
    const latSpan = Math.max(maxLat - minLat, 1e-6);
    const lonSpan = Math.max(maxLon - minLon, 1e-6);
    const W = 280;
    const H = 200;
    const pad = 16;
    const toX = (lon: number) => pad + ((lon - minLon) / lonSpan) * (W - pad * 2);
    const toY = (lat: number) => H - pad - ((lat - minLat) / latSpan) * (H - pad * 2);

    // Downsample visual dots if extremely large (>1200) to keep RN SVG responsive
    const step = piles.length > 1200 ? Math.ceil(piles.length / 1200) : 1;
    const sampledPiles = step === 1 ? piles : piles.filter((_, i) => i % step === 0);

    return {
      W,
      H,
      piles: sampledPiles.map((p) => ({
        pile: p.pile,
        x: toX(p.lon),
        y: toY(p.lat),
        block: p.block,
        done: p.done,
      })),
      corners: (activeBlock?.corners ?? []).map((c: LayoutCorner) => ({
        ...c,
        x: toX(c.lon),
        y: toY(c.lat),
      })),
      survey: survey
        .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon))
        .map((s) => ({
          name: s.name,
          base: Boolean(s.base),
          x: Math.max(8, Math.min(W - 8, toX(s.lon))),
          y: Math.max(8, Math.min(H - 8, toY(s.lat))),
        })),
    };
  }, [layout, activeBlock]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Site Layout &amp; Block Planning</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {layout
                  ? `${layout.source} · Zone ${layout.zone} · ${layout.done}/${layout.piles} done (${layout.block_count} blocks)`
                  : "Drive large sites one block at a time"}
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeText}>Close</Text>
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color="#38BDF8" />
              <Text style={styles.mutedText}>Loading site layout from rover…</Text>
            </View>
          ) : errorMsg ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
              <TouchableOpacity style={styles.retryBtn} onPress={() => void fetchLayout()}>
                <Text style={styles.retryText}>Refresh</Text>
              </TouchableOpacity>
            </View>
          ) : layout ? (
            <View style={styles.body}>
              {/* Left: SVG Map */}
              <View style={styles.mapCol}>
                {projected ? (
                  <Svg
                    width="100%"
                    height={210}
                    viewBox={`0 0 ${projected.W} ${projected.H}`}
                    style={styles.svg}
                  >
                    {projected.piles.map((pt) => {
                      const isSel = pt.block === selectedBlockId;
                      return (
                        <Circle
                          key={pt.pile}
                          cx={pt.x}
                          cy={pt.y}
                          r={isSel ? 2.4 : 1.7}
                          fill={pt.done ? "#475569" : blockColor(pt.block)}
                          opacity={pt.done ? 0.45 : isSel ? 1 : 0.65}
                        />
                      );
                    })}
                    {projected.corners.map((c) => {
                      const active = c.pile === selectedCorner;
                      return (
                        <Circle
                          key={c.corner}
                          cx={c.x}
                          cy={c.y}
                          r={active ? 6.5 : 4.5}
                          fill={active ? "#10B981" : "transparent"}
                          stroke={active ? "#ECFDF5" : "#F59E0B"}
                          strokeWidth={1.8}
                        />
                      );
                    })}
                    {projected.survey.map((s) => (
                      <Polygon
                        key={s.name}
                        points={`${s.x},${s.y - 6} ${s.x - 5},${s.y + 4} ${s.x + 5},${s.y + 4}`}
                        fill={s.base ? "#F59E0B" : "#CBD5E1"}
                        stroke="#0F172A"
                        strokeWidth={1}
                      />
                    ))}
                    <Line x1={0} y1={0} x2={0} y2={0} stroke="transparent" />
                  </Svg>
                ) : (
                  <View style={styles.centerBox}>
                    <Text style={styles.mutedText}>No piles in layout.</Text>
                  </View>
                )}
                <View style={styles.legendRow}>
                  <Text style={styles.legendText}>● Colored = Blocks</Text>
                  <Text style={styles.legendText}>● Grey = Done</Text>
                  <Text style={[styles.legendText, { color: "#FBBF24" }]}>▲ Survey Base</Text>
                </View>

                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    disabled={busyAction !== null}
                    onPress={() => void handleAutoCut()}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {busyAction === "auto" ? "Cutting…" : "Auto-Cut"}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, styles.dangerBtn]}
                    disabled={busyAction !== null}
                    onPress={handleClearLayout}
                  >
                    <Text style={[styles.secondaryBtnText, { color: "#FCA5A5" }]}>
                      Clear Layout
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Right: Block list & corner selector */}
              <View style={styles.listCol}>
                <ScrollView style={styles.blockScroll}>
                  {layout.blocks.map((b) => {
                    const isSel = b.block === selectedBlockId;
                    const color = blockColor(b.block);
                    const pct = b.piles > 0 ? Math.round((b.done / b.piles) * 100) : 0;
                    return (
                      <TouchableOpacity
                        key={b.block}
                        style={[styles.blockCard, isSel && { borderColor: color, backgroundColor: "#172542" }]}
                        onPress={() => handleSelectBlock(b)}
                        activeOpacity={0.75}
                      >
                        <View style={styles.blockTop}>
                          <Text style={[styles.blockTitle, { color }]}>
                            Block {b.block} (Area {b.area})
                          </Text>
                          <Text style={styles.blockRemain}>{b.remaining} left</Text>
                        </View>
                        <Text style={styles.blockMeta}>
                          Rows {b.first_row}–{b.last_row} · {b.done}/{b.piles} done
                        </Text>
                        <View style={styles.progTrack}>
                          <View style={[styles.progFill, { width: `${pct}%`, backgroundColor: color }]} />
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {activeBlock && (
                  <View style={styles.cornerPanel}>
                    <View style={styles.cornerHeader}>
                      <Text style={styles.cornerLabel}>START CORNER</Text>
                      <Text style={styles.cornerPile}>{selectedCorner ?? "—"}</Text>
                    </View>
                    <View style={styles.cornerGrid}>
                      {activeBlock.corners.map((c) => {
                        const active = c.pile === selectedCorner;
                        return (
                          <TouchableOpacity
                            key={c.corner}
                            style={[
                              styles.cornerBtn,
                              c.suggested && styles.cornerSuggested,
                              active && styles.cornerActive,
                            ]}
                            onPress={() => setSelectedCorner(c.pile)}
                          >
                            <Text
                              style={[
                                styles.cornerBtnText,
                                active && { color: "#052E16" },
                              ]}
                            >
                              {c.suggested ? `${c.corner} ★` : c.corner}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <TouchableOpacity
                      style={[
                        styles.loadBtn,
                        (busyAction !== null || activeBlock.remaining <= 0) && { opacity: 0.5 },
                      ]}
                      disabled={busyAction !== null || activeBlock.remaining <= 0}
                      onPress={() => void handleLoadBlockMission()}
                    >
                      <Text style={styles.loadBtnText}>
                        {busyAction === "load"
                          ? "Building Mission…"
                          : `Load Block ${activeBlock.block} (${activeBlock.remaining} piles)`}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.78)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    maxWidth: 760,
    maxHeight: "90%",
    backgroundColor: "#0F172A",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#1E293B",
    padding: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#1E293B",
  },
  title: { color: "#F8FAFC", fontSize: 17, fontWeight: "700" },
  subtitle: { color: "#94A3B8", fontSize: 12, marginTop: 2 },
  closeBtn: {
    backgroundColor: "#1E293B",
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  closeText: { color: "#E2E8F0", fontSize: 12, fontWeight: "700" },
  centerBox: { paddingVertical: 40, alignItems: "center", gap: 10 },
  mutedText: { color: "#94A3B8", fontSize: 13 },
  errorText: { color: "#FCA5A5", fontSize: 13, textAlign: "center" },
  retryBtn: {
    backgroundColor: "#1475EE",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryText: { color: "#FFFFFF", fontWeight: "700", fontSize: 12 },
  body: {
    flexDirection: "row",
    gap: 14,
    marginTop: 12,
  },
  mapCol: { flex: 1.15, gap: 8 },
  svg: {
    backgroundColor: "#070D19",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#1E293B",
  },
  legendRow: { flexDirection: "row", gap: 12, flexWrap: "wrap" },
  legendText: { color: "#94A3B8", fontSize: 11 },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  secondaryBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#111C33",
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: "center",
  },
  dangerBtn: { borderColor: "rgba(239, 68, 68, 0.45)" },
  secondaryBtnText: { color: "#CBD5E1", fontSize: 12, fontWeight: "700" },
  listCol: { flex: 0.95, gap: 8, maxHeight: 340 },
  blockScroll: { maxHeight: 195 },
  blockCard: {
    backgroundColor: "#111C33",
    borderWidth: 1,
    borderColor: "#1E293B",
    borderRadius: 9,
    padding: 9,
    marginBottom: 7,
  },
  blockTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  blockTitle: { fontSize: 12, fontWeight: "700" },
  blockRemain: { color: "#E2E8F0", fontSize: 11, fontWeight: "700" },
  blockMeta: { color: "#94A3B8", fontSize: 10, marginTop: 2 },
  progTrack: {
    height: 4,
    backgroundColor: "#1E293B",
    borderRadius: 999,
    marginTop: 6,
    overflow: "hidden",
  },
  progFill: { height: "100%", borderRadius: 999 },
  cornerPanel: {
    backgroundColor: "#0B1222",
    borderWidth: 1,
    borderColor: "#1E293B",
    borderRadius: 10,
    padding: 9,
    gap: 8,
  },
  cornerHeader: { flexDirection: "row", justifyContent: "space-between" },
  cornerLabel: { color: "#94A3B8", fontSize: 10, fontWeight: "700" },
  cornerPile: { color: "#34D399", fontSize: 11, fontWeight: "700" },
  cornerGrid: { flexDirection: "row", gap: 6 },
  cornerBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#0F172A",
    borderRadius: 6,
    paddingVertical: 6,
    alignItems: "center",
  },
  cornerSuggested: { borderColor: "rgba(245, 158, 11, 0.65)" },
  cornerActive: { backgroundColor: "#10B981", borderColor: "#34D399" },
  cornerBtnText: { color: "#CBD5E1", fontSize: 11, fontWeight: "700" },
  loadBtn: {
    backgroundColor: "#1475EE",
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: "center",
  },
  loadBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
});
