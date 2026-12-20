import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { workspacePageTitleKey } from "../src/lib/workspace-page-title";
import { checkDuration, directorInput, directorTransfer, freshDraft, openDirectorDraft, scriptInputs, type DirectorDraft } from "../src/pages/director/director-draft";

const images = [{ resourceId: "soap", name: "商品" }];
const video = { resourceId: "shop", name: "探店", bytes: 100, durationMs: 11000, mimeType: "video/mp4" };
const draft: DirectorDraft = { ...freshDraft, images, video, idea: "白色", facts: "已核实的商品", mode: "reference", report: "一镜三段", script: "0–15秒 @图片1" };

test("智能编导拥有独立页面标题", () => {
    expect(workspacePageTitleKey("/director")).toBe("nav.sidebar.director");
    expect(workspacePageTitleKey("/toolbox/video")).toBe("nav.pageTitles.toolboxVideo");
});
test("参考视频只进入拆解任务，脚本和带入数据只使用商品图", () => {
    const analysis = directorInput(draft, "analyze");
    expect(analysis.images).toEqual(images);
    expect(analysis.video).toBeNull();
    const breakdown = directorInput(draft, "breakdown");
    expect(breakdown.input.videoDurationsMs).toEqual([11000]);
    expect(breakdown.images).toEqual([]);
    expect(breakdown.prompt).not.toContain(draft.idea);
    const script = directorInput(draft, "script");
    expect(script.video).toBeNull();
    expect(script.prompt).toContain(draft.report);
    expect(script.prompt).toContain(draft.facts);
    expect(script.prompt).not.toContain(video.name);
    expect(directorTransfer(draft, "u1")).toEqual({ userId: "u1", prompt: draft.script, images, seconds: 15, ratio: "9:16" });
});
test("模式切换、时长边界和无效素材", () => {
    expect(() => checkDuration(30000)).not.toThrow();
    for (const ms of [undefined, 0, -1, NaN, 30001, 44000]) expect(() => checkDuration(ms)).toThrow();
    expect(() => directorInput({ ...draft, report: "" }, "script")).toThrow();
    expect(directorInput({ ...draft, mode: "config" }, "script").prompt).not.toContain(draft.report);
    for (const script of ["@视频1", "@图片2", "@图片0", ""]) expect(() => directorTransfer({ ...draft, script }, "u1")).toThrow();
});
test("恢复稿件时按原素材和配置对齐，忽略编辑中的文本和任务状态", () => {
    expect(scriptInputs(draft)).toBe(scriptInputs({ ...draft, step: 2, script: "修改后的台词", pending: { stage: "script", id: "t1" } }));
    expect(scriptInputs(draft)).not.toBe(scriptInputs({ ...draft, images: [] }));
});
test("从视频工作台原样重开当前脚本时不触发重复归档，修改时长仍生成新草稿", () => {
    const current = { ...draft, step: 2 };
    const preview = { idea: current.script, images, ratio: current.ratio, seconds: current.seconds, preview: true };
    expect(openDirectorDraft(current, preview)).toBe(current);
    expect(openDirectorDraft(current, { ...preview, seconds: 8 })).toEqual({ ...current, seconds: 8 });
});
test("应用编导脚本到视频工作台时直接替换，不再弹出覆盖确认提示", () => {
    const importSource = readFileSync(new URL("../src/pages/workbench/director-import.tsx", import.meta.url), "utf8");
    const workbenchSource = readFileSync(new URL("../src/pages/workbench/image-workbench-page.tsx", import.meta.url), "utf8");
    expect(importSource).not.toContain("当前有其他创作内容，要用编导脚本和素材替换吗？");
    expect(importSource).not.toContain("替换当前内容");
    expect(importSource).not.toContain("保留当前");
    expect(workbenchSource).not.toContain("incomingConflict");
});
