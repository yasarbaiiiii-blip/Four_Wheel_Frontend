import React, { memo } from "react";
import { CircleLayer, LineLayer, ShapeSource, SymbolLayer } from "@rnmapbox/maps";

import { useTrajectoryAppearance } from "../../context/TrajectoryAppearanceContext";

type ShapeSourceProps = React.ComponentProps<typeof ShapeSource>;

interface NativeMapLayerProps {
  sourceId: string;
  layerId: string;
  shape: ShapeSourceProps["shape"];
  variant?: "mission" | "authoring";
  /** Native map layer that this layer group must render above. */
  aboveLayerID?: string;
  /** Disable native target ring when a richer RN MarkerView overlay draws it. */
  showTargetCircle?: boolean;
  tolerance?: ShapeSourceProps["tolerance"];
  maxZoomLevel?: ShapeSourceProps["maxZoomLevel"];
  onPress?: (event: any) => void;
}

const LINE_FILTER: React.ComponentProps<typeof LineLayer>["filter"] = [
  "==", ["get", "kind"], "line",
];

const FINISHED_LINE_FILTER: React.ComponentProps<typeof LineLayer>["filter"] = [
  "all",
  ["==", ["get", "kind"], "line"],
  ["==", ["get", "lineStatus"], "finished"],
];

const UNFINISHED_LINE_FILTER: React.ComponentProps<typeof LineLayer>["filter"] = [
  "all",
  ["==", ["get", "kind"], "line"],
  ["!=", ["get", "lineStatus"], "finished"],
];

const ACTIVE_POINT_FILTER: React.ComponentProps<typeof CircleLayer>["filter"] = [
  "==", ["coalesce", ["get", "active"], 0], 1,
];

// Neon Blue route width interpolation
const zoomWidth = (z15: number, z19: number, z22: number, z24: number): any =>
  ["interpolate", ["linear"], ["zoom"], 15, z15, 19, z19, 22, z22, 24, z24];

const ROUTE_GLOW_STYLE: React.ComponentProps<typeof LineLayer>["style"] = {
  lineColor: "#38BDF8",
  lineWidth: zoomWidth(8, 13, 18, 21),
  lineOpacity: 0.45,
  lineBlur: 5,
  lineCap: "round",
  lineJoin: "round",
};

const ROUTE_EDGE_STYLE: React.ComponentProps<typeof LineLayer>["style"] = {
  lineColor: "#38BDF8",
  lineWidth: zoomWidth(5, 8, 11, 13),
  lineCap: "round",
  lineJoin: "round",
};

const ROUTE_BODY_STYLE: React.ComponentProps<typeof LineLayer>["style"] = {
  lineColor: "#1E88FF",
  lineWidth: zoomWidth(3, 5, 7, 8),
  lineCap: "round",
  lineJoin: "round",
};

const ROUTE_CENTRE_STYLE: React.ComponentProps<typeof LineLayer>["style"] = {
  lineColor: "#FFFFFF",
  lineWidth: zoomWidth(1, 1.6, 2.2, 2.6),
  lineOpacity: 0.95,
  lineCap: "round",
  lineJoin: "round",
};

// Point colours. Neon blue is a planned or pending point; green, grey and red
// show a finished, skipped or failed point so progress is never hidden by the
// new look. The mission map sets `failed`, `skipped` and `completed` (1 = yes).
const POINT_NEON = "#1475EE";
const POINT_GLOW_NEON = "#38BDF8";
const POINT_DONE = "#16B980";
const POINT_SKIPPED = "#8FA1BC";
const POINT_FAILED = "#D94A42";

// Mapbox GL Native strictly requires zoom-based interpolate expressions to be pure
// camera expressions (literal numeric stops). Feature property expressions like "case"
// or "get" inside zoom stops cause Mapbox Native C++ to discard the layer.
const zoomRadius = (z12: number, z16: number, z19: number, z22: number): any => [
  "interpolate", ["linear"], ["zoom"],
  12, z12,
  16, z16,
  19, z19,
  22, z22,
];

const MISSION_POINT_GLOW_STYLE: React.ComponentProps<typeof CircleLayer>["style"] = {
  circleRadius: zoomRadius(11, 13.5, 16.5, 19.5),
  circleColor: "#38BDF8",
  circleOpacity: 0,
};

const AUTHORING_POINT_STYLE: React.ComponentProps<typeof CircleLayer>["style"] = {
  circleRadius: zoomRadius(7.5, 9.5, 11.5, 13.5),
  circleColor: "#FFFFFF",
  circleStrokeColor: POINT_NEON,
  circleStrokeWidth: 2,
};

const AUTHORING_POINT_GLOW_STYLE: React.ComponentProps<typeof CircleLayer>["style"] = {
  circleRadius: zoomRadius(11, 13.5, 16.5, 19.5),
  circleColor: POINT_GLOW_NEON,
  circleOpacity: 0.55,
  circleBlur: 0.9,
};

// ShapeSource serializes its entire GeoJSON whenever it renders. Keep the
// source and its children behind a memo boundary so rover/camera updates do
// not serialize unchanged mission geometry or rebuild native layer styles.
export const NativeTrajectoryLayer = memo(function NativeTrajectoryLayer({
  sourceId,
  layerId,
  shape,
  variant = "mission",
  tolerance,
  maxZoomLevel,
}: NativeMapLayerProps) {
  const { settings } = useTrajectoryAppearance();

  if (variant === "authoring") {
    return (
      <ShapeSource
        id={sourceId}
        shape={shape}
        tolerance={tolerance}
        maxZoomLevel={maxZoomLevel}
      >
        <LineLayer id={`${layerId}-glow`} filter={LINE_FILTER} style={ROUTE_GLOW_STYLE} />
        <LineLayer id={`${layerId}-edge`} filter={LINE_FILTER} style={ROUTE_EDGE_STYLE} />
        <LineLayer id={layerId} filter={LINE_FILTER} style={ROUTE_BODY_STYLE} />
        <LineLayer id={`${layerId}-centre`} filter={LINE_FILTER} style={ROUTE_CENTRE_STYLE} />
      </ShapeSource>
    );
  }

  const showRibbon = settings.rtkRibbon === "on";

  // Finished line styling flags
  const isFinishedDotted = settings.finishedLine === "dotted-blueprint";
  const isFinishedBlue = settings.finishedLine === "solid-blue";
  const isFinishedGreen = settings.finishedLine === "solid-green";
  const isFinishedGrey = settings.finishedLine === "faded-grey";

  // Unfinished line styling parameters (matches AppearanceSettingsCard preview)
  const unfinColor =
    settings.unfinishedColor === "grey"
      ? "#94A3B8"
      : settings.unfinishedColor === "indigo"
        ? "#6366F1"
        : "#38BDF8";
  const unfinDash =
    settings.unfinishedType === "dashed"
      ? [2.5, 1.5]
      : settings.unfinishedType === "dots"
        ? [0.5, 2]
        : undefined;

  const layers: React.ReactElement[] = [];

  if (showRibbon) {
    // Match preview: green solid ribbon on finished leg, muted dashed grey on unfinished leg.
    layers.push(
      <LineLayer
        key={`${layerId}-ribbon-fin`}
        id={`${layerId}-ribbon-fin`}
        filter={FINISHED_LINE_FILTER}
        style={{
          lineColor: "#10B981",
          lineWidth: zoomWidth(16, 24, 34, 44),
          lineOpacity: 0.22,
          lineCap: "round",
          lineJoin: "round",
        }}
      />,
      <LineLayer
        key={`${layerId}-ribbon-unfin`}
        id={`${layerId}-ribbon-unfin`}
        filter={UNFINISHED_LINE_FILTER}
        style={{
          lineColor: "#94A3B8",
          lineWidth: zoomWidth(16, 24, 34, 44),
          lineOpacity: 0.12,
          lineDasharray: [1, 1],
          lineCap: "round",
          lineJoin: "round",
        }}
      />,
    );
  }

  // Unfinished line (crisp stroke matching Settings preview — no heavy glow muddying dashes/dots).
  layers.push(
    <LineLayer
      key={`${layerId}-unfin-body`}
      id={`${layerId}-unfin-body`}
      filter={UNFINISHED_LINE_FILTER}
      style={{
        lineColor: unfinColor,
        lineWidth: zoomWidth(2.6, 3.6, 5, 6.2),
        lineDasharray: unfinDash,
        lineCap: "round",
        lineJoin: "round",
      }}
    />,
  );

  // Finished line (matches AppearanceSettingsCard preview exactly).
  if (isFinishedDotted) {
    layers.push(
      <LineLayer
        key={`${layerId}-fin-dotted`}
        id={`${layerId}-fin-dotted`}
        filter={FINISHED_LINE_FILTER}
        style={{
          lineColor: "#1475EE",
          lineWidth: zoomWidth(2.6, 3.8, 5.2, 6.5),
          lineDasharray: [0.5, 2],
          lineCap: "round",
          lineJoin: "round",
        }}
      />,
    );
  } else if (isFinishedBlue) {
    layers.push(
      <LineLayer
        key={`${layerId}-fin-body`}
        id={`${layerId}-fin-body`}
        filter={FINISHED_LINE_FILTER}
        style={{
          lineColor: "#1475EE",
          lineWidth: zoomWidth(3.4, 4.8, 6.5, 8),
          lineCap: "round",
          lineJoin: "round",
        }}
      />,
    );
  } else if (isFinishedGreen) {
    layers.push(
      <LineLayer
        key={`${layerId}-fin-body`}
        id={`${layerId}-fin-body`}
        filter={FINISHED_LINE_FILTER}
        style={{
          lineColor: "#16B980",
          lineWidth: zoomWidth(3.4, 4.8, 6.5, 8),
          lineCap: "round",
          lineJoin: "round",
        }}
      />,
    );
  } else if (isFinishedGrey) {
    layers.push(
      <LineLayer
        key={`${layerId}-fin-grey`}
        id={`${layerId}-fin-grey`}
        filter={FINISHED_LINE_FILTER}
        style={{
          lineColor: "#64748B",
          lineWidth: zoomWidth(3.2, 4.5, 6, 7.5),
          lineOpacity: 0.45,
          lineCap: "round",
          lineJoin: "round",
        }}
      />,
    );
  }

  // Invisible anchor line layer: Mapbox GL Native Android requires aboveLayerID to point
  // to a layer that exists in the style. Keeping opacity 0 preserves the anchor contract
  // without painting a solid stroke over dashed/dotted trajectory segments.
  layers.push(
    <LineLayer
      key={`${layerId}-centre`}
      id={`${layerId}-centre`}
      filter={LINE_FILTER}
      style={{
        lineColor: "#000000",
        lineWidth: 0,
        lineOpacity: 0,
      }}
    />,
  );

  return (
    <ShapeSource
      id={sourceId}
      shape={shape}
      tolerance={tolerance}
      maxZoomLevel={maxZoomLevel}
    >
      {layers}
    </ShapeSource>
  );
});

export const NativeWaypointLayer = memo(function NativeWaypointLayer({
  sourceId,
  layerId,
  shape,
  variant = "mission",
  aboveLayerID,
  showTargetCircle: showTargetCircleProp = true,
  tolerance,
  maxZoomLevel,
  onPress,
}: NativeMapLayerProps) {
  const { settings } = useTrajectoryAppearance();
  const authoring = variant === "authoring";

  const doneColor =
    settings.finishedPoints === "blue" ? "#1475EE" : "#16B980";
  const pendingStrokeColor =
    settings.unfinishedPoints === "blue" ? "#38BDF8" : "#64748B";
  const pendingTextColor =
    settings.unfinishedPoints === "blue" ? "#38BDF8" : "#94A3B8";

  // Match AppearanceSettingsCard preview: filled done dots, dark active/pending cores,
  // while keeping failed (red) and skipped (slate) clearly distinct.
  const dynamicPointStroke: any = [
    "case",
    ["==", ["get", "failed"], 1], POINT_FAILED,
    ["==", ["get", "skipped"], 1], POINT_SKIPPED,
    ["==", ["get", "completed"], 1], doneColor,
    ["==", ["get", "active"], 1], "#1475EE",
    pendingStrokeColor,
  ];

  const dynamicPointFill: any = [
    "case",
    ["==", ["get", "failed"], 1], "#3F1515",
    ["==", ["get", "skipped"], 1], "#1E293B",
    ["==", ["get", "completed"], 1], doneColor,
    ["==", ["get", "active"], 1], "#0E2442",
    "#0D192E",
  ];

  const dynamicPointTextColor: any = [
    "case",
    ["==", ["get", "failed"], 1], "#FCA5A5",
    ["==", ["get", "skipped"], 1], "#CBD5E1",
    ["==", ["get", "completed"], 1], "#FFFFFF",
    ["==", ["get", "active"], 1], "#38BDF8",
    pendingTextColor,
  ];

  const dynamicPointStrokeWidth: any = [
    "case",
    ["==", ["get", "active"], 1], 2.4,
    1.8,
  ];

  const missionPointStyle: React.ComponentProps<typeof CircleLayer>["style"] = {
    circleRadius: zoomRadius(7.5, 9.5, 11.5, 13.5),
    circleColor: dynamicPointFill,
    circleStrokeColor: dynamicPointStroke,
    circleStrokeWidth: dynamicPointStrokeWidth,
  };

  const missionWaypointLabelStyle: React.ComponentProps<typeof SymbolLayer>["style"] = {
    textField: "{sequence}",
    textSize: ["interpolate", ["linear"], ["zoom"], 12, 7.5, 16, 9, 19, 10.5, 22, 12],
    textColor: dynamicPointTextColor,
    textHaloColor: "rgba(0, 0, 0, 0)",
    textHaloWidth: 0,
    textOffset: [0, 0],
    textAnchor: "center",
    textAllowOverlap: true,
    textIgnorePlacement: true,
  };

  const waypointLabelStyle: React.ComponentProps<typeof SymbolLayer>["style"] = {
    textField: "{sequence}",
    textSize: ["interpolate", ["linear"], ["zoom"], 12, 7.5, 16, 9, 19, 10.5, 22, 12],
    textColor: "#0F172A",
    textHaloColor: "#FFFFFF",
    textHaloWidth: 1.2,
    textHaloBlur: 0.1,
    textOffset: [0, 0],
    textAnchor: "center",
    textAllowOverlap: true,
    textIgnorePlacement: true,
  };

  const showTargetCircle =
    !authoring && showTargetCircleProp && settings.targetCircle !== "off";

  const layers: React.ReactElement[] = [];

  layers.push(
    <CircleLayer
      key={`${layerId}-glow`}
      id={`${layerId}-glow`}
      {...(aboveLayerID ? { aboveLayerID } : {})}
      style={authoring ? AUTHORING_POINT_GLOW_STYLE : MISSION_POINT_GLOW_STYLE}
    />,
  );

  let pointAnchor = `${layerId}-glow`;

  if (showTargetCircle) {
    const outerStyle: React.ComponentProps<typeof CircleLayer>["style"] =
      settings.targetCircle === "precision-circle"
        ? {
            circleRadius: zoomRadius(16.5, 20.5, 25, 29.5),
            circleColor: "rgba(20, 117, 238, 0.08)",
            circleStrokeColor: "#1475EE",
            circleStrokeWidth: 1.6,
            circleOpacity: 0.85,
          }
        : settings.targetCircle === "glow-halo"
          ? {
              circleRadius: zoomRadius(18, 22.5, 27.5, 32.5),
              circleColor: "rgba(20, 117, 238, 0.22)",
              circleStrokeColor: "#1475EE",
              circleStrokeWidth: 1.5,
              circleBlur: 0.15,
            }
          : {
              // pulse-ring
              circleRadius: zoomRadius(14.5, 18, 22, 26),
              circleColor: "transparent",
              circleStrokeColor: "#1475EE",
              circleStrokeWidth: 1.8,
              circleOpacity: 0.95,
            };

    const innerStyle: React.ComponentProps<typeof CircleLayer>["style"] =
      settings.targetCircle === "precision-circle"
        ? {
            circleRadius: zoomRadius(10.5, 13.5, 16.5, 19.5),
            circleColor: "transparent",
            circleStrokeColor: "#38BDF8",
            circleStrokeWidth: 1.2,
          }
        : settings.targetCircle === "glow-halo"
          ? {
              circleRadius: zoomRadius(12, 15, 18.5, 22),
              circleColor: "rgba(56, 189, 248, 0.15)",
              circleStrokeColor: "#38BDF8",
              circleStrokeWidth: 1.2,
            }
          : {
              // pulse-ring
              circleRadius: zoomRadius(10.5, 13.5, 16.5, 19.5),
              circleColor: "rgba(20, 117, 238, 0.15)",
              circleStrokeColor: "#38BDF8",
              circleStrokeWidth: 1.2,
            };

    layers.push(
      <CircleLayer
        key={`${layerId}-target-outer`}
        id={`${layerId}-target-outer`}
        aboveLayerID={`${layerId}-glow`}
        filter={ACTIVE_POINT_FILTER}
        style={outerStyle}
      />,
      <CircleLayer
        key={`${layerId}-target-inner`}
        id={`${layerId}-target-inner`}
        aboveLayerID={`${layerId}-target-outer`}
        filter={ACTIVE_POINT_FILTER}
        style={innerStyle}
      />,
    );
    pointAnchor = `${layerId}-target-inner`;
  }

  layers.push(
    <CircleLayer
      key={layerId}
      id={layerId}
      aboveLayerID={pointAnchor}
      style={authoring ? AUTHORING_POINT_STYLE : missionPointStyle}
    />,
    <SymbolLayer
      key={`${layerId}-sequence`}
      id={`${layerId}-sequence`}
      aboveLayerID={layerId}
      style={authoring ? waypointLabelStyle : missionWaypointLabelStyle}
    />,
  );

  return (
    <ShapeSource
      key={aboveLayerID ?? "no-route-anchor"}
      id={sourceId}
      shape={shape}
      tolerance={tolerance}
      maxZoomLevel={maxZoomLevel}
      onPress={onPress}
    >
      {layers}
    </ShapeSource>
  );
});

// Row extension points: navigation-only stops past a row end. Amber with an
// "X" so they never read as numbered marking points.
const EXTENSION_POINT_STYLE: React.ComponentProps<typeof CircleLayer>["style"] = {
  circleRadius: ["interpolate", ["linear"], ["zoom"], 12, 7.5, 16, 9.5, 19, 11.5, 22, 13.5],
  circleColor: "#f59e0b",
  circleOpacity: 0.9,
  circleStrokeColor: "#0f172a",
  circleStrokeWidth: 2,
};

const EXTENSION_LABEL_STYLE: React.ComponentProps<typeof SymbolLayer>["style"] = {
  textField: "{label}",
  textSize: ["interpolate", ["linear"], ["zoom"], 12, 7.5, 16, 9.5, 19, 11.5, 22, 13],
  textColor: "#0f172a",
  textAnchor: "center",
  textAllowOverlap: true,
  textIgnorePlacement: true,
};

export const NativeExtensionPointLayer = memo(function NativeExtensionPointLayer({
  sourceId,
  layerId,
  shape,
  tolerance,
  maxZoomLevel,
}: NativeMapLayerProps) {
  return (
    <ShapeSource
      id={sourceId}
      shape={shape}
      tolerance={tolerance}
      maxZoomLevel={maxZoomLevel}
    >
      <CircleLayer id={layerId} style={EXTENSION_POINT_STYLE} />
      <SymbolLayer id={`${layerId}-label`} style={EXTENSION_LABEL_STYLE} />
    </ShapeSource>
  );
});

const REMOTE_FOLLOW_TETHER_STYLE: React.ComponentProps<typeof LineLayer>["style"] = {
  lineColor: [
    "case",
    ["==", ["get", "out_of_range"], 1],
    "#EF4444",
    ["==", ["get", "threshold_met"], 0],
    "#F59E0B",
    "#10B981",
  ] as any,
  lineWidth: 4,
  lineDasharray: [2.5, 2],
  lineCap: "round",
  lineJoin: "round",
  lineOpacity: 0.94,
};

export const NativeRemoteFollowTetherLayer = memo(function NativeRemoteFollowTetherLayer({
  sourceId,
  layerId,
  shape,
}: Pick<NativeMapLayerProps, "sourceId" | "layerId" | "shape">) {
  return (
    <ShapeSource id={sourceId} shape={shape}>
      <LineLayer id={layerId} style={REMOTE_FOLLOW_TETHER_STYLE} />
    </ShapeSource>
  );
});
