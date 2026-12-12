import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { GalleryActions, GalleryBatch } from "../src/pages/workbench/workbench-gallery";
import { workbenchMentionIssue, workbenchReferenceLabels, reindexWorkbenchPrompt } from "../src/pages/workbench/workbench-input";
import { WorkbenchQueue } from "../src/pages/workbench/workbench-queue";
import { WorkbenchStage } from "../src/pages/workbench/workbench-stage";
import { resolveWorkbenchAssistTextModel, stripPromptMarkdownFence, workbenchAssistInstructions, workbenchAssistOptions } from "../src/pages/workbench/workbench-prompt-assist";
import { deleteWorkbenchPrompt, isStarterSlotKey, loadFavoriteBatchKeys, loadQueueCollapsed, loadSavedPrompts, saveQueueCollapsed, saveWorkbenchPrompt, toggleFavoriteBatchKey } from "../src/pages/workbench/workbench-storage";
import { createModelChannel, defaultConfig, type AiConfig } from "../src/stores/use-config-store";

describe("workbench-storage", () => {
    let dom: Window;
    const originals = new Map<string, PropertyDescriptor | undefined>();

    beforeEach(() => {
        dom = new Window({ url: "http://localhost/" });
        for (const [key, value] of Object.entries({ window: dom, localStorage: dom.localStorage })) {
            originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
            Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
        }
    });

    afterEach(() => {
        for (const [key, value] of originals) {
            if (value) Object.defineProperty(globalThis, key, value);
            else Reflect.deleteProperty(globalThis, key);
        }
        dom.happyDOM.abort();
    });

    test("isolates saved prompts and favorites per user and kind", () => {
        saveWorkbenchPrompt("user-a", "image", { title: "白底主图", prompt: "白色陶瓷杯白底棚拍" });
        saveWorkbenchPrompt("user-a", "image", { title: "重复覆盖", prompt: "白色陶瓷杯白底棚拍" });
        saveWorkbenchPrompt("user-a", "video", { title: "推镜", prompt: "镜头缓慢推近商品" });

        expect(loadSavedPrompts("user-a", "image")).toHaveLength(1);
        expect(loadSavedPrompts("user-a", "image")[0]?.title).toBe("重复覆盖");
        expect(loadSavedPrompts("user-a", "video")).toHaveLength(1);
        expect(loadSavedPrompts("user-b", "image")).toEqual([]);

        const savedId = loadSavedPrompts("user-a", "image")[0]!.id;
        expect(deleteWorkbenchPrompt("user-a", "image", savedId)).toEqual([]);

        expect(toggleFavoriteBatchKey("user-a", "image", "batch:1")).toEqual(["batch:1"]);
        expect(loadFavoriteBatchKeys("user-b", "image")).toEqual([]);
        expect(toggleFavoriteBatchKey("user-a", "image", "batch:1")).toEqual([]);

        expect(loadQueueCollapsed("user-a")).toBeUndefined();
        saveQueueCollapsed("user-a", true);
        expect(loadQueueCollapsed("user-a")).toBe(true);
        expect(loadQueueCollapsed("user-b")).toBeUndefined();
        saveQueueCollapsed("user-a", false);
        expect(loadQueueCollapsed("user-a")).toBe(false);
    });

    test("identifies virtual starter slot keys accurately", () => {
        expect(isStarterSlotKey("__starter_product")).toBe(true);
        expect(isStarterSlotKey("__starter_audio")).toBe(true);
        expect(isStarterSlotKey("subject")).toBe(false);
        expect(isStarterSlotKey(undefined)).toBe(false);
    });
});

describe("workbench-prompt-assist", () => {
    test("resolves preferred text model from config", () => {
        const channel = createModelChannel({
            id: "sys",
            scope: "system",
            baseUrl: "/api",
            apiKey: "test",
            models: ["gpt-text-a", "gpt-text-b"],
            modelCosts: [
                { model: "gpt-text-a", capability: "text", billingMode: "fixed_request", unitPriceMicrocredits: 0 },
                { model: "gpt-text-b", capability: "text", billingMode: "fixed_request", unitPriceMicrocredits: 0 },
            ],
        });
        const baseConfig: AiConfig = {
            ...defaultConfig,
            channels: [channel],
            model: "sys::gpt-text-a",
            textModel: "sys::gpt-text-b",
        };
        expect(resolveWorkbenchAssistTextModel(baseConfig)).toBe("sys::gpt-text-b");
        expect(resolveWorkbenchAssistTextModel({ ...baseConfig, textModel: "" })).toBe("sys::gpt-text-a");
        expect(resolveWorkbenchAssistTextModel({ ...baseConfig, textModel: "", model: "" })).toBe("sys::gpt-text-a");
    });

    test("strips markdown code fences", () => {
        expect(stripPromptMarkdownFence("```text\n白色陶瓷杯，清晨窗光\n```")).toBe("白色陶瓷杯，清晨窗光");
    });

    test.each(["image", "video"] as const)("scopes commerce directions and reference-only fallback to explicit commerce for %s", (kind) => {
        const general = workbenchAssistInstructions(kind, false, 100);
        const commerce = workbenchAssistInstructions(kind, true, 100);
        expect(general.systemPrompt).not.toMatch(/商品|卖点|广告/);
        expect(general.defaultIdea).not.toMatch(/商品|卖点|广告/);
        expect(general.systemPrompt).toContain("100 字");
        expect(commerce.systemPrompt).toContain("商品营销");
        expect(commerce.defaultIdea).toContain("商品展示");
        expect(workbenchAssistOptions(kind, false).directions[0]?.title).toBe("按我的想法");
        expect(workbenchAssistOptions(kind, true).directions[0]?.title).not.toBe("按我的想法");
    });
});

test("参考图同名也能按顺序引用，删除后不能误用下一张图片", () => {
    const refs = ["first", "middle", "last"].map((id) => ({ id, name: "photo.png", kind: "image" as const }));
    const kept = [refs[0], refs[2]];
    expect(workbenchReferenceLabels(refs)).toEqual(["图片1", "图片2", "图片3"]);
    const changed = reindexWorkbenchPrompt("保留 @图片1，把 @图片2 放到 @[node:last] 之前", refs, kept);
    expect(changed).toBe("保留 @图片1，把 【已移除图片2】 放到 @图片2 之前");
    expect(workbenchMentionIssue(changed, workbenchReferenceLabels(kept), "描述")).toContain("请在描述中删除或替换");
    expect(workbenchMentionIssue("换成 @图片3", workbenchReferenceLabels(kept), "描述")).toContain("没有对应素材");
    expect(workbenchMentionIssue("@图片1 和 @图片2", workbenchReferenceLabels(kept), "描述")).toBe("");
});

describe("workbench stage and visual queue defaults", () => {
    const guide = { count: 1, prompt: "", references: [], settings: "", onEdit() {}, onSettings() {}, onAssist() {} };
    const noopActions: GalleryActions = {
        openOutput: () => {},
        download: () => {},
        cancelTask: () => {},
        retryTask: () => {},
        reuse: () => {},
        copyPrompt: () => {},
        downloadAll: () => {},
        cancelBatch: () => {},
        retryFailed: () => {},
        resume: () => {},
        dismiss: () => {},
        visible: () => {},
        measure: () => {},
    };

    const makeBatch = (kind: "image" | "video", count: number): GalleryBatch => {
        const outputs = Array.from({ length: count }, (_, idx) => ({
            key: `task-1:${idx}`,
            taskId: "task-1",
            index: idx,
            kind,
            url: `https://example.com/${kind}-${idx}.${kind === "image" ? "png" : "mp4"}`,
            thumbUrl: `https://example.com/${kind}-${idx}-thumb.jpg`,
            resourceId: `res-${idx}`,
        }));
        return {
            key: "batch:1",
            createdAt: "2026-12-09T06:00:00Z",
            prompt: "测试画面描述",
            modelLabel: "测试模型",
            chips: ["1:1", `${count} 张`],
            tiles: outputs.map((output) => ({
                type: "output" as const,
                key: output.key,
                output,
                task: { id: "task-1", type: kind === "image" ? "canvas_image" : "canvas_video", prompt: "测试画面描述", status: "succeeded", attempts: 1, createdAt: "2026-12-09T06:00:00Z", updatedAt: "2026-12-09T06:00:00Z" },
            })),
            tasks: [{ id: "task-1", type: kind === "image" ? "canvas_image" : "canvas_video", prompt: "测试画面描述", status: "succeeded", attempts: 1, createdAt: "2026-12-09T06:00:00Z", updatedAt: "2026-12-09T06:00:00Z" }],
            outputs,
            counts: { done: count, active: 0, failed: 0, pending: 0, total: count },
            resumable: 0,
            submitting: false,
            localOnly: false,
        };
    };

    test("image multi-output defaults to 2x2 comparison grid with matte backdrop, while single/video renders single canvas", () => {
        const multiBatch = makeBatch("image", 4);
        const multiHtml = renderToStaticMarkup(
            createElement(WorkbenchStage, {
                guide,
                kind: "image",
                stageTab: "preview",
                onStageTabChange: () => {},
                tools: [],
                selectedTool: null,
                directoryLoading: false,
                directoryError: "",
                onRetryDirectory: () => {},
                onChooseTool: () => {},
                batches: [multiBatch],
                selectedBatch: multiBatch,
                selectedOutputKey: multiBatch.outputs[0]!.key,
                onSelectBatch: () => {},
                onSelectOutputKey: () => {},
                favoriteKeys: new Set(),
                onToggleFavorite: () => {},
                actions: noopActions,
                busyTaskIds: new Set(),
                onNewDraft: () => {},
            }),
        );
        expect(multiHtml).toContain('class="wb-stage-grid-wrap" data-backdrop="matte"');
        expect(multiHtml).toContain('class="wb-stage-grid"');
        expect((multiHtml.match(/class="wb-stage-grid-item/g) || []).length).toBe(4);
        expect(multiHtml).toContain("wb-stage-view-toggle");

        const singleImageBatch = makeBatch("image", 1);
        const singleHtml = renderToStaticMarkup(
            createElement(WorkbenchStage, {
                guide,
                kind: "image",
                stageTab: "preview",
                onStageTabChange: () => {},
                tools: [],
                selectedTool: null,
                directoryLoading: false,
                directoryError: "",
                onRetryDirectory: () => {},
                onChooseTool: () => {},
                batches: [singleImageBatch],
                selectedBatch: singleImageBatch,
                selectedOutputKey: singleImageBatch.outputs[0]!.key,
                onSelectBatch: () => {},
                onSelectOutputKey: () => {},
                favoriteKeys: new Set(),
                onToggleFavorite: () => {},
                actions: noopActions,
                busyTaskIds: new Set(),
                onNewDraft: () => {},
            }),
        );
        expect(singleHtml).toContain('class="wb-stage-canvas" data-backdrop="matte"');
        expect(singleHtml).not.toContain('class="wb-stage-grid"');

        const videoBatch = makeBatch("video", 1);
        const videoHtml = renderToStaticMarkup(
            createElement(WorkbenchStage, {
                guide,
                kind: "video",
                stageTab: "preview",
                onStageTabChange: () => {},
                tools: [],
                selectedTool: null,
                directoryLoading: false,
                directoryError: "",
                onRetryDirectory: () => {},
                onChooseTool: () => {},
                batches: [videoBatch],
                selectedBatch: videoBatch,
                selectedOutputKey: videoBatch.outputs[0]!.key,
                onSelectBatch: () => {},
                onSelectOutputKey: () => {},
                favoriteKeys: new Set(),
                onToggleFavorite: () => {},
                actions: noopActions,
                busyTaskIds: new Set(),
                onNewDraft: () => {},
            }),
        );
        expect(videoHtml).toContain('class="wb-stage-canvas" data-backdrop="darkroom"');
    });

    test("image queue preserves thumbnail rail, progress, return to draft and batch editing", () => {
        const batch = makeBatch("image", 2);
        const collapsedHtml = renderToStaticMarkup(
            createElement(WorkbenchQueue, {
                kind: "image",
                batches: [batch],
                loading: false,
                collapsed: true,
                onToggleCollapse: () => {},
                selectedBatchKey: batch.key,
                onSelectBatch: () => {},
                filter: "all",
                onFilterChange: () => {},
                query: "",
                onQueryChange: () => {},
                onRefresh: () => {},
                favoriteKeys: new Set(),
                onToggleFavorite: () => {},
                onDeleteBatch: () => {},
                onReuse: () => {},
                hasActiveToolOrDraft: false,
                draftTitle: "",
                historyCapped: false,
            }),
        );
        expect(collapsedHtml).toContain("wb-queue is-collapsed");
        expect(collapsedHtml).toContain("wb-queue-rail-thumb");

        const expandedHtml = renderToStaticMarkup(
            createElement(WorkbenchQueue, {
                kind: "image",
                batches: [batch],
                loading: false,
                collapsed: false,
                onToggleCollapse: () => {},
                selectedBatchKey: batch.key,
                onSelectBatch: () => {},
                filter: "all",
                onFilterChange: () => {},
                query: "",
                onQueryChange: () => {},
                onRefresh: () => {},
                favoriteKeys: new Set(),
                onToggleFavorite: () => {},
                onDeleteBatch: () => {},
                onReuse: () => {},
                hasActiveToolOrDraft: false,
                draftTitle: "",
                historyCapped: false,
            }),
        );
        expect(expandedHtml).toContain("wb-queue-grid");
        expect(expandedHtml).toContain("wb-queue-counts");
        expect(expandedHtml).toContain("编辑中");
        expect(expandedHtml).toContain('aria-label="再次编辑"');
        expect(expandedHtml).toContain('aria-label="任务队列"');
        expect(expandedHtml).toContain("×2");
        expect(expandedHtml).toContain("已完成");
        expect(expandedHtml).not.toContain("<video");
    });
});
