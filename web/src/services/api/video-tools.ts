import { http } from "@/services/api/request";
import type { GenerationTask } from "@/services/api/task-center";
import { observeGenerationTaskStatus } from "@/services/generation-completion-tracker";

export const videoTools = [
    { operation: "subtitle_erase", title: "去字幕", description: "去除字幕与画面文字", path: "/toolbox/video-subtitle-erase" },
    { operation: "watermark_remove", title: "去水印", description: "清除视频水印", path: "/toolbox/video-watermark-remove" },
    { operation: "enhance", title: "画质增强", description: "提升清晰度与画面质感", path: "/toolbox/video-quality-enhance" },
] as const;
export const resolutions = ["720p", "1080p", "2k", "4k"];
export const resolutionHeights = [720, 1080, 1440, 2160];
export type VideoToolOperation = (typeof videoTools)[number]["operation"];
export type ToolBinding = { channelId?: string; modelId?: string; enabled: boolean };
export type ToolSetting = { home: boolean; maxSeconds: number; maxRegions?: number; standard: ToolBinding; pro: ToolBinding; defaultVersion?: "standard" | "pro"; defaultResolution?: string; fps?: number[] };
export type VideoToolSettings = Record<VideoToolOperation, ToolSetting>;
export type AdminVideoTools = {
    settings: VideoToolSettings;
    channels: { id: string; name: string; enabled: boolean }[];
    models: { id: string; channelId: string; name: string; modelKey: string; enabled: boolean; operation: VideoToolOperation; pro: boolean }[];
};
export type Region = { top_left_x: number; top_left_y: number; bottom_right_x: number; bottom_right_y: number };
export type VideoToolInput = { operation: VideoToolOperation; resourceId: string; regions?: Region[]; version?: "standard" | "pro"; scene?: string; resolution?: string; fps?: number };
export type VideoQuote = {
    quoteId: string;
    signature: string;
    expires: number;
    maxChargeMicrocredits: number;
    balanceMicrocredits: number;
    durationMs: number;
    width: number;
    height: number;
    fps: number;
    fpsBand?: string;
    resize: boolean;
    billingMode: "per_minute" | "fixed_request" | "";
};
const adminPath = "/admin/workbench/video-tools";
const path = "/workbench/video-tools";
export const loadVideoTools = (signal?: AbortSignal) => http.get<Partial<VideoToolSettings>>(path, { signal });
export const loadGuestVideoToolShortcuts = (signal?: AbortSignal) => http.get<VideoToolOperation[]>("/public/video-tool-shortcuts", { session: "public", signal });
export const loadVideoAdmin = () => http.get<AdminVideoTools>(adminPath);
export const saveVideoAdmin = (settings: VideoToolSettings) => http.put<VideoToolSettings>(adminPath, settings);
export const importVideoModels = (channelId: string) => http.post<{ added: number }>(adminPath + "/import", { channelId });
export const videoToolHistory = (operation: VideoToolOperation, signal?: AbortSignal) => http.get<GenerationTask[]>("/workbench/tasks", { params: { kind: "video", operation, pageSize: 50 }, signal });
export const quoteVideo = (input: VideoToolInput) => http.post<VideoQuote>(path + "/quote", { input });
export async function submitVideo(input: VideoToolInput, { quoteId, signature, expires, maxChargeMicrocredits }: VideoQuote) {
    const task = await http.post<GenerationTask>(path + "/tasks", { input, quoteId, signature, expires, maxChargeMicrocredits });
    observeGenerationTaskStatus(task);
    return task;
}
