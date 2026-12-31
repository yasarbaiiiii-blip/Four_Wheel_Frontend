/**
 * Helper for ARM retry telemetry phases (`rpp_control_mode`).
 * Any `ARM_*` phase should be presented to the operator simply as "Retrying".
 */

export const ARM_PHASE_LABELS = {
  ARM_RETREAT_REVERSE: "Retrying",
  ARM_RETURN_FORWARD: "Retrying",
  ARM_FORWARD_ALIGN: "Retrying",
  ARM_FORWARD: "Retrying",
  ARM_PIVOT: "Retrying",
  ARM_REVERSE: "Retrying",
  ARM_DONE: "Retrying",
} as const;

export type ArmPhase = keyof typeof ARM_PHASE_LABELS;

export function isArmPhase(controlMode: string | null | undefined): boolean {
  if (!controlMode) return false;
  return controlMode.trim().toUpperCase().startsWith("ARM_");
}

export function formatControlModeLabel(
  controlMode: string | null | undefined,
): string | null {
  if (!controlMode) return null;
  const trimmed = controlMode.trim();
  if (!trimmed) return null;
  if (isArmPhase(trimmed)) return "Retrying";
  return trimmed;
}
