import { resolutionHeights, resolutions, type Region, type ToolSetting, type VideoQuote, type VideoToolInput, type VideoToolOperation } from "@/services/api/video-tools";

export type VideoGuideStep = {
    title: string;
    description: string;
    icon: "film" | "crop" | "move" | "eyeOff" | "sparkles" | "monitor";
};

export type VideoToolMeta = {
    panelTitle: string;
    shortTitle: string;
    ctaVerb: string;
    emptyPreviewText: string;
    uploadHint: (maxSeconds: number) => string;
    guides: (maxSeconds: number) => VideoGuideStep[];
};

function formatMaxDurationLabel(maxSeconds: number) {
    if (maxSeconds >= 60 && maxSeconds % 60 === 0) return `${maxSeconds / 60} 分钟`;
    return `${maxSeconds} 秒`;
}

export const VIDEO_TOOL_META: Record<VideoToolOperation, VideoToolMeta> = {
    subtitle_erase: {
        panelTitle: "视频字幕擦除",
        shortTitle: "去字幕",
        ctaVerb: "开始擦除",
        emptyPreviewText: "处理完成后会在这里预览擦除后的视频。",
        uploadHint: (maxSeconds) => `支持 ${maxSeconds} 秒以内的 mp4 / mov / avi 等格式`,
        guides: (maxSeconds) => [
            { title: "上传视频", description: `点击画面中央上传，支持 ${maxSeconds} 秒以内的 mp4 / mov 等格式。`, icon: "film" },
            { title: "框选字幕", description: "在视频预览上拖拽描框，覆盖字幕所在区域。", icon: "crop" },
            { title: "微调区域", description: "拖动框体可平移，拖动四角手柄可调整大小。", icon: "move" },
            { title: "开始擦除", description: "确认积分消耗后提交，系统将自动去除框内字幕。", icon: "eyeOff" },
        ],
    },
    watermark_remove: {
        panelTitle: "视频去水印",
        shortTitle: "去水印",
        ctaVerb: "开始去水印",
        emptyPreviewText: "处理完成后会在这里预览去水印后的视频。",
        uploadHint: (maxSeconds) => `支持 ${maxSeconds} 秒以内的 mp4 / mov / avi 等格式；超过 2K（长边 2048）将自动压缩至 2K 后处理`,
        guides: (maxSeconds) => [
            { title: "上传视频", description: `点击画面中央上传，支持 ${maxSeconds} 秒以内的 mp4 / mov 等格式。`, icon: "film" },
            { title: "框选水印", description: "在视频预览上拖拽描框，可连续标定多个水印或 logo。", icon: "crop" },
            { title: "微调区域", description: "点击区域后可平移，拖动四角手柄可调整大小。", icon: "move" },
            { title: "开始去水印", description: "确认积分消耗后提交，系统将修复框内画面。", icon: "sparkles" },
        ],
    },
    enhance: {
        panelTitle: "画质增强",
        shortTitle: "画质增强",
        ctaVerb: "开始增强",
        emptyPreviewText: "处理完成后会在这里预览增强后的视频。",
        uploadHint: (maxSeconds) => `支持 ${formatMaxDurationLabel(maxSeconds)}以内的 mp4 / mov / avi 等格式`,
        guides: (maxSeconds) => [
            { title: "上传视频", description: `点击画面中央上传，支持 ${formatMaxDurationLabel(maxSeconds)}以内的 mp4 / mov 等格式。`, icon: "film" },
            { title: "选择目标画质", description: "根据原视频分辨率选择更高一档的输出规格。", icon: "monitor" },
            { title: "开始增强", description: "确认积分消耗后提交，系统将智能提升视频清晰度。", icon: "sparkles" },
        ],
    },
};

export const ENHANCE_SCENES = [
    { value: "aigc", label: "AIGC" },
    { value: "short_series", label: "短剧" },
    { value: "ugc", label: "UGC" },
    { value: "old_film", label: "老电影" },
] as const;

export function sceneLabel(scene?: string) {
    return ENHANCE_SCENES.find((item) => item.value === scene)?.label || scene || "AIGC";
}

export function formatCredits(microcredits: number, maximumFractionDigits = 6) {
    if (!Number.isFinite(microcredits) || microcredits <= 0) return "0.00";
    return (microcredits / 1e6).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits });
}

export function formatFileSize(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    return bytes > 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function gcd(a: number, b: number): number {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
        const t = x % y;
        x = y;
        y = t;
    }
    return x || 1;
}

export function videoFrameStyle(ratio?: number) {
    if (!ratio) return { width: "100%", height: "100%" };
    // 100cqh 是预览区的可用高度，选框和播放器共用等比缩放后的画面边界。
    return { aspectRatio: ratio, width: `min(100%, ${100 * ratio}cqh)` };
}

export function formatAspectRatio(width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return "";
    const ratio = width / height;
    const known: Array<[string, number]> = [
        ["9:16", 9 / 16],
        ["16:9", 16 / 9],
        ["1:1", 1],
        ["4:3", 4 / 3],
        ["3:4", 3 / 4],
    ];
    for (const [label, target] of known) {
        if (Math.abs(ratio - target) < 0.025) return label;
    }
    const divisor = gcd(width, height);
    return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
}

export function formatDurationShort(seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    const rounded = Math.round(seconds);
    if (rounded < 60) return `${rounded}s`;
    const mins = Math.floor(rounded / 60);
    const secs = rounded % 60;
    return secs > 0 ? `${mins}m${secs}s` : `${mins}m`;
}

export function formatTimecode(seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0) return "00:00";
    const total = Math.floor(seconds);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatRegionCoords(region: Region) {
    const x1 = Math.round(region.top_left_x * 100);
    const y1 = Math.round(region.top_left_y * 100);
    const x2 = Math.round(region.bottom_right_x * 100);
    const y2 = Math.round(region.bottom_right_y * 100);
    return `${x1},${y1} / ${x2},${y2}`;
}

export function makeBox(x: number, y: number, w: number, h: number): Region {
    return {
        top_left_x: Math.max(0, Math.min(1, x)),
        top_left_y: Math.max(0, Math.min(1, y)),
        bottom_right_x: Math.max(0, Math.min(1, x + w)),
        bottom_right_y: Math.max(0, Math.min(1, y + h)),
    };
}

export function initialBoxes(operation: VideoToolOperation): Region[] {
    if (operation === "subtitle_erase") return [makeBox(0.08, 0.74, 0.84, 0.19)];
    if (operation === "watermark_remove") return [makeBox(0.76, 0.04, 0.2, 0.1)];
    return [];
}

export function nextWatermarkBox(existingCount: number): Region {
    const step = existingCount % 5;
    return makeBox(Math.max(0.08, 0.74 - step * 0.05), 0.06 + step * 0.05, 0.2, 0.1);
}

export function defaultResolution(tool: ToolSetting, shortEdge: number, restored = "") {
    const available = resolutions.filter((_, index) => !isResolutionDisabled(index, shortEdge, true));
    if (available.includes(restored)) return restored;
    if (tool.defaultResolution && available.includes(tool.defaultResolution)) return tool.defaultResolution;
    return available[0] || "";
}

export function isResolutionDisabled(resIndex: number, shortEdge: number, hasSource: boolean) {
    if (!hasSource || shortEdge <= 0) return true;
    const height = resolutionHeights[resIndex];
    return typeof height !== "number" || height <= shortEdge;
}

export function isFpsDisabled(targetFps: number, sourceFps?: number) {
    if (targetFps <= 0) return false;
    return typeof sourceFps === "number" && sourceFps > 0 && targetFps < sourceFps;
}

export function videoToolInputKey(input: VideoToolInput) {
    return JSON.stringify({
        operation: input.operation,
        resourceId: input.resourceId,
        regions: input.regions || [],
        version: input.version || "",
        scene: input.scene || "",
        resolution: input.resolution || "",
        fps: input.fps || 0,
    });
}

/**
 * 报价防抖键：字幕/水印选区坐标变动不影响单价，避免拖拽框选时高频请求 /quote 触发限流。
 * 真正提交时仍会校验 videoToolInputKey 并在需要时静默重签。
 */
export function videoToolPricingKey(input: VideoToolInput) {
    return JSON.stringify({
        operation: input.operation,
        resourceId: input.resourceId,
        hasRegions: input.operation === "enhance" ? true : Boolean(input.regions?.length),
        version: input.version || "",
        scene: input.scene || "",
        resolution: input.resolution || "",
        fps: input.fps || 0,
    });
}

export function shouldConfirmBeforeSubmit(quote: VideoQuote, displayedCharge: number | null, resizeAcknowledged: boolean) {
    if (quote.billingMode && quote.balanceMicrocredits < quote.maxChargeMicrocredits) return true;
    if (displayedCharge !== null && quote.maxChargeMicrocredits > displayedCharge) return true;
    if (quote.resize && !resizeAcknowledged) return true;
    return false;
}
