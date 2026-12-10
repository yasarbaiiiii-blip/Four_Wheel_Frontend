import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import {
  FailedPointDialog,
  formatFailDecisionError,
  formatFailDecisionReason,
} from "../FailedPointDialog";

jest.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  TouchableOpacity: "TouchableOpacity",
  ActivityIndicator: "ActivityIndicator",
  StyleSheet: { create: (styles: unknown) => styles },
}));

jest.mock("@expo/vector-icons", () => {
  const { Text } = require("react-native");
  return {
    MaterialCommunityIcons: ({ name }: { name: string }) => (
      <Text>{`[icon:${name}]`}</Text>
    ),
  };
});

const environment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
};

beforeAll(() => {
  environment.IS_REACT_ACT_ENVIRONMENT = true;
});

function renderDialog(
  props: React.ComponentProps<typeof FailedPointDialog>,
) {
  let renderer: any;
  act(() => {
    renderer = TestRenderer.create(<FailedPointDialog {...props} />);
  });
  const text = () =>
    renderer.root
      .findAllByType("Text")
      .map((n: any) => [n.props.children].flat(Infinity).join(""))
      .join(" ");
  const button = (label: string) =>
    renderer.root.find(
      (n: any) =>
        n.type === "TouchableOpacity" && n.props.accessibilityLabel === label,
    );
  return { renderer, text, button };
}

describe("FailedPointDialog helpers", () => {
  it("maps backend fail reason codes to operator text", () => {
    expect(formatFailDecisionReason("GNSS_FAIL")).toBe("Point is outside tolerance");
    expect(formatFailDecisionReason("ARRIVAL_FAILED")).toBe("Rover could not reach the point");
    expect(formatFailDecisionReason("TILT_FAILED")).toBe("Pole tilt failed");
  });

  it("formats radial error or shows not measured", () => {
    expect(formatFailDecisionError(true, 46.84)).toBe("46.8 mm");
    expect(formatFailDecisionError(false, null)).toBe("not measured");
    expect(formatFailDecisionError(true, null)).toBe("not measured");
  });
});

describe("FailedPointDialog", () => {
  it("renders nothing when hidden or missing failDecision", () => {
    const { renderer } = renderDialog({
      visible: false,
      failDecision: { point_id: "P0002", reason: "GNSS_FAIL" },
      onDecide: jest.fn(),
    });
    expect(renderer.toJSON()).toBeNull();
  });

  it("shows point info and invokes RETRY, PAUSE RC, and SKIP handlers", async () => {
    const onDecide = jest.fn().mockResolvedValue({ success: true });
    const { text, button } = renderDialog({
      visible: true,
      failDecision: {
        point_id: "P0002",
        reason: "GNSS_FAIL",
        measured: true,
        radial_error_mm: 46.8,
        actions: ["retry", "pause_rc", "skip"],
      },
      onDecide,
    });

    const content = text();
    expect(content).toContain("P0002");
    expect(content).toContain("Point is outside tolerance");
    expect(content).toContain("46.8 mm");

    await act(async () => {
      button("Retry failed point").props.onPress();
    });
    expect(onDecide).toHaveBeenCalledWith("retry");

    await act(async () => {
      button("Pause for remote control").props.onPress();
    });
    expect(onDecide).toHaveBeenCalledWith("pause_rc");

    await act(async () => {
      button("Skip failed point").props.onPress();
    });
    expect(onDecide).toHaveBeenCalledWith("skip");
  });
});
