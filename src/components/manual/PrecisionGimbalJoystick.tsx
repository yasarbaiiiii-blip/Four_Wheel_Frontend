/**
 * Precision Gimbal Joystick (Solid Machined Hardware UI)
 *
 * - Anodized circular well (#0D0F13) with 36 etched radial degree ticks
 * - Two-tone steel gimbal shaft + knurled thumb cap (#363C47 / #1B1E25)
 * - Signal Orange (#F97316) -> Green (#16A34A) center pip at full throw
 * - Two-way split perimeter loading ring starting at exact stick angle dot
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
import Svg, { Circle, G, Line, Polygon } from "react-native-svg";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedPolygon = Animated.createAnimatedComponent(Polygon);

const RING_R = 93;
const CIRC = 2 * Math.PI * RING_R;
const DEADZONE = 0.08;

const SPRING_CONFIG = {
  damping: 18,
  stiffness: 230,
  mass: 0.7,
};

export interface JoystickVector {
  /** Normalized lateral axis (-1 left .. +1 right), deadzone applied */
  x: number;
  /** Normalized longitudinal axis (-1 reverse .. +1 forward), deadzone applied */
  y: number;
  /** Scaled throw magnitude (0 .. 1) after deadzone */
  throwRatio: number;
  /** Compass-style direction in degrees (0 = forward, 90 = right), or null at idle */
  angleDeg: number | null;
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

export function computeJoystickVector(nx: number, ny: number): JoystickVector {
  const mag = Math.min(1, Math.hypot(nx, ny));
  if (mag < DEADZONE) {
    return { x: 0, y: 0, throwRatio: 0, angleDeg: null };
  }
  const throwRatio = (mag - DEADZONE) / (1 - DEADZONE);
  const scale = throwRatio / mag;
  const angleDeg = (((Math.atan2(nx, ny) * (180 / Math.PI)) % 360) + 360) % 360;
  return {
    x: Number((nx * scale).toFixed(3)),
    y: Number((ny * scale).toFixed(3)),
    throwRatio: Number(throwRatio.toFixed(3)),
    angleDeg: Math.round(angleDeg),
  };
}

export const PrecisionGimbalJoystick: React.FC<PrecisionGimbalJoystickProps> = ({
  size = 200,
  enabled = true,
  onChange,
  onRelease,
}) => {
  const capSize = Math.round(size * 0.335);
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
      onChangeRef.current({ x: 0, y: 0, throwRatio: 0, angleDeg: null });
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
          curX.value = nx;
          curY.value = ny;

          const mag = Math.min(1, Math.hypot(nx, ny));
          const activeMag = mag < DEADZONE ? 0 : (mag - DEADZONE) / (1 - DEADZONE);
          isFullShared.value = activeMag >= 0.98 ? 1 : 0;

          runOnJS(emitVector)(nx, ny, false);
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

  // 36 static radial ticks matching the 200x200 viewBox
  const radialTicks = useMemo(() => {
    return Array.from({ length: 36 }, (_, i) => {
      const deg = i * 10;
      const rad = (deg * Math.PI) / 180;
      const major = i % 9 === 0;
      const mid = i % 3 === 0 && !major;
      const r1 = major ? 78 : mid ? 81 : 83.5;
      const r2 = 87;
      return {
        key: i,
        x1: 100 + r1 * Math.cos(rad),
        y1: 100 + r1 * Math.sin(rad),
        x2: 100 + r2 * Math.cos(rad),
        y2: 100 + r2 * Math.sin(rad),
        stroke: major ? "#646C7E" : mid ? "#424856" : "#2C313C",
        strokeWidth: major ? 2.2 : 1.3,
      };
    });
  }, []);

  const capAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: curX.value * maxTravelPx },
      { translateY: -curY.value * maxTravelPx },
      { scale: capScale.value },
    ],
  }));

  const pipAnimStyle = useAnimatedStyle(() => ({
    backgroundColor: isFullShared.value === 1 ? "#16A34A" : "#F97316",
    borderColor: isFullShared.value === 1 ? "#BBF7D0" : "#FED7AA",
  }));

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
    const svgDeg = Math.atan2(-curY.value, curX.value) * (180 / Math.PI);
    const halfLen = (CIRC / 2) * activeMag;
    return {
      opacity: 1,
      stroke: activeMag >= 0.98 ? "#16A34A" : "#F97316",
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
    const svgDeg = Math.atan2(-curY.value, curX.value) * (180 / Math.PI);
    const sweepHalf = activeMag * 180;
    const halfLen = (CIRC / 2) * activeMag;
    return {
      opacity: 1,
      stroke: activeMag >= 0.98 ? "#16A34A" : "#F97316",
      strokeDasharray: [halfLen, CIRC],
      rotation: svgDeg - sweepHalf,
      originX: 100,
      originY: 100,
    };
  });

  const originDotProps = useAnimatedProps(() => {
    const mag = Math.min(1, Math.hypot(curX.value, curY.value));
    const activeMag = mag < DEADZONE ? 0 : (mag - DEADZONE) / (1 - DEADZONE);
    if (activeMag <= 0.005) {
      return { opacity: 0, cx: 100, cy: 100 };
    }
    const svgRad = Math.atan2(-curY.value, curX.value);
    return {
      opacity: 1,
      cx: 100 + RING_R * Math.cos(svgRad),
      cy: 100 + RING_R * Math.sin(svgRad),
    };
  });

  const shaftBodyProps = useAnimatedProps(() => {
    const mag = Math.min(1, Math.hypot(curX.value, curY.value));
    if (mag <= 0.04) {
      return { opacity: 0, points: "100,100 100,100 100,100 100,100" };
    }
    const sx = 100 + curX.value * 66;
    const sy = 100 - curY.value * 66;
    const nxp = -curY.value / mag;
    const nyp = -curX.value / mag;
    const baseHalf = 7;
    const tipHalf = 11.5;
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
        accessibilityLabel="Rover remote drive joystick"
        style={[
          styles.well,
          { width: size, height: size, borderRadius: size / 2 },
          !enabled && styles.wellDisabled,
        ]}
      >
        <Svg style={StyleSheet.absoluteFill} viewBox="0 0 200 200">
          <Circle
            cx={100}
            cy={100}
            r={RING_R}
            fill="none"
            stroke="#1E222A"
            strokeWidth={6.5}
          />
          <G>
            {radialTicks.map((t) => (
              <Line
                key={t.key}
                x1={t.x1}
                y1={t.y1}
                x2={t.x2}
                y2={t.y2}
                stroke={t.stroke}
                strokeWidth={t.strokeWidth}
              />
            ))}
          </G>
          <Circle cx={100} cy={100} r={54} fill="none" stroke="#232730" strokeWidth={1.5} />
          <Circle cx={100} cy={100} r={14} fill="none" stroke="#323744" strokeWidth={1.5} />
          <Line x1={100} y1={18} x2={100} y2={182} stroke="#222630" strokeWidth={1.5} />
          <Line x1={18} y1={100} x2={182} y2={100} stroke="#222630" strokeWidth={1.5} />

          <AnimatedCircle
            cx={100}
            cy={100}
            r={RING_R}
            fill="none"
            strokeWidth={6.5}
            strokeLinecap="butt"
            animatedProps={arcCwProps}
          />
          <AnimatedCircle
            cx={100}
            cy={100}
            r={RING_R}
            fill="none"
            strokeWidth={6.5}
            strokeLinecap="butt"
            animatedProps={arcCcwProps}
          />
          <AnimatedCircle r={4} fill="#FFFFFF" animatedProps={originDotProps} />

          <AnimatedPolygon fill="#4B5262" animatedProps={shaftBodyProps} />
          <AnimatedLine
            x1={100}
            y1={100}
            stroke="#94A3B8"
            strokeWidth={2.2}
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
    borderColor: "#788194",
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
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
});
