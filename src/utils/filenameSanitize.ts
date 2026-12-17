/**
 * Sanitize an operator-supplied export filename and ensure the expected extension.
 */
export function normalizeExportFilename(
  rawName: string,
  extension: string,
  fallbackBase = "export",
): string {
  const cleanExt = extension.replace(/^\.+/, "").trim().toLowerCase();
  const stripped = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, "_");
  const extRegex = cleanExt
    ? new RegExp(`\\.${cleanExt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")
    : null;
  const withoutExt = extRegex ? stripped.replace(extRegex, "") : stripped;
  const safeBase = withoutExt.replace(/^\.+|\.+$/g, "") || fallbackBase;
  return cleanExt ? `${safeBase}.${cleanExt}` : safeBase;
}
