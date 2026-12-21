import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import {
  EMPTY_TRAJECTORY_PREVIEW,
  type TrajectoryPreviewState,
} from "../../../utils/backendTrajectoryPreview";

const mockSerializeShape = jest.fn((id: string, shape: unknown) => JSON.stringify(shape));
const mockTelemetryContext = React.createContext({
  telemetry: { attitude: { yaw_deg: 0 }, state: { armed: false }, rtk: { fix_type: 5 } },
  roverPosition: { lat: 13.1, lng: 80.2 },
});
const mockLiveTelemetryContext = React.createContext({
  telemetry: { attitude: { yaw_deg: 0 }, state: { armed: false }, rtk: { fix_type: 5 } },
  roverPosition: { lat: 13.1, lng: 80.2 },
});
let mockPreview: TrajectoryPreviewState;
let mockSnapshot: {
  waypoints: Array<{ sn: number; lat: number; lon: number }>;
  statusMap: Record<number, { status: string }>;
  activeWaypointIndex: number;
};
const mockSetSharedCamera = jest.fn();

jest.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  StyleSheet: { create: (styles: unknown) => styles, absoluteFillObject: {} },
  TouchableOpacity: "TouchableOpacity",
  Animated: {
    View: "Animated.View",
    Value: jest.fn(() => ({ interpolate: jest.fn() })),
    spring: jest.fn(() => ({ start: jest.fn() })),
    timing: jest.fn(() => ({ start: jest.fn() })),
  },
}));
jest.mock("@rnmapbox/maps", () => ({
  MapView: "MapView",
  Camera: "Camera",
  MarkerView: "MarkerView",
  LineLayer: "LineLayer",
  CircleLayer: "CircleLayer",
  SymbolLayer: "SymbolLayer",
  ShapeSource: (props: any) => {
    // Match the installed Mapbox ShapeSource's serialization on each render.
    mockSerializeShape(props.id, props.shape);
    return React.createElement("ShapeSource", props, props.children);
  },
}));
jest.mock("../../../context/BackendTrajectoryContext", () => ({
  useBackendTrajectory: () => ({ preview: mockPreview }),
}));
jest.mock("../../../context/liveTelemetryStore", () => ({
  shallowEqual: (left: unknown, right: unknown) => left === right,
  useLiveTelemetrySelector: (selector: (snapshot: unknown) => unknown) => selector(React.useContext(mockLiveTelemetryContext)),
}));
jest.mock("../../../context/FieldMapContext", () => ({
  useFieldMap: () => ({
    activeSurface: "mission",
    marking: mockSnapshot,
    mission: mockSnapshot,
    markingPressRef: { current: null },
    missionPressRef: { current: null },
    sharedCamera: null,
    setSharedCamera: mockSetSharedCamera,
  }),
}));
jest.mock("../../../hooks/useMapboxSurface", () => ({
  useMapboxSurface: () => ({ canMount: true, mapReady: false, usingFallback: false }),
}));
jest.mock("../../../config/mapboxConfig", () => ({
  MAPBOX_FALLBACK_STYLE_JSON: "{}",
  mapboxStyleUrlForMode: (mode: string) => mode,
}));
jest.mock("../RoverVehicleIcon", () => ({ RoverVehicleIcon: () => null }));
jest.mock("../MapBottomControlsBar", () => ({ MapBottomControlsBar: () => null }));
jest.mock("../TrajectoryStatusBanner", () => ({ TrajectoryStatusBanner: () => null }));
jest.mock("../OfflineMapStatusBadge", () => ({ OfflineMapStatusBadge: () => null }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: "MaterialCommunityIcons" }));

let mockAppearanceSettings = {
  finishedLine: "dotted-blueprint",
  unfinishedType: "dashed",
  unfinishedColor: "cyan",
  finishedPoints: "blue",
  unfinishedPoints: "grey",
  rtkRibbon: "off",
  targetCircle: "pulse-ring",
};
jest.mock("../../../context/TrajectoryAppearanceContext", () => ({
  useTrajectoryAppearance: () => ({ settings: mockAppearanceSettings }),
}));
import { FieldMapHost } from "../FieldMapHost";
import { NativeTrajectoryLayer, NativeWaypointLayer } from "../NativeMapLayers";

it("remounts waypoint layers when their route anchor is removed", () => {
  const shape = { type: "FeatureCollection" as const, features: [] };
  let tree: ReturnType<typeof TestRenderer.create>;
  act(() => {
    tree = TestRenderer.create(<NativeWaypointLayer sourceId="points" layerId="points-layer" shape={shape} aboveLayerID="route-centre" />);
  });
  const oldGlow = tree!.root.findAllByType("CircleLayer")[0];
  expect(oldGlow.props.aboveLayerID).toBe("route-centre");
  act(() => {
    tree!.update(<NativeWaypointLayer sourceId="points" layerId="points-layer" shape={shape} />);
  });
  const newGlow = tree!.root.findAllByType("CircleLayer")[0];
  expect(newGlow).not.toBe(oldGlow);
  expect(newGlow.props).not.toHaveProperty("aboveLayerID");
  act(() => tree!.unmount());
});

let renderer: ReturnType<typeof TestRenderer.create> | undefined;
const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;

beforeAll(() => {
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});
beforeEach(() => {
  jest.useFakeTimers();
  mockSerializeShape.mockClear();
  mockAppearanceSettings = {
    finishedLine: "dotted-blueprint",
    unfinishedType: "dashed",
    unfinishedColor: "cyan",
    finishedPoints: "blue",
    unfinishedPoints: "grey",
    rtkRibbon: "off",
    targetCircle: "pulse-ring",
  };
  mockPreview = {
    ...EMPTY_TRAJECTORY_PREVIEW,
    phase: "ready",
    points: Array.from({ length: 1500 }, (_, i) => ({
      latitude: 13.1 + i * 0.00001,
      longitude: 80.2 + i * 0.00001,
    })),
  };
  mockSnapshot = {
    waypoints: Array.from({ length: 2500 }, (_, i) => ({
      sn: i + 1,
      lat: 13.1 + i * 0.00001,
      lon: 80.2 + i * 0.00001,
    })),
    statusMap: {},
    activeWaypointIndex: 0,
  };
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  jest.useRealTimers();
});

function fieldMap(tick: number) {
  const liveSnapshot = {
    telemetry: { attitude: { yaw_deg: tick }, state: { armed: false }, rtk: { fix_type: 5 } },
    roverPosition: { lat: 13.1 + tick * 0.00001, lng: 80.2 },
  };
  return (
    <mockLiveTelemetryContext.Provider value={liveSnapshot}>
      <mockTelemetryContext.Provider value={liveSnapshot}>
        <FieldMapHost />
      </mockTelemetryContext.Provider>
    </mockLiveTelemetryContext.Provider>
  );
}

test("rover telemetry and preview metadata do not reserialize unchanged mission geometry", () => {
  act(() => { renderer = TestRenderer.create(fieldMap(0)); });
  expect(mockSerializeShape.mock.calls.map(([id]) => id)).toEqual(["field-trajectory", "field-points"]);

  for (let tick = 1; tick <= 20; tick += 1) {
    mockPreview = { ...mockPreview, message: `Status ${tick}`, navigationPointCount: tick };
    act(() => { renderer!.update(fieldMap(tick)); });
    act(() => { jest.advanceTimersByTime(50); });
  }
  act(() => { jest.advanceTimersByTime(200); });

  expect(mockSerializeShape).toHaveBeenCalledTimes(2);
  const marker = renderer!.root.findByType("MarkerView");
  expect(marker.props.coordinate).toEqual([80.2, 13.1 + 20 * 0.00001]);

  mockSnapshot = { ...mockSnapshot, statusMap: { 1: { status: "completed" } }, activeWaypointIndex: 1 };
  act(() => { renderer!.update(fieldMap(21)); });
  // Advancing activeWaypointIndex intentionally updates both trajectory split and points.
  expect(mockSerializeShape).toHaveBeenCalledTimes(4);
  expect(mockSerializeShape.mock.calls[2][0]).toBe("field-trajectory");
  expect(mockSerializeShape.mock.calls[3][0]).toBe("field-points");
  const waypointShape = mockSerializeShape.mock.calls[3][1] as any;
  expect(waypointShape.features[0].properties.completed).toBe(1);
  expect(waypointShape.features[1].properties.active).toBe(1);
  expect(waypointShape.features[1].properties.sequence).toBe(2);

  mockPreview = { ...mockPreview, points: [...mockPreview.points, { latitude: 13.2, longitude: 80.3 }] };
  act(() => { renderer!.update(fieldMap(22)); });
  expect(mockSerializeShape).toHaveBeenCalledTimes(5);
  expect(mockSerializeShape.mock.calls[4][0]).toBe("field-trajectory");

  mockPreview = { ...mockPreview, phase: "idle" };
  act(() => { renderer!.update(fieldMap(23)); });
  // An idle preview no longer authorizes a route line; waypoint markers stay.
  expect(renderer!.root.findAllByType("ShapeSource").map((node: any) => node.props.id)).toEqual(["field-points"]);
  // Removing the route also removes the points' native above-layer anchor,
  // so Mapbox receives one intentional point-layer refresh.
  expect(mockSerializeShape).toHaveBeenCalledTimes(6);
  expect(mockSerializeShape.mock.calls[5][0]).toBe("field-points");
});

test("authoring layers retain their source options and visual styles", () => {
  const shape = { type: "FeatureCollection" as const, features: [] };
  act(() => {
    renderer = TestRenderer.create(<>
      <NativeTrajectoryLayer sourceId="path-source" layerId="path-layer" shape={shape} variant="authoring" tolerance={0.00001} maxZoomLevel={22} />
      <NativeWaypointLayer sourceId="waypoint-source" layerId="waypoint-layer" shape={shape} variant="authoring" aboveLayerID="path-layer-centre" tolerance={0.00001} maxZoomLevel={22} />
    </>);
  });
  for (const source of renderer!.root.findAllByType("ShapeSource")) {
    expect(source.props.tolerance).toBe(0.00001);
    expect(source.props.maxZoomLevel).toBe(22);
  }
  // Neon Blue route: glow, edge, body and a white centre line, bottom to top.
  const lines = renderer!.root.findAllByType("LineLayer");
  expect(lines.map((node: any) => node.props.id)).toEqual([
    "path-layer-glow",
    "path-layer-edge",
    "path-layer",
    "path-layer-centre",
  ]);
  for (const line of lines) {
    expect(line.props.filter).toEqual(["==", ["get", "kind"], "line"]);
    expect(line.props.style).toMatchObject({ lineCap: "round", lineJoin: "round" });
  }
  expect(lines.map((node: any) => node.props.style.lineColor)).toEqual([
    "#38BDF8",
    "#38BDF8",
    "#1E88FF",
    "#FFFFFF",
  ]);
  expect(lines[0].props.style).toMatchObject({ lineOpacity: 0.45, lineBlur: 5 });

  // Points: a glow under a neon blue circle with a white ring.
  const circles = renderer!.root.findAllByType("CircleLayer");
  expect(circles.map((node: any) => node.props.id)).toEqual([
    "waypoint-layer-glow",
    "waypoint-layer",
  ]);
  expect(circles[0].props.style).toMatchObject({ circleColor: "#38BDF8", circleOpacity: 0.55 });
  expect(circles[0].props.aboveLayerID).toBe("path-layer-centre");
  expect(circles[1].props.aboveLayerID).toBe("waypoint-layer-glow");
  expect(circles[1].props.style).toMatchObject({
    circleColor: "#FFFFFF",
    circleStrokeColor: "#1475EE",
    circleStrokeWidth: 2,
  });
  expect(renderer!.root.findByType("SymbolLayer").props).toMatchObject({
    id: "waypoint-layer-sequence",
    aboveLayerID: "waypoint-layer",
    style: { textField: "{sequence}", textAnchor: "center" },
  });
});

test("mission trajectory layer always exports an anchor with id `${layerId}-centre` for waypoint aboveLayerID", () => {
  const shape = { type: "FeatureCollection" as const, features: [] };
  let testRenderer: ReturnType<typeof TestRenderer.create>;
  act(() => {
    testRenderer = TestRenderer.create(
      <>
        <NativeTrajectoryLayer
          sourceId="generated-trajectory"
          layerId="generated-trajectory-line"
          shape={shape}
          variant="mission"
        />
        <NativeWaypointLayer
          sourceId="mission-points"
          layerId="mission-points-layer"
          shape={shape}
          variant="mission"
          aboveLayerID="generated-trajectory-line-centre"
        />
      </>
    );
  });

  const lines = testRenderer!.root.findAllByType("LineLayer");
  const lineIds = lines.map((l: any) => l.props.id);
  expect(lineIds).toContain("generated-trajectory-line-centre");
  const centre = lines.find((l: any) => l.props.id === "generated-trajectory-line-centre");
  expect(centre?.props.style.lineOpacity).toBe(0);

  const circles = testRenderer!.root.findAllByType("CircleLayer");
  const glow = circles.find((c: any) => c.props.id === "mission-points-layer-glow");
  expect(glow).toBeDefined();
  expect(glow?.props.aboveLayerID).toBe("generated-trajectory-line-centre");

  const symbol = testRenderer!.root.findByType("SymbolLayer");
  expect(symbol.props.id).toBe("mission-points-layer-sequence");
  expect(symbol.props.aboveLayerID).toBe("mission-points-layer");
  expect(symbol.props.style.textField).toBe("{sequence}");

  act(() => testRenderer!.unmount());
});

test("rtk ribbon splits finished and unfinished layers and targetCircle styles differ", () => {
  const shape = { type: "FeatureCollection" as const, features: [] };
  const renderPair = (overrides: Partial<typeof mockAppearanceSettings>) => {
    mockAppearanceSettings = { ...mockAppearanceSettings, ...overrides };
    let r!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      r = TestRenderer.create(
        <>
          <NativeTrajectoryLayer sourceId="traj" layerId="traj-line" shape={shape} variant="mission" />
          <NativeWaypointLayer sourceId="pts" layerId="pts-layer" shape={shape} variant="mission" />
        </>
      );
    });
    return r;
  };

  const pulseTree = renderPair({ rtkRibbon: "on", targetCircle: "pulse-ring" });
  const lines = pulseTree.root.findAllByType("LineLayer");
  const ribbonFin = lines.find((l: any) => l.props.id === "traj-line-ribbon-fin");
  const ribbonUnfin = lines.find((l: any) => l.props.id === "traj-line-ribbon-unfin");
  expect(ribbonFin?.props.style.lineColor).toBe("#10B981");
  expect(ribbonUnfin?.props.style.lineColor).toBe("#94A3B8");
  expect(ribbonUnfin?.props.style.lineDasharray).toEqual([1, 1]);
  expect(
    pulseTree.root.findAllByType("CircleLayer").find((c: any) => c.props.id === "pts-layer-target-outer")?.props.style.circleColor
  ).toBe("transparent");
  act(() => pulseTree.unmount());

  const precTree = renderPair({ targetCircle: "precision-circle" });
  expect(
    precTree.root.findAllByType("CircleLayer").find((c: any) => c.props.id === "pts-layer-target-outer")?.props.style.circleColor
  ).toBe("rgba(20, 117, 238, 0.08)");
  act(() => precTree.unmount());

  const glowTree = renderPair({ targetCircle: "glow-halo" });
  expect(
    glowTree.root.findAllByType("CircleLayer").find((c: any) => c.props.id === "pts-layer-target-outer")?.props.style.circleColor
  ).toBe("rgba(20, 117, 238, 0.22)");
  act(() => glowTree.unmount());

  const offTree = renderPair({ targetCircle: "off" });
  expect(
    offTree.root.findAllByType("CircleLayer").find((c: any) => c.props.id === "pts-layer-target-outer")
  ).toBeUndefined();
  act(() => offTree.unmount());
});

test("FieldMapHost MarkerView overlay honors finishedPoints/unfinishedPoints and suppresses duplicate native ring", () => {
  mockSnapshot = {
    waypoints: [
      { sn: 1, lat: 13.1, lon: 80.2 },
      { sn: 2, lat: 13.1001, lon: 80.2001 },
      { sn: 3, lat: 13.1002, lon: 80.2002 },
    ],
    statusMap: { 1: { status: "completed" } },
    activeWaypointIndex: 1,
  };
  mockAppearanceSettings = {
    ...mockAppearanceSettings,
    finishedPoints: "blue",
    unfinishedPoints: "grey",
    targetCircle: "precision-circle",
  };
  act(() => { renderer = TestRenderer.create(fieldMap(0)); });

  // Trajectory GeoJSON splits at WP 1 (completed).
  const trajCall = mockSerializeShape.mock.calls.find(([id]) => id === "field-trajectory");
  const lineStatuses = (trajCall?.[1] as any)?.features?.map((f: any) => f.properties.lineStatus);
  expect(lineStatuses).toContain("unfinished");

  // Native target ring is disabled while MarkerView draws the richer precision-circle overlay.
  const nativeTarget = renderer!.root.findAllByType("CircleLayer").find((c: any) => c.props.id === "field-points-layer-target-outer");
  expect(nativeTarget).toBeUndefined();

  // Completed dot #1 is filled blue (#1475EE), pending dot #3 has grey border (#64748B).
  const views = renderer!.root.findAllByType("View");
  const hasFilledBlueDone = views.some((v: any) => {
    const s = Array.isArray(v.props.style) ? Object.assign({}, ...v.props.style.filter(Boolean)) : v.props.style;
    return s?.backgroundColor === "#1475EE" && s?.borderColor === "#1475EE";
  });
  const hasGreyPending = views.some((v: any) => {
    const s = Array.isArray(v.props.style) ? Object.assign({}, ...v.props.style.filter(Boolean)) : v.props.style;
    return s?.borderColor === "#64748B" && s?.backgroundColor === "#0D192E";
  });
  expect(hasFilledBlueDone).toBe(true);
  expect(hasGreyPending).toBe(true);
});
