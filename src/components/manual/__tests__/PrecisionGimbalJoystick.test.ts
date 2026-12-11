jest.mock("react-native", () => ({
  AppState: {
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  View: "View",
}));

jest.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children: unknown }) => children,
  Gesture: {
    Pan: () => ({
      enabled() { return this; },
      minDistance() { return this; },
      onBegin() { return this; },
      onUpdate() { return this; },
      onFinalize() { return this; },
    }),
  },
}));

jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: {
    View: "AnimatedView",
    createAnimatedComponent: (c: unknown) => c,
  },
  runOnJS: (fn: unknown) => fn,
  useAnimatedProps: () => ({}),
  useAnimatedStyle: () => ({}),
  useSharedValue: (v: number) => ({ value: v }),
  withSpring: (v: number) => v,
  withTiming: (v: number) => v,
}));

jest.mock("react-native-svg", () => ({
  __esModule: true,
  default: "Svg",
  Circle: "Circle",
  Line: "Line",
  Path: "Path",
  Polygon: "Polygon",
  Polyline: "Polyline",
  Rect: "Rect",
}));

import { computeJoystickVector } from "../PrecisionGimbalJoystick";

describe("PrecisionGimbalJoystick 4-way cross-gate mapping", () => {
  it("returns IDLE zeroes inside deadzone or on non-finite input", () => {
    expect(computeJoystickVector(0, 0)).toEqual({
      x: 0,
      y: 0,
      throwRatio: 0,
      angleDeg: null,
      axis: "IDLE",
    });
    expect(computeJoystickVector(0.05, -0.04)).toEqual({
      x: 0,
      y: 0,
      throwRatio: 0,
      angleDeg: null,
      axis: "IDLE",
    });
    expect(computeJoystickVector(Number.NaN, 0.5)).toEqual({
      x: 0,
      y: 0,
      throwRatio: 0,
      angleDeg: null,
      axis: "IDLE",
    });
  });

  it("snaps vertical pushes strictly to straight FWD or REV with turn locked at 0", () => {
    const fwd = computeJoystickVector(0.32, 0.78);
    expect(fwd.axis).toBe("FWD");
    expect(fwd.x).toBe(0);
    expect(fwd.y).toBeGreaterThan(0.7);
    expect(fwd.angleDeg).toBe(0);

    const rev = computeJoystickVector(-0.25, -0.54);
    expect(rev.axis).toBe("REV");
    expect(rev.x).toBe(0);
    expect(rev.y).toBeLessThan(0);
    expect(rev.angleDeg).toBe(180);
  });

  it("snaps horizontal pushes strictly to PIVOT_L or PIVOT_R with forward locked at 0", () => {
    const left = computeJoystickVector(-0.82, 0.35);
    expect(left.axis).toBe("PIVOT_L");
    expect(left.y).toBe(0);
    expect(left.x).toBeLessThan(0);
    expect(left.angleDeg).toBe(270);

    const right = computeJoystickVector(0.65, -0.2);
    expect(right.axis).toBe("PIVOT_R");
    expect(right.y).toBe(0);
    expect(right.x).toBeGreaterThan(0);
    expect(right.angleDeg).toBe(90);
  });

  it("never outputs simultaneous non-zero forward and turn across any stick coordinate", () => {
    for (let ix = -10; ix <= 10; ix += 1) {
      for (let iy = -10; iy <= 10; iy += 1) {
        const vec = computeJoystickVector(ix / 10, iy / 10);
        expect(vec.x === 0 || vec.y === 0).toBe(true);
      }
    }
  });
});
