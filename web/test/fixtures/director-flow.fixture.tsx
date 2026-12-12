import assert from "node:assert/strict";
import { mock } from "bun:test";
import { Window } from "happy-dom";
import { freshDraft, type DirectorDraft, type DirectorStage } from "../../src/pages/director/director-draft";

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
const client = new QueryClient();
let saved: DirectorDraft = freshDraft;
let stages: DirectorStage[] = [];
const answers = { analyze: "白色圆皂", breakdown: "一镜三段", script: "第一个镜头展示产品" };
mock.module("@/lib/localforage-storage", () => ({
    localForageStorageForScope: () => ({
        getItem: async () => JSON.stringify(saved),
        setItem: async (_key: string, value: string) => {
            saved = JSON.parse(value);
        },
    }),
}));
mock.module("@/stores/use-user-store", () => ({ useUserStore: (select: (s: unknown) => unknown) => select({ user: { id: "tester" }, features: { videoWorkbenchEnabled: true } }) }));
mock.module("@/stores/use-config-store", () => ({ useEffectiveConfig: () => ({}) }));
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
                maxChars={8000}
                occupied={false}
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
                        <Route path="/director" element={<DirectorPage />} />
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
    assert.equal(imported, undefined);
    await click("带入脚本");
    assert.deepEqual(imported, [{ resourceId: "product", kind: "image", name: "图片1", previewUrl: "thumbnail" }]);
    imported = undefined;
    assert.deepEqual(stages, mode === "reference" ? ["analyze", "breakdown", "script"] : ["analyze", "script"]);
}
await act(async () => {
    studio.unmount();
});
client.clear();
console.log("director flow passed");
process.exit(0);
