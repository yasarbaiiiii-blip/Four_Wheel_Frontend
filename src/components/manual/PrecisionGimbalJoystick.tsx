/**
 * Precision 4-Way Cross-Gate Gimbal Joystick (Solid Machined Hardware UI)
 *
 * - Anodized circular well (#0D0F13) with a machined "+" cross track
 * - Strictly snaps along the 4 cardinal axes so forward/reverse throttle and
 *   left/right in-place pivot never mix (diagonal steering is blocked)
 * - Smooth proportional throw (0%..100%) along the active rail for smooth
 *   acceleration, deceleration, and pivot rate control
 * - Color-coded active rail glow & outer bezel arc (Emerald FWD, Orange REV,
 *   Sky Blue PIVOT L / R)
 * - 60 fps UI-thread spring-damper return via Reanimated + Gesture Handler
 */

import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { AppState, StyleSheet, View, type AppStateStatus } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Line,
  Path,
  Polygon,
  Polyline,
  Rect,
} from "react-native-svg";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedPolygon = Animated.createAnimatedComponent(Polygon);
const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedPolyline = Animated.createAnimatedComponent(Polyline);

const RING_R = 93;
const CIRC = 2 * Math.PI * RING_R;
const DEADZONE = 0.08;

const CROSS_GATE_PATH =
  "M 80 18 Q 80 12 86 12 L 114 12 Q 120 12 120 18 L 120 80 L 182 80 Q 188 80 188 86 L 188 114 Q 188 120 182 120 L 120 120 L 120 182 Q 120 188 114 188 L 86 188 Q 80 188 80 182 L 80 120 L 18 120 Q 12 120 12 114 L 12 86 Q 12 80 18 80 L 80 80 Z";

const SPRING_CONFIG = {
  damping: 18,
  stiffness: 230,
  mass: 0.7,
};

export type JoystickCardinalAxis = "IDLE" | "FWD" | "REV" | "PIVOT_L" | "PIVOT_R";

export interface JoystickVector {
  /** Normalized lateral axis (-1 left .. +1 right), always 0 when moving vertically */
  x: number;
  /** Normalized longitudinal axis (-1 reverse .. +1 forward), always 0 when pivoting */
  y: number;
  /** Scaled throw magnitude (0 .. 1) along the active cardinal axis */
  throwRatio: number;
  /** Cardinal direction in degrees (0 = FWD, 90 = PIVOT_R, 180 = REV, 270 = PIVOT_L), or null at idle */
  angleDeg: number | null;
  /** Active locked cardinal channel */
  axis: JoystickCardinalAxis;
}

export interface PrecisionGimbalJoystickProps {
  /** Diameter of the circular gimbal well in dp (default 200) */
  size?: number;
  /** Disables interaction and immediately zeroes output when false */
  enabled?: boolean;
  /** Called while dragging (~30 Hz) and with zeroes on release/disable */
  onChange: (vector: JoystickVector) => void;
  /** Called immediately once when the operator releases the stick */
  onRelease?: () => void;
}

/** Snaps normalized input strictly to the dominant N / S / E / W rail. */
function snapToCrossRail(nx: number, ny: number): {
  sx: number;
  sy: number;
  axisMag: number;
  dir: JoystickCardinalAxis;
} {
  "worklet";
  if (Math.hypot(nx, ny) < DEADZONE) {
    return { sx: 0, sy: 0, axisMag: 0, dir: "IDLE" };
  }
  const absX = Math.abs(nx);
  const absY = Math.abs(ny);
  if (absY >= absX) {
    const sy = Math.max(-1, Math.min(1, ny));
    const axisMag = Math.min(1, Math.abs(sy));
    if (axisMag < DEADZONE) {
      return { sx: 0, sy: 0, axisMag: 0, dir: "IDLE" };
    }
    return {
      sx: 0,
      sy,
      axisMag,
      dir: sy >= 0 ? "FWD" : "REV",
    };
  }
  const sx = Math.max(-1, Math.min(1, nx));
  const axisMag = Math.min(1, Math.abs(sx));
  if (axisMag < DEADZONE) {
    return { sx: 0, sy: 0, axisMag: 0, dir: "IDLE" };
  }
  return {
    sx,
    sy: 0,
    axisMag,
    dir: sx >= 0 ? "PIVOT_R" : "PIVOT_L",
  };
}

/**
 * Pure 4-way D-pad vector mapper. Guarantees `(x === 0 || y === 0)` so the
 * rover accelerates/decelerates straight or pivots in place without steering mix.
 */
export function computeJoystickVector(nx: number, ny: number): JoystickVector {
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
    return { x: 0, y: 0, throwRatio: 0, angleDeg: null, axis: "IDLE" };
  }
  const snapped = snapToCrossRail(nx, ny);
  if (snapped.dir === "IDLE") {
    return { x: 0, y: 0, throwRatio: 0, angleDeg: null, axis: "IDLE" };
  }
  const throwRatio = Number(
    ((snapped.axisMag - DEADZONE) / (1 - DEADZONE)).toFixed(3),
  );
  switch (snapped.dir) {
    case "FWD":
      return { x: 0, y: throwRatio, throwRatio, angleDeg: 0, axis: "FWD" };
    case "REV":
      return { x: 0, y: -throwRatio, throwRatio, angleDeg: 180, axis: "REV" };
    case "PIVOT_R":
      return { x: throwRatio, y: 0, throwRatio, angleDeg: 90, axis: "PIVOT_R" };
    case "PIVOT_L":
      return { x: -throwRatio, y: 0, throwRatio, angleDeg: 270, axis: "PIVOT_L" };
    default:
      return { x: 0, y: 0, throwRatio: 0, angleDeg: null, axis: "IDLE" };
  }
}

export const PrecisionGimbalJoystick: React.FC<PrecisionGimbalJoystickProps> = ({
  size = 200,
  enabled = true,
  onChange,
  onRelease,
}) => {
  const capSize = Math.round(size * 0.295);
  const maxTravelPx = Math.max(28, size / 2 - capSize / 2 - 4);

  const curX = useSharedValue(0);
  const curY = useSharedValue(0);
  const capScale = useSharedValue(1);
  const isFullShared = useSharedValue(0);

  const lastEmitMsRef = useRef(0);
  const onChangeRef = useRef(onChange);
  const onReleaseRef = useRef(onRelease);
  onChangeRef.current = onChange;
  onReleaseRef.current = onRelease;

  const emitVector = useCallback((nx: number, ny: number, force = false) => {
    const now = Date.now();
    if (!force && now - lastEmitMsRef.current < 30) return;
    lastEmitMsRef.current = now;
    onChangeRef.current(computeJoystickVector(nx, ny));
  }, []);

  const handleGestureEnd = useCallback(() => {
    emitVector(0, 0, true);
    onReleaseRef.current?.();
  }, [emitVector]);

  const resetStick = useCallback(() => {
    curX.value = withSpring(0, SPRING_CONFIG);
    curY.value = withSpring(0, SPRING_CONFIG);
    capScale.value = withTiming(1, { duration: 120 });
    isFullShared.value = 0;
    handleGestureEnd();
  }, [capScale, curX, curY, handleGestureEnd, isFullShared]);

  useEffect(() => {
    if (!enabled) {
      resetStick();
    }
  }, [enabled, resetStick]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next: AppStateStatus) => {
      if (next !== "active") {
        resetStick();
      }
    });
    return () => {
      sub.remove();
      onChangeRef.current({ x: 0, y: 0, throwRatio: 0, angleDeg: null, axis: "IDLE" });
      onReleaseRef.current?.();
    };
  }, [resetStick]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .minDistance(0)
        .onBegin(() => {
          capScale.value = withTiming(1.05, { duration: 90 });
        })
        .onUpdate((e) => {
          let dx = e.translationX;
          let dy = -e.translationY; // Screen down -> negative Y (reverse)
          const dist = Math.hypot(dx, dy);
          if (dist > maxTravelPx) {
            dx = (dx / dist) * maxTravelPx;
            dy = (dy / dist) * maxTravelPx;
          }
          const nx = dx / maxTravelPx;
          const ny = dy / maxTravelPx;
          const snapped = snapToCrossRail(nx, ny);
          curX.value = snapped.sx;
          curY.value = snapped.sy;

          const activeMag =
            snapped.axisMag < DEADZONE
              ? 0
              : (snapped.axisMag - DEADZONE) / (1 - DEADZONE);
          isFullShared.value = activeMag >= 0.98 ? 1 : 0;

          runOnJS(emitVector)(snapped.sx, snapped.sy, false);
        })
        .onFinalize(() => {
          curX.value = withSpring(0, SPRING_CONFIG);
          curY.value = withSpring(0, SPRING_CONFIG);
          capScale.value = withTiming(1, { duration: 120 });
          isFullShared.value = 0;
          runOnJS(handleGestureEnd)();
        }),
    [capScale, curX, curY, emitVector, enabled, handleGestureEnd, isFullShared, maxTravelPx],
  );

  const capAnimStyle = useAnimatedStyle(() => {
    const isPivot = Math.abs(curX.value) > Math.abs(curY.value) && Math.abs(curX.value) >= DEADZONE;
    const isRev = curY.value <= -DEADZONE;
    const isFwd = curY.value >= DEADZONE;
    return {
      borderColor: isFwd
        ? "#16A34A"
        : isRev
          ? "#F97316"
          : isPivot
            ? "#38BDF8"
            : "#64748B",
      transform: [
        { translateX: curX.value * maxTravelPx },
        { translateY: -curY.value * maxTravelPx },
        { scale: capScale.value },
      ],
    };
  });

  const pipAnimStyle = useAnimatedStyle(() => {
    const isPivot = Math.abs(curX.value) > Math.abs(curY.value) && Math.abs(curX.value) >= DEADZONE;
    const isRev = curY.value <= -DEADZONE;
    const isFwd = curY.value >= DEADZONE;
    const activeColor = isFwd
      ? isFullShared.value === 1
        ? "#4ADE80"
        : "#16A34A"
      : isRev
        ? "#F97316"
        : isPivot
          ? "#38BDF8"
          : "#F97316";
    const activeBorder = isFwd
      ? "#BBF7D0"
      : isPivot
        ? "#BAE6FD"
        : "#FED7AA";
    return {
      backgroundColor: activeColor,
      borderColor: activeBorder,
    };
  });

  const arcCwProps = useAnimatedProps(() => {
    const mag = Math.min(1, Math.hypot(curX.value, curY.value));
    const activeMag = mag < DEADZONE ? 0 : (mag - DEADZONE) / (1 - DEADZONE);
    if (activeMag <= 0.005) {
      return {
        opacity: 0,
        stroke: "#F97316",
        strokeDasharray: [0, CIRC],
        rotation: 0,
        originX: 100,
        originY: 100,
      };
    }
    const isPivot = Math.abs(curX.value) > Math.abs(curY.value);
    const stroke = isPivot
      ? "#38BDF8"
      : curY.value >= 0
        ? "#16A34A"
        : "#F97316";
    const svgDeg = Math.atan2(-curY.value, curX.value) * (180 / Math.PI);
    const halfLen = (CIRC / 4) * activeMag;
    return {
      opacity: 1,
      stroke,
      strokeDasharray: [halfLen, CIRC],
      rotation: svgDeg,
      originX: 100,
      originY: 100,
    };
  });

  const arcCcwProps = useAnimatedProps(() => {
    const mag = Math.min(1, Math.hypot(curX.value, curY.value));
    const activeMag = mag < DEADZONE ? 0 : (mag - DEADZONE) / (1 - DEADZONE);
    if (activeMag <= 0.005) {
      return {
        opacity: 0,
        stroke: "#F97316",
        strokeDasharray: [0, CIRC],
        rotation: 0,
        originX: 100,
        originY: 100,
      };
    }
    const isPivot = Math.abs(curX.value) > Math.abs(curY.value);
    const stroke = isPivot
      ? "#38BDF8"
      : curY.value >= 0
        ? "#16A34A"
        : "#F97316";
    const svgDeg = Math.atan2(-curY.value, curX.value) * (180 / Math.PI);
    const sweepHalf = activeMag * 90;
    const halfLen = (CIRC / 4) * activeMag;
    return {
      opacity: 1,
      stroke,
      strokeDasharray: [halfLen, CIRC],
      rotation: svgDeg - sweepHalf,
      originX: 100,
      originY: 100,
    };
  });

  const beamUpProps = useAnimatedProps(() => {
    const active = curY.value >= DEADZONE ? (curY.value - DEADZONE) / (1 - DEADZONE) : 0;
    return { opacity: active > 0 ? 0.16 + active * 0.34 : 0 };
  });
  const beamDownProps = useAnimatedProps(() => {
    const active = curY.value <= -DEADZONE ? (-curY.value - DEADZONE) / (1 - DEADZONE) : 0;
    return { opacity: active > 0 ? 0.16 + active * 0.34 : 0 };
  });
  const beamLeftProps = useAnimatedProps(() => {
    const active = curX.value <= -DEADZONE ? (-curX.value - DEADZONE) / (1 - DEADZONE) : 0;
    return { opacity: active > 0 ? 0.16 + active * 0.34 : 0 };
  });
  const beamRightProps = useAnimatedProps(() => {
    const active = curX.value >= DEADZONE ? (curX.value - DEADZONE) / (1 - DEADZONE) : 0;
    return { opacity: active > 0 ? 0.16 + active * 0.34 : 0 };
  });

  const chevUpProps = useAnimatedProps(() => ({
    stroke: curY.value >= DEADZONE ? "#FFFFFF" : "#64748B",
  }));
  const chevDownProps = useAnimatedProps(() => ({
    stroke: curY.value <= -DEADZONE ? "#FFFFFF" : "#64748B",
  }));
  const chevLeftProps = useAnimatedProps(() => ({
    stroke: curX.value <= -DEADZONE ? "#FFFFFF" : "#64748B",
  }));
  const chevRightProps = useAnimatedProps(() => ({
    stroke: curX.value >= DEADZONE ? "#FFFFFF" : "#64748B",
  }));

  const shaftBodyProps = useAnimatedProps(() => {
    const mag = Math.min(1, Math.hypot(curX.value, curY.value));
    if (mag <= 0.04) {
      return { opacity: 0, points: "100,100 100,100 100,100 100,100" };
    }
    const sx = 100 + curX.value * 66;
    const sy = 100 - curY.value * 66;
    const nxp = -curY.value / mag;
    const nyp = -curX.value / mag;
    const baseHalf = 6.5;
    const tipHalf = 10.5;
    return {
      opacity: 1,
      points: `${(100 + nxp * baseHalf).toFixed(1)},${(100 + nyp * baseHalf).toFixed(1)} ${(100 - nxp * baseHalf).toFixed(1)},${(100 - nyp * baseHalf).toFixed(1)} ${(sx - nxp * tipHalf).toFixed(1)},${(sy - nyp * tipHalf).toFixed(1)} ${(sx + nxp * tipHalf).toFixed(1)},${(sy + nyp * tipHalf).toFixed(1)}`,
    };
  });

  const shaftSpineProps = useAnimatedProps(() => {
    const mag = Math.min(1, Math.hypot(curX.value, curY.value));
    if (mag <= 0.04) {
      return { opacity: 0, x2: 100, y2: 100 };
    }
    return {
      opacity: 0.85,
      x2: 100 + curX.value * 66,
      y2: 100 - curY.value * 66,
    };
  });

  return (
    <GestureDetector gesture={panGesture}>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel="Rover 4-way cross-gate remote drive joystick"
        style={[
          styles.well,
          { width: size, height: size, borderRadius: size / 2 },
          !enabled && styles.wellDisabled,
        ]}
      >
        <Svg style={StyleSheet.absoluteFill} viewBox="0 0 200 200">
          {/* Outer anodized bezel groove */}
          <Circle
            cx={100}
            cy={100}
            r={RING_R}
            fill="none"
            stroke="#1E222A"
            strokeWidth={5.5}
          />

          {/* Unified machined "+" cross gate */}
          <Path
            d={CROSS_GATE_PATH}
            fill="#121722"
            stroke="#2B3548"
            strokeWidth={1.6}
          />

          {/* Proportional speed ticks along each cardinal rail */}
          <Line x1={94} y1={42} x2={106} y2={42} stroke="#293243" strokeWidth={1.5} strokeLinecap="round" />
          <Line x1={96} y1={60} x2={104} y2={60} stroke="#232B3A" strokeWidth={1.2} strokeLinecap="round" />
          <Line x1={94} y1={158} x2={106} y2={158} stroke="#293243" strokeWidth={1.5} strokeLinecap="round" />
          <Line x1={96} y1={140} x2={104} y2={140} stroke="#232B3A" strokeWidth={1.2} strokeLinecap="round" />
          <Line x1={42} y1={94} x2={42} y2={106} stroke="#293243" strokeWidth={1.5} strokeLinecap="round" />
          <Line x1={60} y1={96} x2={60} y2={104} stroke="#232B3A" strokeWidth={1.2} strokeLinecap="round" />
          <Line x1={158} y1={94} x2={158} y2={106} stroke="#293243" strokeWidth={1.5} strokeLinecap="round" />
          <Line x1={140} y1={96} x2={140} y2={104} stroke="#232B3A" strokeWidth={1.2} strokeLinecap="round" />

          {/* Illuminated rail fill on active axis */}
          <AnimatedRect x={85} y={16} width={30} height={72} rx={8} fill="#16A34A" animatedProps={beamUpProps} />
          <AnimatedRect x={85} y={112} width={30} height={72} rx={8} fill="#F97316" animatedProps={beamDownProps} />
          <AnimatedRect x={16} y={85} width={72} height={30} rx={8} fill="#38BDF8" animatedProps={beamLeftProps} />
          <AnimatedRect x={112} y={85} width={72} height={30} rx={8} fill="#38BDF8" animatedProps={beamRightProps} />

          {/* Recessed cardinal chevron indicators */}
          <AnimatedPolyline points="94,28 100,21 106,28" fill="none" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" animatedProps={chevUpProps} />
          <AnimatedPolyline points="94,172 100,179 106,172" fill="none" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" animatedProps={chevDownProps} />
          <AnimatedPolyline points="28,94 21,100 28,106" fill="none" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" animatedProps={chevLeftProps} />
          <AnimatedPolyline points="172,94 179,100 172,106" fill="none" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" animatedProps={chevRightProps} />

          {/* Active cardinal bezel arc indicator */}
          <AnimatedCircle
            cx={100}
            cy={100}
            r={RING_R}
            fill="none"
            strokeWidth={5.5}
            strokeLinecap="round"
            animatedProps={arcCwProps}
          />
          <AnimatedCircle
            cx={100}
            cy={100}
            r={RING_R}
            fill="none"
            strokeWidth={5.5}
            strokeLinecap="round"
            animatedProps={arcCcwProps}
          />

          <AnimatedPolygon fill="#4B5262" animatedProps={shaftBodyProps} />
          <AnimatedLine
            x1={100}
            y1={100}
            stroke="#94A3B8"
            strokeWidth={2}
            strokeLinecap="round"
            animatedProps={shaftSpineProps}
          />
        </Svg>

        <View style={styles.pivotSocket} pointerEvents="none" />

        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumbCap,
            {
              width: capSize,
              height: capSize,
              borderRadius: capSize / 2,
            },
            capAnimStyle,
          ]}
        >
          <View
            style={[
              styles.capRidge,
              {
                width: Math.round(capSize * 0.74),
                height: Math.round(capSize * 0.74),
                borderRadius: Math.round(capSize * 0.37),
              },
            ]}
          >
            <View
              style={[
                styles.capDish,
                {
                  width: Math.round(capSize * 0.48),
                  height: Math.round(capSize * 0.48),
                  borderRadius: Math.round(capSize * 0.24),
                },
              ]}
            >
              <Animated.View style={[styles.capPip, pipAnimStyle]} />
            </View>
          </View>
        </Animated.View>
      </View>
    </GestureDetector>
  );
};

const styles = StyleSheet.create({
  well: {
    backgroundColor: "#0D0F13",
    borderWidth: 2.5,
    borderColor: "#343944",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  wellDisabled: {
    opacity: 0.55,
  },
  pivotSocket: {
    position: "absolute",
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#171A21",
    borderWidth: 2,
    borderColor: "#353B48",
  },
  thumbCap: {
    backgroundColor: "#363C47",
    borderWidth: 2.5,
    borderColor: "#64748B",
    alignItems: "center",
    justifyContent: "center",
    elevation: 8,
  },
  capRidge: {
    backgroundColor: "#1B1E25",
    borderWidth: 2,
    borderColor: "#4A5160",
    alignItems: "center",
    justifyContent: "center",
  },
  capDish: {
    backgroundColor: "#1D2028",
    borderWidth: 1.5,
    borderColor: "#3C424F",
    alignItems: "center",
    justifyContent: "center",
  },
  capPip: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
    borderWidth: 2,
  },
});
