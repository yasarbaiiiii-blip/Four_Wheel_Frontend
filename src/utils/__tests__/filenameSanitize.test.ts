import { normalizeExportFilename } from "../filenameSanitize";

describe("normalizeExportFilename", () => {
  it("appends the expected extension and avoids duplicate extensions", () => {
    expect(normalizeExportFilename("solar_block_A", "csv")).toBe("solar_block_A.csv");
    expect(normalizeExportFilename("solar_block_A.csv", "csv")).toBe("solar_block_A.csv");
    expect(normalizeExportFilename("Run Report.PDF", "pdf")).toBe("Run_Report.pdf");
    expect(normalizeExportFilename("my_params.param", "param")).toBe("my_params.param");
  });

  it("sanitizes path separators and falls back when empty", () => {
    expect(normalizeExportFilename("a/b:c*?", "xlsx")).toBe("a_b_c__.xlsx");
    expect(normalizeExportFilename("   ...  ", "csv", "mission")).toBe("mission.csv");
  });
});
