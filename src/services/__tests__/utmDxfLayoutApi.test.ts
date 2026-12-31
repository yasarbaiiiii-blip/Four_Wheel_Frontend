import { PX4_LAYOUT, PX4_MISSION, PX4_TTS } from "../../config/px4Endpoints";
import * as apiClient from "../apiClient";
import { uploadMissionCsv } from "../missionApi";
import {
  clearSiteLayout,
  getSiteLayout,
  loadLayoutMission,
  markLayoutPilesDone,
  updateLayoutBlocks,
} from "../layoutApi";

describe("Voice, DXF/UTM upload, and Site Layout endpoints", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("exposes TTS device and Site Layout endpoints", () => {
    expect(PX4_TTS.DEVICE).toBe("/api/tts/device");
    expect(PX4_LAYOUT).toEqual({
      BASE: "/api/layout",
      MISSION: "/api/layout/mission",
      BLOCKS: "/api/layout/blocks",
      DONE: "/api/layout/done",
    });
  });

  test("uploadMissionCsv accepts .txt with zone and returns utm metadata", async () => {
    const spy = jest
      .spyOn(apiClient, "apiPostMultipart")
      .mockResolvedValue({
        success: true,
        message: "Mission ready",
        upload: { active_filename: "piles.csv" },
        utm: { zone: "44N", zone_source: "selected", points: 10, columns: "header" },
        mission: { state: "READY" },
      } as any);

    const res = await uploadMissionCsv({
      file: { uri: "file:///tmp/piles.txt", name: "piles.txt", size: 1024 } as any,
      zone: "44n",
      extensionMode: "DISABLE",
    });

    expect(res.utm?.zone).toBe("44N");
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, formData, opts] = spy.mock.calls[0];
    expect(url).toBe(PX4_MISSION.UPLOAD);
    expect(opts).toEqual({ timeoutMs: 60_000 });
    const zoneVal =
      typeof (formData as FormData).get === "function"
        ? (formData as FormData).get("zone")
        : (formData as any)._parts?.find((p: any) => p[0] === "zone")?.[1];
    expect(zoneVal).toBe("44N");
  });

  test("uploadMissionCsv accepts .dxf with 90s drawing timeout", async () => {
    const spy = jest
      .spyOn(apiClient, "apiPostMultipart")
      .mockResolvedValue({
        success: true,
        message: "Mission ready",
        upload: { active_filename: "site.csv" },
        dwg: { zone: "44N", zone_source: "rover position", seconds: 4.2, summary: "ok" },
        mission: { state: "READY" },
      } as any);

    await uploadMissionCsv({
      file: { uri: "file:///tmp/site.dxf", name: "site.dxf", size: 2048 } as any,
      extensionMode: "DISABLE",
    });

    expect(spy).toHaveBeenCalledWith(PX4_MISSION.UPLOAD, expect.anything(), {
      timeoutMs: 90_000,
    });
  });

  test("layoutApi calls GET/DELETE /api/layout and POST /api/layout/*", async () => {
    const getSpy = jest.spyOn(apiClient, "apiGet").mockResolvedValue({ success: true, layout: {} } as any);
    const delSpy = jest.spyOn(apiClient, "apiDelete").mockResolvedValue({ success: true } as any);
    const postSpy = jest.spyOn(apiClient, "apiPost").mockResolvedValue({ success: true } as any);

    await getSiteLayout();
    expect(getSpy).toHaveBeenCalledWith(PX4_LAYOUT.BASE);

    await clearSiteLayout();
    expect(delSpy).toHaveBeenCalledWith(PX4_LAYOUT.BASE);

    await loadLayoutMission({ block: 3, start: "R040-001" });
    expect(postSpy).toHaveBeenCalledWith(
      PX4_LAYOUT.MISSION,
      { block: 3, start: "R040-001" },
      { timeoutMs: 60_000 },
    );

    await updateLayoutBlocks({ auto: true, block_piles: 250 });
    expect(postSpy).toHaveBeenCalledWith(PX4_LAYOUT.BLOCKS, {
      auto: true,
      block_piles: 250,
    });

    await markLayoutPilesDone(["R001-001"], true);
    expect(postSpy).toHaveBeenCalledWith(PX4_LAYOUT.DONE, {
      piles: ["R001-001"],
      done: true,
    });
  });
});
