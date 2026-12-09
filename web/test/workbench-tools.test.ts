import { describe, expect, test } from "bun:test";

import { filterWorkbenchTools, workbenchTaskSnapshot } from "../src/pages/workbench/image-workbench-page";
import { workbenchPageCategories, workbenchQuickTools } from "../src/pages/workbench/workbench-presets";
import type { GenerationTask } from "@/services/api/task-center";
import type { WorkbenchTool } from "@/services/api/workbench";

const tools: WorkbenchTool[] = [
    { id: "face", kind: "image", categoryId: "people", name: "脸部三视图", subtitle: "生成正脸、侧脸", description: "角色参考", sortOrder: 0, enabled: true, supportedModes: ["image"], presets: [] },
    { id: "product", kind: "image", categoryId: "product", name: "商品白底图", subtitle: "生成商品图", description: "电商产品", sortOrder: 1, enabled: true, supportedModes: ["image"], presets: [] },
];

describe("workbenchTaskSnapshot", () => {
    test("restores video settings and reference identity from safe task details", () => {
        const task = {
            inputJson: JSON.stringify({
                metadata: {
                    source: "workbench",
                    workbenchKind: "video",
                    workbenchToolId: "tool-video",
                    workbenchPresetId: "preset-video",
                    workbench: {
                        kind: "video",
                        parameters: { seconds: 8, ratio: "16:9", resolution: "1080p", generateAudio: true, watermark: false },
                        references: [{ resourceId: "resource-1", kind: "image", role: "first_frame", slotKey: "subject" }],
                    },
                },
            }),
        } as GenerationTask;

        expect(workbenchTaskSnapshot(task)).toEqual({
            kind: "video",
            toolId: "tool-video",
            presetId: "preset-video",
            parameters: { seconds: 8, ratio: "16:9", resolution: "1080p", generateAudio: true, watermark: false },
            references: [{ resourceId: "resource-1", kind: "image", role: "first_frame", slotKey: "subject" }],
        });
    });

    test("does not treat a task-list summary as loaded restore data", () => {
        expect(workbenchTaskSnapshot({ id: "summary" } as GenerationTask)).toBeNull();
    });
});

describe("filterWorkbenchTools", () => {
    test("combines category and case-insensitive text search", () => {
        expect(filterWorkbenchTools(tools, "character", "侧脸").map((tool) => tool.id)).toEqual(["face"]);
        expect(filterWorkbenchTools(tools, "character", "商品")).toEqual([]);
    });

    test("searches tool description and returns all tools for blank query", () => {
        expect(filterWorkbenchTools(tools, "all", "电商").map((tool) => tool.id)).toEqual(["product"]);
        expect(filterWorkbenchTools(tools, "all", "  ")).toHaveLength(2);
    });

    test("groups tools by intent and keeps recommended commerce tools out of general shortcuts", () => {
        const [portrait, product] = tools as [WorkbenchTool, WorkbenchTool];
        const templates: WorkbenchTool[] = [
            { ...product, recommended: true },
            {
                ...portrait,
                id: "ad",
                name: "竖屏开场钩子",
                kind: "video",
                categoryId: "short-video",
                inputContract: { promptRequired: true, slots: [{ key: "main", name: "商品首帧", mediaTypes: ["image"], resourceKind: "asset", minCount: 1, maxCount: 1, required: true }] },
            },
            portrait,
            { ...portrait, id: "portrait-2", sortOrder: 2 },
            { ...portrait, id: "replace-bg", categoryId: "scene", name: "人物/商品换背景" },
            { ...portrait, id: "animate", categoryId: "short-video", kind: "video", name: "参考图轻动作动画" },
        ];
        expect(workbenchPageCategories(templates).map((category) => category.label)).toEqual(["改照片", "人物与角色", "让照片动起来", "商品营销"]);
        expect(filterWorkbenchTools(templates, "ecommerce", "").map((item) => item.id)).toEqual(["product", "ad"]);
        expect(workbenchQuickTools(templates).map((item) => item.id)).toEqual(["face", "replace-bg", "animate"]);
    });
});
