import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";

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
