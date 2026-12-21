import assert from "node:assert/strict";
import { mock } from "bun:test";
import { Window } from "happy-dom";
import { freshDraft, type DirectorDraft, type DirectorHistory, type DirectorStage } from "../../src/pages/director/director-draft";

const dom = new Window({ url: "http://localhost/director" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
}))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, Routes, Route, useLocation } = await import("react-router");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { App } = await import("antd");
const client = new QueryClient();
let saved: DirectorDraft & { history?: DirectorHistory } = freshDraft;
let failWrite = false;
let stages: DirectorStage[] = [];
const answers = { analyze: "白色圆皂", breakdown: "一镜三段", script: "第一个镜头展示产品" };
mock.module("@/lib/localforage-storage", () => ({
    localForageStorageForScope: () => ({
        getItem: async () => JSON.stringify(saved),
        setItem: async (_key: string, value: string) => {
            if (failWrite) throw new Error("本机存储不可用");
            saved = JSON.parse(value);
        },
    }),
}));
mock.module("@/stores/use-user-store", () => ({ useUserStore: (select: (s: unknown) => unknown) => select({ user: { id: "tester" }, features: { videoWorkbenchEnabled: true } }) }));
mock.module("@/stores/use-config-store", () => ({ useEffectiveConfig: () => ({}), selectableModelsByCapability: () => [] }));
mock.module("@/components/model-picker", () => ({ ModelPicker: () => null }));
mock.module("@/lib/model-selection", () => ({ modelCompatibilityError: () => "" }));
mock.module("@/lib/model-pricing", () => ({ systemModelQuoteRequest: () => undefined }));
mock.module("@/pages/workbench/workbench-prompt-assist", () => ({ resolveWorkbenchAssistTextModel: () => "test", stripPromptMarkdownFence: (v: string) => v }));
mock.module("@/components/cached-resource-image", () => ({ CachedResourceImage: () => null }));
mock.module("@/pages/workbench/workbench-asset-picker", () => ({ WorkbenchAssetPicker: () => null }));
mock.module("@/services/api/resources", () => ({ resourceStorageKey: (v: string) => v, getResource: async () => null, uploadResourceFile: async () => null }));
mock.module("@/services/api/workbench", () => ({ resolveWorkbenchResourceURL: async () => "thumbnail" }));
mock.module("@/services/api/logical-models", () => ({ quoteModel: async () => null }));
mock.module("@/services/api/generation-task", () => ({
    parseBackendGenerationResult: (task: unknown) => task,
    submitBackendGenerationTask: async ({ metadata, mode }: { metadata: { stage: DirectorStage }; mode: string }) => {
        assert.equal(mode, "text");
        stages.push(metadata.stage);
        return { id: metadata.stage };
    },
}));
mock.module("@/services/api/task-center", () => ({ waitForGenerationTask: async (id: DirectorStage) => ({ text: answers[id] }) }));
const { default: DirectorPage } = await import("../../src/pages/director");
const mount = document.createElement("div");
document.body.appendChild(mount);
const studio = createRoot(mount);
const { DirectorImport } = await import("../../src/pages/workbench/director-import");
const { defaultModelCapabilityConfig } = await import("../../src/lib/model-capabilities");
let imported: unknown;
function Destination() {
    const { state } = useLocation();
    return (
        <>
            <pre>{JSON.stringify(state.director)}</pre>
            <DirectorImport
                draft={state.director}
                profile={defaultModelCapabilityConfig().video}
                onApply={(items) => {
                    imported = items;
                }}
                onDismiss={() => {}}
            />
        </>
    );
}
async function render(key: string) {
    await act(async () => {
        studio.render(
            <QueryClientProvider client={client}>
                <MemoryRouter key={key} initialEntries={["/director"]}>
                    <Routes>
                        <Route
                            path="/director"
                            element={
                                <App>
                                    <DirectorPage />
                                </App>
                            }
                        />
                        <Route path="/toolbox/video" element={<Destination />} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
    });
}
async function click(label: string) {
    const button = Array.from(mount.querySelectorAll("button")).find((el) => el.textContent?.trim() === label);
    assert.ok(button && !button.disabled, label + " " + mount.textContent);
    await act(async () => button.click());
}
saved = { ...freshDraft, idea: "双十一29.9买一送二", facts: JSON.stringify({ 商品名称: "护手霜", 核心卖点: "添加核桃油", 待核实: "活动真实性和赠品规格" }) };
await render("saved-insight");
const fields = Array.from(mount.querySelectorAll("textarea"), (field) => field.value);
assert.ok(fields.includes(saved.idea) && fields.includes("添加核桃油"));
assert.doesNotMatch(mount.textContent + fields.join(""), /待核实|活动真实性和赠品规格/);

for (const mode of ["config", "reference"] as const) {
    const images = [{ name: "商品图", resourceId: "product" }];
    saved = { ...freshDraft, images, mode, idea: "羊脂皂", video: mode === "reference" ? { name: "原片", resourceId: "ref", durationMs: 11000, bytes: 2048, mimeType: "video/mp4" } : null };
    stages = [];
    await render(mode);
    await click("分析素材");
    assert.equal(saved.facts, answers.analyze);
    await click("下一步");
    if (mode === "reference") await click("拆解参考视频");
    await click("生成脚本");
    assert.equal(saved.step, 2);
    await render(mode + "-restore");
    assert.equal(mount.querySelector("textarea")?.value, answers.script);
    await click("带到视频生成");
    assert.deepEqual(JSON.parse(mount.querySelector("pre")?.textContent || ""), { userId: "tester", prompt: answers.script, images, ratio: "9:16", seconds: 15 });
    assert.deepEqual(imported, [{ resourceId: "product", kind: "image", name: "图片1", previewUrl: "thumbnail" }]);
    assert.doesNotMatch(mount.textContent || "", /替换当前内容|保留当前|要用编导脚本和素材替换吗/);
    imported = undefined;
    assert.deepEqual(stages, mode === "reference" ? ["analyze", "breakdown", "script"] : ["analyze", "script"]);
}

const current = { ...freshDraft, step: 2, script: "正在编辑", images: [{ name: "商品图", resourceId: "shared" }] };
const history = ["第一版", "第二版"].map((script) => ({ updatedAt: 1000, draft: { ...current, idea: "同名草稿", script } }));
saved = { ...current, history };
const deleteButtons = () => document.querySelectorAll<HTMLButtonElement>('.dir-history-row button[aria-label^="删除草稿"]');
async function remove(index: number, answer: "确认删除" | "取消") {
    const before = saved;
    await act(async () => deleteButtons()[index]!.click());
    assert.deepEqual(saved, before);
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>(".ant-popconfirm button")).find((b) => b.textContent?.replace(/\s/g, "") === answer);
    assert.ok(button, answer);
    await act(async () => button.click());
}
await render("delete-history");
await click("最近草稿");
assert.equal(deleteButtons().length, 2);
await remove(1, "取消");
assert.deepEqual(saved, { ...current, history });
await remove(1, "确认删除");
assert.deepEqual(saved, { ...current, history: [history[0]] });
assert.equal(mount.querySelector("textarea")?.value, current.script);
await render("restore-after-delete");
await click("最近草稿");
assert.equal(deleteButtons().length, 1);
failWrite = true;
await remove(0, "确认删除");
assert.deepEqual(saved, { ...current, history: [history[0]] });
assert.match(mount.textContent || "", /本机无法保存/);
await click("最近草稿");
assert.equal(deleteButtons()[0]?.disabled, true);
failWrite = false;
await render("delete-last");
await click("最近草稿");
await remove(0, "确认删除");
assert.deepEqual(saved, { ...current, history: [] });
assert.doesNotMatch(mount.textContent || "", /最近草稿/);
await render("empty-history");
assert.doesNotMatch(mount.textContent || "", /最近草稿/);
assert.equal(mount.querySelector("textarea")?.value, current.script);
saved = { ...current, history };
await render("restore-retained");
await click("最近草稿");
await remove(1, "确认删除");
await act(async () => document.querySelector<HTMLButtonElement>(".dir-history-restore")!.click());
assert.equal(saved.script, "第一版");
assert.deepEqual(
    saved.history?.map((item) => item.draft.script),
    [current.script],
);
await act(async () => {
    studio.unmount();
});
client.clear();
console.log("director flow passed");
process.exit(0);
