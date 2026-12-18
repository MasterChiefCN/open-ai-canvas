import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { VideoProcessingEditor } from "../src/pages/workbench/video-processing-editor";
import {
    defaultResolution,
    formatAspectRatio,
    formatCredits,
    formatRegionCoords,
    initialBoxes,
    isFpsDisabled,
    isResolutionDisabled,
    shouldConfirmBeforeSubmit,
    videoToolInputKey,
    videoToolPricingKey,
} from "../src/pages/workbench/video-processing-helpers";
import { VideoProcessingQueue } from "../src/pages/workbench/video-processing-queue";
import { VideoProcessingStage } from "../src/pages/workbench/video-processing-stage";
import type { GenerationTask } from "../src/services/api/task-center";
import type { ToolSetting, VideoQuote } from "../src/services/api/video-tools";

const baseTool: ToolSetting = {
    home: true,
    maxSeconds: 300,
    maxRegions: 5,
    standard: { enabled: true },
    pro: { enabled: true },
    defaultVersion: "standard",
    defaultResolution: "1080p",
    fps: [30, 60],
};

const baseQuote: VideoQuote = {
    quoteId: "q-1",
    signature: "sig-1",
    expires: Math.floor(Date.now() / 1000) + 300,
    maxChargeMicrocredits: 500000,
    balanceMicrocredits: 2000000,
    durationMs: 15000,
    width: 1080,
    height: 1920,
    fps: 24,
    resize: false,
    billingMode: "per_minute",
};

describe("video-processing-helpers", () => {
    test("pricing key ignores subtitle/watermark region moves while input key tracks them", () => {
        const inputA = {
            operation: "watermark_remove" as const,
            resourceId: "res-1",
            regions: [{ top_left_x: 0.7, top_left_y: 0.04, bottom_right_x: 0.9, bottom_right_y: 0.14 }],
        };
        const inputB = {
            operation: "watermark_remove" as const,
            resourceId: "res-1",
            regions: [{ top_left_x: 0.1, top_left_y: 0.2, bottom_right_x: 0.4, bottom_right_y: 0.35 }],
        };
        expect(videoToolPricingKey(inputA)).toBe(videoToolPricingKey(inputB));
        expect(videoToolInputKey(inputA)).not.toBe(videoToolInputKey(inputB));
    });

    test("shouldConfirmBeforeSubmit skips modal on valid sufficient quote and opens on exceptions", () => {
        expect(shouldConfirmBeforeSubmit(baseQuote, 500000, false)).toBe(false);
        expect(shouldConfirmBeforeSubmit({ ...baseQuote, balanceMicrocredits: 100000 }, 500000, false)).toBe(true);
        expect(shouldConfirmBeforeSubmit({ ...baseQuote, maxChargeMicrocredits: 600000 }, 500000, false)).toBe(true);
        expect(shouldConfirmBeforeSubmit({ ...baseQuote, resize: true }, 500000, false)).toBe(true);
        expect(shouldConfirmBeforeSubmit({ ...baseQuote, resize: true }, 500000, true)).toBe(false);
    });

    test("resolution and fps gating enforce source short-edge and frame rate limits", () => {
        expect(isResolutionDisabled(0, 720, false)).toBe(true);
        expect(isResolutionDisabled(0, 540, true)).toBe(false);
        expect(isResolutionDisabled(0, 720, true)).toBe(true);
        expect(isResolutionDisabled(1, 720, true)).toBe(false);
        expect(isResolutionDisabled(0, 1080, true)).toBe(true);
        expect(isResolutionDisabled(1, 1080, true)).toBe(true);
        expect(isResolutionDisabled(2, 1440, true)).toBe(true);
        expect(isFpsDisabled(0, 60)).toBe(false);
        expect(isFpsDisabled(30, 60)).toBe(true);
        expect(isFpsDisabled(60, 60)).toBe(false);
    });

    test("增强只选更高的分辨率，复用旧参数时重新校验，最高档没有可选值", () => {
        const auto = { ...baseTool, defaultResolution: "auto" };
        expect(defaultResolution(auto, 540)).toBe("720p");
        expect(defaultResolution({ ...baseTool, defaultResolution: "720p" }, 720)).toBe("1080p");
        expect(defaultResolution(auto, 720, "720p")).toBe("1080p");
        expect(defaultResolution(baseTool, 1080, "720p")).toBe("2k");
        expect(defaultResolution(baseTool, 1440, "2k")).toBe("4k");
        expect(defaultResolution(auto, 720, "4k")).toBe("4k");
        expect(defaultResolution(baseTool, 2160)).toBe("");
    });

    test("formatting helpers produce BoostMax-style readouts", () => {
        expect(formatCredits(500000)).toBe("0.50");
        expect(formatCredits(6250000)).toBe("6.25");
        expect(formatAspectRatio(1080, 1920)).toBe("9:16");
        expect(formatAspectRatio(1920, 1080)).toBe("16:9");
        expect(formatRegionCoords({ top_left_x: 0.78, top_left_y: 0.04, bottom_right_x: 0.96, bottom_right_y: 0.14 })).toBe("78,4 / 96,14");
    });
});

describe("video-processing studio SSR", () => {
    const noop = () => {};

    test("VideoProcessingEditor renders BoostMax-style 3-tool variants cleanly", () => {
        const subtitleEmpty = renderToStaticMarkup(
            createElement(
                MemoryRouter,
                null,
                createElement(VideoProcessingEditor, {
                    operation: "subtitle_erase",
                    tool: { ...baseTool, maxRegions: 1 },
                    spec: { w: 0, h: 0, seconds: 0 },
                    boxes: initialBoxes("subtitle_erase"),
                    activeBox: 0,
                    version: "standard",
                    resolution: "1080p",
                    scene: "aigc",
                    fps: 0,
                    busy: "",
                    submitting: false,
                    blocked: true,
                    overLimit: false,
                    quoting: false,
                    onReset: noop,
                    onPickLocalFile: noop,
                    onOpenPicker: noop,
                    onDropFiles: noop,
                    onBoxesChange: noop,
                    onActiveBoxChange: noop,
                    onAddBox: noop,
                    onRemoveBox: noop,
                    onResetBoxes: noop,
                    onVideoSpec: noop,
                    onVersionChange: noop,
                    onResolutionChange: noop,
                    onSceneChange: noop,
                    onFpsChange: noop,
                    onSubmit: noop,
                }),
            ),
        );
        expect(subtitleEmpty).toContain("视频字幕擦除");
        expect(subtitleEmpty).toContain("操作指引");
        expect(subtitleEmpty).toContain("开始擦除");
        expect(subtitleEmpty).toContain("预计 -- 积分");
        expect(subtitleEmpty).not.toContain("vp-watermark-bar");
        expect(subtitleEmpty).not.toContain("vp-enhance-grid");

        const watermarkLoaded = renderToStaticMarkup(
            createElement(
                MemoryRouter,
                null,
                createElement(VideoProcessingEditor, {
                    operation: "watermark_remove",
                    tool: baseTool,
                    source: { selection: 1, resourceId: "res-1", name: "demo.mp4", url: "https://example.com/demo.mp4", bytes: 1024 * 1024 * 12, width: 1080, height: 1920 },
                    spec: { w: 1080, h: 1920, seconds: 15 },
                    boxes: initialBoxes("watermark_remove"),
                    activeBox: 0,
                    version: "standard",
                    resolution: "1080p",
                    scene: "aigc",
                    fps: 0,
                    busy: "",
                    submitting: false,
                    blocked: false,
                    overLimit: false,
                    quoting: false,
                    liveQuote: { ...baseQuote, maxChargeMicrocredits: 200000 },
                    onReset: noop,
                    onPickLocalFile: noop,
                    onOpenPicker: noop,
                    onDropFiles: noop,
                    onBoxesChange: noop,
                    onActiveBoxChange: noop,
                    onAddBox: noop,
                    onRemoveBox: noop,
                    onResetBoxes: noop,
                    onVideoSpec: noop,
                    onVersionChange: noop,
                    onResolutionChange: noop,
                    onSceneChange: noop,
                    onFpsChange: noop,
                    onSubmit: noop,
                }),
            ),
        );
        expect(watermarkLoaded).toContain("vp-watermark-bar");
        expect(watermarkLoaded).toContain("水印区 1");
        expect(watermarkLoaded).toContain("预计 0.20 积分");

        const enhanceLoaded = renderToStaticMarkup(
            createElement(
                MemoryRouter,
                null,
                createElement(VideoProcessingEditor, {
                    operation: "enhance",
                    tool: { ...baseTool, maxSeconds: 300, maxRegions: 0 },
                    source: { selection: 1, resourceId: "res-2", name: "raw.mp4", url: "https://example.com/raw.mp4", bytes: 1024 * 1024 * 18, width: 720, height: 1280 },
                    spec: { w: 720, h: 1280, seconds: 15 },
                    sourceFps: 24,
                    boxes: [],
                    activeBox: 0,
                    version: "pro",
                    resolution: "1080p",
                    scene: "aigc",
                    fps: 0,
                    busy: "",
                    submitting: false,
                    blocked: false,
                    overLimit: false,
                    quoting: false,
                    liveQuote: { ...baseQuote, maxChargeMicrocredits: 6250000 },
                    onReset: noop,
                    onPickLocalFile: noop,
                    onOpenPicker: noop,
                    onDropFiles: noop,
                    onBoxesChange: noop,
                    onActiveBoxChange: noop,
                    onAddBox: noop,
                    onRemoveBox: noop,
                    onResetBoxes: noop,
                    onVideoSpec: noop,
                    onVersionChange: noop,
                    onResolutionChange: noop,
                    onSceneChange: noop,
                    onFpsChange: noop,
                    onSubmit: noop,
                }),
            ),
        );
        expect(enhanceLoaded).toContain("vp-enhance-grid");
        expect(enhanceLoaded).toContain("专业版");
        expect(enhanceLoaded).toContain("1080P · AIGC · 无");
        expect(enhanceLoaded).toContain("预计 6.25 积分");
    });

    test("VideoProcessingStage renders empty, active progress, and standard output playback without split slider", () => {
        const emptyHtml = renderToStaticMarkup(
            createElement(VideoProcessingStage, {
                operation: "subtitle_erase",
                outputSize: "",
                outputError: "",
                busy: "",
                onOutputMeta: noop,
                onOutputError: noop,
                onRefresh: noop,
                onDownload: noop,
                onSaveAsset: noop,
                onReuseTask: noop,
            }),
        );
        expect(emptyHtml).toContain("处理完成后会在这里预览擦除后的视频。");

        const doneTask: GenerationTask = {
            id: "task-done",
            type: "canvas_video",
            prompt: "",
            status: "succeeded",
            attempts: 1,
            createdAt: "2026-12-15T08:00:00Z",
            updatedAt: "2026-12-15T08:01:00Z",
        };
        const doneHtml = renderToStaticMarkup(
            createElement(VideoProcessingStage, {
                operation: "enhance",
                current: doneTask,
                output: { url: "https://example.com/out.mp4", id: "res-out" },
                outputSize: "1080 × 1920 · 15.00 s",
                outputError: "",
                busy: "",
                onOutputMeta: noop,
                onOutputError: noop,
                onRefresh: noop,
                onDownload: noop,
                onSaveAsset: noop,
                onReuseTask: noop,
            }),
        );
        expect(doneHtml).toContain("<video");
        expect(doneHtml).toContain("下载成片");
        expect(doneHtml).toContain("保存到资产");
        expect(doneHtml).not.toContain("对比滑杆");
    });

    test("VideoProcessingQueue supports expanded counters and collapsed rail", () => {
        const task: GenerationTask = {
            id: "task-q1",
            type: "canvas_video",
            prompt: "",
            status: "running",
            progress: 45,
            attempts: 1,
            createdAt: "2026-12-15T08:00:00Z",
            updatedAt: "2026-12-15T08:00:10Z",
        };
        const expanded = renderToStaticMarkup(
            createElement(VideoProcessingQueue, {
                operation: "subtitle_erase",
                history: [task],
                historyError: "",
                selectedTaskId: task.id,
                collapsed: false,
                busy: "",
                onToggleCollapse: noop,
                onRefresh: noop,
                onSelectTask: noop,
                onReuseTask: noop,
            }),
        );
        expect(expanded).toContain("排队中");
        expect(expanded).toContain("生成中");
        expect(expanded).toContain("生成中 45%");

        const collapsed = renderToStaticMarkup(
            createElement(VideoProcessingQueue, {
                operation: "subtitle_erase",
                history: [task],
                historyError: "",
                collapsed: true,
                busy: "",
                onToggleCollapse: noop,
                onRefresh: noop,
                onSelectTask: noop,
                onReuseTask: noop,
            }),
        );
        expect(collapsed).toContain("wb-queue vp-queue is-collapsed");
    });
});
