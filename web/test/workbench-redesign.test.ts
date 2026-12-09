import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";

import { starterSlotsForKind } from "../src/pages/workbench/workbench-composer";
import { computeOnboardingProgress, resolveWorkbenchAssistTextModel, stripPromptMarkdownFence, WORKBENCH_AI_DIRECTIONS, WORKBENCH_AI_PREFERENCES } from "../src/pages/workbench/workbench-prompt-assist";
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

        expect(loadQueueCollapsed("user-a")).toBe(false);
        saveQueueCollapsed("user-a", true);
        expect(loadQueueCollapsed("user-a")).toBe(true);
        expect(loadQueueCollapsed("user-b")).toBe(false);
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

    test("strips markdown code fences and computes onboarding steps", () => {
        expect(stripPromptMarkdownFence("```text\n白色陶瓷杯，清晨窗光\n```")).toBe("白色陶瓷杯，清晨窗光");
        expect(computeOnboardingProgress({ referenceCount: 0, promptLength: 0, disabledReason: "请填写画面描述" })).toEqual({
            activeStep: 1,
            hasRefs: false,
            hasPrompt: false,
            ready: false,
        });
        expect(computeOnboardingProgress({ referenceCount: 1, promptLength: 0, disabledReason: "请填写画面描述" })).toEqual({
            activeStep: 2,
            hasRefs: true,
            hasPrompt: false,
            ready: false,
        });
        expect(computeOnboardingProgress({ referenceCount: 1, promptLength: 24, disabledReason: undefined })).toEqual({
            activeStep: 3,
            hasRefs: true,
            hasPrompt: true,
            ready: true,
        });
    });

    test("provides starter directions and visual slots for both image and video", () => {
        expect(WORKBENCH_AI_DIRECTIONS.image.length).toBeGreaterThanOrEqual(3);
        expect(WORKBENCH_AI_DIRECTIONS.video.length).toBeGreaterThanOrEqual(3);
        expect(WORKBENCH_AI_PREFERENCES.image.length).toBeGreaterThanOrEqual(3);
        expect(WORKBENCH_AI_PREFERENCES.video.length).toBeGreaterThanOrEqual(3);
        expect(starterSlotsForKind("image", false).map((s) => s.key)).toEqual(["__starter_product", "__starter_style"]);
        expect(starterSlotsForKind("video", true).map((s) => s.key)).toEqual(["__starter_product", "__starter_model", "__starter_scene", "__starter_audio"]);
        expect(starterSlotsForKind("video", false).map((s) => s.key)).toEqual(["__starter_product", "__starter_model", "__starter_scene"]);
    });
});
