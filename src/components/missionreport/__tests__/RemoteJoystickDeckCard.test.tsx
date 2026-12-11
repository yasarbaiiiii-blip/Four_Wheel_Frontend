import React from "react";
import TestRenderer, { act } from "react-test-renderer";

jest.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  StyleSheet: { create: (styles: unknown) => styles },
  Text: "Text",
  TouchableOpacity: "TouchableOpacity",
  View: "View",
}));

jest.mock("../../manual/PrecisionGimbalJoystick", () => ({
  PrecisionGimbalJoystick: ({ onChange }: { onChange: (vec: any) => void }) => {
    const { View } = require("react-native");
    return <View testID="mock-gimbal" onMockChange={onChange} />;
  },
}));

import {
  RemoteJoystickDeckCard,
  deriveActiveAxis,
  formatCardinalAxisLabel,
} from "../RemoteJoystickDeckCard";

const env = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
};

beforeAll(() => {
  env.IS_REACT_ACT_ENVIRONMENT = true;
});

describe("RemoteJoystickDeckCard 4-way presentation", () => {
  it("derives cardinal labels cleanly with no steering mix", () => {
    expect(deriveActiveAxis({ forward: 0.7, turn: 0 })).toBe("FWD");
    expect(deriveActiveAxis({ forward: -0.4, turn: 0 })).toBe("REV");
    expect(deriveActiveAxis({ forward: 0, turn: -0.6 })).toBe("PIVOT_L");
    expect(deriveActiveAxis({ forward: 0, turn: 0.6 })).toBe("PIVOT_R");
    expect(deriveActiveAxis({ forward: 0, turn: 0 })).toBe("IDLE");

    expect(formatCardinalAxisLabel("FWD")).toBe("STRAIGHT ▲");
    expect(formatCardinalAxisLabel("REV")).toBe("REVERSE ▼");
    expect(formatCardinalAxisLabel("PIVOT_L")).toBe("PIVOT ↺");
    expect(formatCardinalAxisLabel("PIVOT_R")).toBe("PIVOT ↻");
    expect(formatCardinalAxisLabel("IDLE")).toBe("IDLE");
  });

  it("renders 4-WAY badge, bezel labels, and updates command cleanly", () => {
    const onStickCommand = jest.fn();
    let renderer: any;
    act(() => {
      renderer = TestRenderer.create(
        <RemoteJoystickDeckCard
          isRemoteOn={true}
          remoteState="ON"
          isDisabling={false}
          stopLatched={false}
          remoteMaxSpeedMps={0.5}
          groundSpeedMps={0.25}
          activeCommand={{ forward: 0.5, turn: 0 }}
          onStickCommand={onStickCommand}
          onStickRelease={jest.fn()}
          onCloseRemote={jest.fn()}
        >
          {null}
        </RemoteJoystickDeckCard>,
      );
    });

    const texts = renderer.root
      .findAllByType("Text")
      .map((n: any) => [n.props.children].flat(Infinity).join(""))
      .join(" ");

    expect(texts).toContain("4-WAY");
    expect(texts).toContain("FWD");
    expect(texts).toContain("REV");
    expect(texts).toContain("STRAIGHT ▲");
    expect(texts).toContain("0.50 / 0.00");

    const gimbal = renderer.root.findByProps({ testID: "mock-gimbal" });
    act(() => {
      gimbal.props.onMockChange({
        x: -0.8,
        y: 0,
        throwRatio: 0.8,
        angleDeg: 270,
        axis: "PIVOT_L",
      });
    });
    expect(onStickCommand).toHaveBeenCalledWith(0, -0.8);
  });
});
