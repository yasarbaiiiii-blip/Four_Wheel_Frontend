/**
 * Site layout & block planning API (TABLET_BLOCK_PLANNING.md).
 *
 * The rover keeps every pile from an uploaded .dwg / .dxf / UTM list as
 * the active site layout so large sites can be driven one block at a time.
 */

import { PX4_LAYOUT } from "../config/px4Endpoints";
import { apiDelete, apiGet, apiPost } from "./apiClient";
import type {
  MissionUploadResponse,
  SurveyPointInfo,
} from "./missionApi";

export interface LayoutCorner {
  corner: "SW" | "SE" | "NW" | "NE" | string;
  pile: string;
  lat: number;
  lon: number;
  suggested?: boolean;
}

export interface LayoutBlock {
  block: number;
  area: number;
  piles: number;
  done: number;
  remaining: number;
  first_row: number;
  last_row: number;
  corners: LayoutCorner[];
}

export interface LayoutPile {
  pile: string;
  area: number;
  row: number;
  block: number;
  lat: number;
  lon: number;
  done: boolean;
}

export interface SiteLayoutData {
  source: string;
  zone: string;
  created_utc?: string;
  piles: number;
  done: number;
  areas: number;
  rows: number;
  block_count: number;
  blocks: LayoutBlock[];
  pile_list: LayoutPile[];
  survey_points?: SurveyPointInfo[];
}

export interface SiteLayoutResponse {
  success: boolean;
  layout: SiteLayoutData;
}

export interface LayoutExtensionOption {
  enabled: boolean;
  distance_m?: number;
  trigger_m?: number;
}

export type LoadLayoutMissionRequest =
  | {
      block: number;
      start?: string;
      include_done?: boolean;
      extension?: LayoutExtensionOption;
    }
  | {
      piles: string[];
      start?: string;
      include_done?: boolean;
      extension?: LayoutExtensionOption;
    };

export interface LayoutMissionInfo {
  block?: number;
  start: string;
  piles: number;
  route_m?: number;
  order: string[];
}

export interface LoadLayoutMissionResponse extends MissionUploadResponse {
  layout_mission?: LayoutMissionInfo;
}

export type UpdateLayoutBlocksRequest =
  | { blocks: string[][] }
  | { auto: true; block_piles?: number };

export async function getSiteLayout(): Promise<SiteLayoutResponse> {
  return apiGet<SiteLayoutResponse>(PX4_LAYOUT.BASE);
}

export async function clearSiteLayout(): Promise<{ success: boolean; message?: string }> {
  return apiDelete<{ success: boolean; message?: string }>(PX4_LAYOUT.BASE);
}

export async function loadLayoutMission(
  request: LoadLayoutMissionRequest,
): Promise<LoadLayoutMissionResponse> {
  return apiPost<LoadLayoutMissionResponse>(PX4_LAYOUT.MISSION, request, {
    timeoutMs: 60_000,
  });
}

export async function updateLayoutBlocks(
  request: UpdateLayoutBlocksRequest,
): Promise<SiteLayoutResponse> {
  return apiPost<SiteLayoutResponse>(PX4_LAYOUT.BLOCKS, request);
}

export async function markLayoutPilesDone(
  piles: string[],
  done: boolean,
): Promise<SiteLayoutResponse> {
  return apiPost<SiteLayoutResponse>(PX4_LAYOUT.DONE, { piles, done });
}
