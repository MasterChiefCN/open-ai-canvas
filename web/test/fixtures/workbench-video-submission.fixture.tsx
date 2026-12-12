import assert from "node:assert/strict";
import { mock } from "bun:test";
import { Window } from "happy-dom";
import type { AiConfig } from "../../src/stores/use-config-store";
import type { ModelQuoteRequest } from "../../src/services/api/logical-models";
import type { CreateTaskInput, GenerationTask } from "../../src/services/api/task-center";
import type { WorkbenchKind, WorkbenchTool } from "../../src/services/api/workbench";
import type { Asset } from "../../src/stores/use-asset-store";
const dom = new Window({ url: "http://localhost/", width: 1440, height: 900 });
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
const storedData = new Map<string, unknown>();
const storage = { getItem: async (key: string) => storedData.get(key) ?? null, setItem: async (key: string, value: unknown) => storedData.set(key, value), removeItem: async (key: string) => storedData.delete(key) };
mock.module("@/lib/localforage-storage", () => ({ localForageStorage: storage, localForageStorageForScope: () => storage }));
const raster = await import("../../src/lib/image-raster");
mock.module("@/lib/image-raster", () => ({ ...raster, loadRasterImage: async () => ({ naturalWidth: 640, naturalHeight: 480 }) }));
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const antd = await import("antd");
const errors: string[] = [];
let confirmation: { onOk(): Promise<void> } | undefined;
const app = {
    message: { info() {}, error: (v: string) => errors.push(v), warning: (v: string) => errors.push(v), success() {} },
    modal: { confirm: (options: NonNullable<typeof confirmation>) => (confirmation = options) },
};
mock.module("antd", () => ({ ...antd, App: { useApp: () => app } }));
const stores = await import("../../src/stores/use-config-store");
let config: AiConfig;
mock.module("@/stores/use-config-store", () => ({ ...stores, useEffectiveConfig: () => config }));
const api = await import("../../src/services/api/workbench");
const requests: Parameters<typeof api.createWorkbenchTask>[0][] = [];
const customRequests: CreateTaskInput[] = [];
const history: Record<WorkbenchKind, GenerationTask[]> = { image: [], video: [] };
let deleteRequests = 0;
let failDeletion = false;
let deferHistoryLoad = false;
let deliverHistory: (() => void) | undefined;
let resolveHandoff: ((src: string) => void) | undefined;
mock.module("@/services/api/workbench", () => ({
    ...api,
    listWorkbenchTools: async (kind: WorkbenchKind) => ({
        tools: Array.from({ length: kind === "image" ? 5 : 7 }, (_, index): WorkbenchTool => ({
            id: `${kind}-template-${index}`,
            kind,
            categoryId: index === 0 ? "product" : "scene",
            name: `${kind} 模板 ${index}`,
            subtitle: "",
            description: "",
            sortOrder: index,
            enabled: true,
            presets: [],
        })),
    }),
    listWorkbenchTasks: async (kind: WorkbenchKind) => {
        const snapshot = history[kind];
        if (!deferHistoryLoad) return snapshot;
        deferHistoryLoad = false;
        return new Promise<GenerationTask[]>((resolve) => (deliverHistory = () => resolve(snapshot)));
    },
    deleteWorkbenchHistory: async (kind: WorkbenchKind, id: string) => {
        deleteRequests++;
        if (failDeletion) throw new Error("模拟删除失败");
        const group = history[kind].find((task) => task.id === id)?.clientContext?.batchId;
        assert.ok(group);
        const deletedTaskIds = history[kind].filter((task) => task.clientContext?.batchId === group).map((task) => task.id);
        history[kind] = history[kind].filter((task) => !deletedTaskIds.includes(task.id));
        return { deletedTaskIds };
    },
    resolveWorkbenchResourceURL: () =>
        new Promise<string>((resolve) => {
            resolveHandoff = resolve;
        }),
    createWorkbenchTask: async (input: Parameters<typeof api.createWorkbenchTask>[0]) => {
        requests.push(input);
        throw new Error("transport boundary reached");
    },
}));
const quoteApi = await import("../../src/services/api/logical-models");
const quotes: ModelQuoteRequest[] = [];
mock.module("@/services/api/logical-models", () => ({
    ...quoteApi,
    quoteModel: async (input: ModelQuoteRequest) => {
        quotes.push(input);
        return { quote: { amountMicrocredits: 0 } };
    },
}));
const composer = await import("../../src/pages/workbench/workbench-composer");
const OriginalComposerFooter = composer.ComposerFooter;
let submit: undefined | (() => void);
let setPrompt: undefined | ((value: string) => void);
mock.module("../../src/pages/workbench/workbench-composer", () => ({
    ...composer,
    ComposerFooter: (props: Parameters<typeof OriginalComposerFooter>[0]) => {
        submit = props.onSubmit;
        return <OriginalComposerFooter {...props} />;
    },
}));
mock.module("@/components/canvas/canvas-resource-mention-textarea", () => ({
    CanvasResourceMentionTextarea: (props: { onChange(value: string): void }) => {
        setPrompt = props.onChange;
        return null;
    },
}));
const { useCreationPreferencesStore } = await import("../../src/stores/use-creation-preferences-store");
const { useUserStore } = await import("../../src/stores/use-user-store");
const { setActiveUserScope } = await import("../../src/lib/user-scope");
const { appQueryClient } = await import("../../src/lib/query-client");
const { apiClient } = await import("../../src/services/api/request");
const { resourceFileUrl } = await import("../../src/services/api/resources");
const { initializeRemoteUserDataSession, loadAssetLibraryPage, resetRemoteUserDataSync, saveRemoteUserDataNow } = await import("../../src/services/user-data-sync");
const { useAssetStore } = await import("../../src/stores/use-asset-store");
const { defaultModelCapabilityConfig } = await import("../../src/lib/model-capabilities");
const { WorkbenchPage } = await import("../../src/pages/workbench/image-workbench-page");
const { default: ImageWorkbenchRoute } = await import("../../src/pages/workbench/image-workbench-route");

const remoteAssets = new Map<string, Asset>();
const resourceUploads: string[] = [];
let failAssetSave = false;
let legacyRetryRequests = 0;
const uploadUser = "workbench-upload-user";
apiClient.defaults.adapter = async (config) => {
    const respond = (data: unknown, status = 200, msg = "OK") => ({ config, headers: {}, status, statusText: msg, data: { code: status === 200 ? 0 : status, data, msg } });
    assert.equal(config.headers.get("X-Canvas-Expected-User"), uploadUser);
    if (config.url === "/tasks" && config.method === "post") {
        customRequests.push(JSON.parse(config.data) as CreateTaskInput);
        return respond(null, 400, "custom transport boundary reached");
    }
    if (config.url === "/tasks/legacy-keyframe") return respond(history.video.find((task) => task.id === "legacy-keyframe"));
    if (config.url === "/tasks/legacy-keyframe/retry") {
        legacyRetryRequests++;
        return respond(null, 400, "legacy retry reached the server");
    }
    if (config.url === "/resources" && config.method === "post") {
        assert.match(String(config.headers.get("X-Idempotency-Key")), /^workbench-upload:.+$/);
        const kind = config.data.get("kind");
        const file = config.data.get("file") as File;
        resourceUploads.push(file.name);
        if (file.name === "invalid.mp3") return respond(null, 400, "模拟上传失败");
        const size = kind === "image" ? { width: Number(config.data.get("width")), height: Number(config.data.get("height")) } : { durationMs: 700 };
        if (kind === "image") assert.deepEqual(size, { width: 640, height: 480 });
        return respond({ resource: { id: `uploaded-${resourceUploads.length}`, kind, size: file.size, mimeType: file.type, ...size } });
    }
    if (config.url === "/assets" && config.method === "get") {
        return respond({ assets: [...remoteAssets.values()], total: remoteAssets.size, page: 1, pageSize: 20, categoryCounts: {}, folderCounts: {}, kindCounts: {}, hasMore: false });
    }
    assert.ok(config.url?.startsWith("/assets/"), `${config.method} ${config.url}`);
    const id = config.url.slice("/assets/".length);
    if (config.method === "put") {
        if (failAssetSave) return respond(null, 503, "模拟素材库暂时不可用");
        const { asset } = JSON.parse(config.data) as { asset: Asset };
        assert.equal(asset.id, id);
        remoteAssets.set(id, asset);
        return respond({ asset });
    }
    const asset = remoteAssets.get(id);
    return asset ? respond({ asset }) : respond(null, 404, "素材不存在");
};

async function checkDurationSlider(host: HTMLElement, kind: "range" | "enum" | "fixed") {
    const settings = host.querySelector<HTMLButtonElement>(".wb-capsule-spec")!;
    await act(async () => settings.click());
    const slider = document.querySelector<HTMLInputElement>('.wb-spec-popover input[type="range"][aria-label="视频时长"]');
    if (kind === "fixed") {
        assert.equal(slider, null);
        assert.equal(document.querySelector(".wb-duration strong")?.textContent, "5 秒");
        await act(async () => settings.click());
        return;
    }
    assert.ok(slider);
    assert.equal(slider.getAttribute("aria-valuetext"), "5 秒");
    if (kind === "range") {
        assert.deepEqual([slider.min, slider.max, slider.step, slider.value], ["3", "15", "2", "5"]);
        await act(async () => settings.click());
        return;
    }
    assert.equal(slider.max, "2");
    const pointer = (type: string) => act(async () => slider.dispatchEvent(new dom.PointerEvent(type, { button: 0, pointerId: 1, bubbles: true })));
    const move = (value: string) =>
        act(async () => {
            Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(slider, value);
            slider.dispatchEvent(new dom.Event("input", { bubbles: true }));
        });
    const before = quotes.length;
    await pointer("pointerdown");
    await move("2");
    assert.equal(slider.getAttribute("aria-valuetext"), "10 秒");
    await pointer("pointercancel");
    assert.equal(slider.getAttribute("aria-valuetext"), "5 秒");
    await pointer("pointerdown");
    await move("2");
    await move("1");
    assert.equal(slider.getAttribute("aria-valuetext"), "7 秒");
    assert.equal(quotes.length, before);
    await pointer("pointerup");
    assert.match(settings.textContent || "", /7s/);
    assert.equal(useCreationPreferencesStore.getState().preferences.video?.seconds, "7");
    assert.equal(quotes.at(-1)?.intent.options.videoSeconds, 7);
    await act(async () => settings.click());
}

async function checkUploadLibrary(host: HTMLElement, kind: WorkbenchKind) {
    const page = { page: 1, pageSize: 20 };
    const queryKey = ["asset-library", uploadUser, page];
    const readLibrary = () => appQueryClient.fetchQuery({ queryKey, queryFn: () => loadAssetLibraryPage(page) });
    const before = await readLibrary();
    const uploadsBefore = resourceUploads.length;
    const files =
        kind === "image"
            ? [new File(["image"], "cover.png", { type: "image/png" })]
            : [new File(["video"], "motion.mp4", { type: "video/mp4" }), new File(["audio"], "voice.mp3", { type: "audio/mpeg" }), new File(["bad"], "invalid.mp3", { type: "audio/mpeg" })];
    const event = new dom.Event(kind === "image" ? "paste" : "drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, kind === "image" ? "clipboardData" : "dataTransfer", { value: { files, types: ["Files"] } });
    const target = host.querySelector(kind === "image" ? ".wb-composer" : ".wb-ref-strip");
    assert.ok(target);

    failAssetSave = kind === "image";
    await act(async () => target.dispatchEvent(event));
    assert.equal(resourceUploads.length, uploadsBefore + files.length);
    if (kind === "image") {
        assert.equal(remoteAssets.size, before.total, "failed cloud save must not appear as a persisted asset");
        assert.ok(useAssetStore.getState().assets.some((asset) => asset.title === "cover.png"));
        assert.match(errors.at(-1) || "", /素材库记录已保存在本机/);
        assert.ok(host.querySelector('[aria-label="插入 @图片1"]'));
        await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="插入 @图片1"]')!.click());
        assert.match(host.querySelector(".wb-guide-summary")?.textContent || "", /@图片1/);
        const saved = String(storedData.get("workbench-image-draft-v1"));
        assert.match(saved, /uploaded-/);
        assert.doesNotMatch(saved, /previewUrl|blob:|data:image/);
        failAssetSave = false;
        await saveRemoteUserDataNow([]);
        assert.equal(resourceUploads.length, uploadsBefore + files.length, "asset sync retry must reuse the uploaded file");
    } else {
        assert.match(host.textContent || "", /请移除上传失败的素材后重试/);
        await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="移除invalid"]')!.click());
        await act(async () => submit!());
        const request = requests.pop();
        assert.equal(request?.operation, "reference_to_video");
        assert.equal(quotes.at(-1)?.intent.operation, "reference_to_video");
        assert.deepEqual(
            request?.references?.map((ref) => [ref.kind, ref.role]),
            [
                ["video", "reference"],
                ["audio", "reference"],
            ],
        );
    }

    const removeReference = host.querySelector<HTMLButtonElement>(kind === "image" ? '[aria-label="移除cover.png"]' : '[aria-label="移除motion.mp4"]');
    assert.ok(removeReference);
    await act(async () => removeReference.click());
    assert.equal(host.contains(removeReference), false);
    if (kind === "image") {
        assert.match(host.textContent || "", /请在描述中删除或替换【已移除图片1】/);
        assert.equal(host.querySelector<HTMLButtonElement>(".wb-submit")?.disabled, true);
        await act(async () => setPrompt!("图片草稿"));
    }

    assert.equal(appQueryClient.getQueryState(queryKey)?.isInvalidated, true);
    const refreshed = await readLibrary();
    const uploaded = refreshed.assets.filter((asset) => !before.assets.some((previous) => previous.id === asset.id));
    assert.deepEqual(
        uploaded.map((asset) => [asset.kind, asset.title]).sort(),
        kind === "image"
            ? [["image", "cover.png"]]
            : [
                  ["audio", "voice"],
                  ["video", "motion.mp4"],
              ],
    );
    for (const asset of uploaded) {
        assert.ok(asset.kind === "image" || asset.kind === "video" || asset.kind === "audio");
        const url = asset.kind === "image" ? asset.data.dataUrl : asset.data.url;
        assert.match(asset.data.storageKey || "", /^resource:uploaded-/);
        assert.equal(url, resourceFileUrl(asset.data.storageKey!.slice("resource:".length)));
    }
}

async function checkTemplates(host: HTMLElement, kind: WorkbenchKind) {
    assert.ok(host.querySelector<HTMLButtonElement>(".wb-submit")?.disabled);
    assert.doesNotMatch(host.textContent || "", /写一句描述即可生成/);
    const summary = () => host.querySelector<HTMLElement>(".wb-inspiration summary");
    const more = summary();
    assert.ok(more);
    assert.equal(more.textContent, kind === "image" ? "试试图片模板" : "试试视频模板");
    assert.equal(more.parentElement?.hasAttribute("open"), false);
    await act(async () => more.click());
    const cards = () => Array.from(host.querySelectorAll<HTMLButtonElement>(".wb-quick-template"));
    const names = () => cards().map((card) => card.querySelector("strong")?.textContent);
    const checkBatch = (batch: ReturnType<typeof names>) => {
        assert.equal(new Set(batch).size, 3);
        assert.ok(batch.every((name) => name?.startsWith(`${kind} 模板 `) && name !== `${kind} 模板 0`));
    };

    const initial = names();
    checkBatch(initial);
    const refresh = Array.from(host.querySelectorAll(".wb-quick-templates-head button")).find((button) => button.textContent?.trim() === "换一批");
    assert.ok(refresh);
    await act(async () => refresh.click());
    const changed = names();
    checkBatch(changed);
    assert.equal(changed.filter((name) => initial.includes(name)).length, kind === "image" ? 2 : 0);

    await act(async () => cards()[0]!.click());
    assert.equal(host.querySelector(".wb-active-scene-name")?.textContent, changed[0]);
    assert.equal(summary(), null);
    await act(async () => host.querySelector<HTMLButtonElement>(".wb-active-scene-clear")!.click());
    assert.deepEqual(names(), changed);
    await act(async () => summary()!.click());
    const all = Array.from(host.querySelectorAll(".wb-quick-templates-head button")).find((button) => button.textContent?.trim() === "全部模板");
    assert.ok(all);
    await act(async () => all.click());
    const results = host.querySelector<HTMLElement>(".wb-library.is-embedded .wb-library-main")!;
    const scenes = Array.from(host.querySelectorAll<HTMLButtonElement>(".wb-rail-item")).find((button) => button.textContent?.includes("做场景"));
    assert.ok(results && scenes);
    results.scrollTop = 140;
    await act(async () => scenes.click());
    assert.equal(results.scrollTop, 0);
    results.scrollTop = 80;
    await act(async () => host.querySelector<HTMLButtonElement>(".wb-queue-collapse")!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="展开任务队列"]')!.click());
    assert.equal(host.querySelector(".wb-library-main"), results);
    assert.equal(results.scrollTop, 80);
    assert.equal(scenes.getAttribute("aria-pressed"), "true");
    const library = Array.from(results.querySelectorAll<HTMLButtonElement>(".wb-scene-card"));
    const selected = library.find((card) => card.querySelector("strong")?.textContent === `${kind} 模板 1`);
    assert.ok(selected);
    await act(async () => selected.click());
    assert.equal(host.querySelector(".wb-active-scene-name")?.textContent, `${kind} 模板 1`);
    await act(async () => host.querySelector<HTMLButtonElement>(".wb-active-scene-clear")!.click());
    assert.ok(host.querySelector(kind === "image" ? '[aria-label="图片创作步骤"]' : '[aria-label="视频创作步骤"]'));
    if (kind === "video") {
        const switchTab = async (label: string) => {
            const tab = Array.from(host.querySelectorAll<HTMLButtonElement>(".wb-stage-head button")).find((button) => button.textContent === label);
            assert.ok(tab);
            await act(async () => tab.click());
        };
        await switchTab("模板");
        assert.ok(host.querySelector(".wb-library.is-embedded .wb-scene-card"));
        await switchTab("预览");
        assert.ok(summary());
    }
}

async function checkHistoryDeletion(host: HTMLElement, kind: WorkbenchKind) {
    const now = new Date().toISOString();
    const task = { type: `canvas_${kind}`, attempts: 0, createdAt: now, updatedAt: now };
    history[kind] = [
        { ...task, id: "finished-1", prompt: "完成的测试作品", status: "succeeded", previewUrl: "/preview", clientContext: { batchId: "finished-batch", batchIndex: 0, batchCount: 2 } },
        { ...task, id: "finished-2", prompt: "完成的测试作品", status: "failed", clientContext: { batchId: "finished-batch", batchIndex: 1, batchCount: 2 } },
        { ...task, id: "running-1", prompt: "生成中的测试作品", status: "running" },
    ];
    const refresh = () => host.querySelector<HTMLButtonElement>('[aria-label="刷新作品记录"]')!;
    const row = (title: string) => Array.from(host.querySelectorAll(".wb-queue-item")).find((item) => item.textContent?.includes(title));
    assert.equal(host.querySelector(".wb-shell")?.getAttribute("data-queue-collapsed"), "false");
    await act(async () => host.querySelector<HTMLButtonElement>(".wb-queue-collapse")!.click());
    await act(async () => refresh().click());
    assert.ok(host.querySelectorAll(".wb-queue-rail-thumb").length >= 2);
    assert.ok(host.querySelector('.wb-queue-rail-thumb[aria-label*="完成的测试作品"]'));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="展开任务队列"]')!.click());
    assert.equal(host.querySelector(".wb-shell")?.getAttribute("data-queue-collapsed"), "false");
    const completed = row("完成的测试作品")!;
    assert.ok(completed);
    const remove = completed.querySelector<HTMLButtonElement>('[aria-label="删除记录"]')!;
    assert.ok(remove);
    assert.ok(row("生成中的测试作品"));
    assert.equal(row("生成中的测试作品")?.querySelector('[aria-label="删除记录"]'), null);
    await act(async () => completed.querySelector<HTMLButtonElement>('[aria-label="收藏"]')!.click());

    const before = deleteRequests;
    await act(async () => remove.click());
    assert.ok(confirmation);
    assert.equal(deleteRequests, before, "opening the confirmation must not delete the record");
    assert.ok(row("完成的测试作品"));
    assert.ok(completed.querySelector('[aria-label="取消收藏"]'));

    failDeletion = true;
    await act(async () => confirmation!.onOk());
    failDeletion = false;
    assert.ok(row("完成的测试作品"));
    assert.equal(errors.pop(), "模拟删除失败");

    deferHistoryLoad = true;
    await act(async () => refresh().click());
    assert.ok(deliverHistory);
    await act(async () => remove.click());
    await act(async () => confirmation!.onOk());
    assert.equal(deleteRequests, before + 2);
    assert.equal(row("完成的测试作品"), undefined);
    await act(async () => deliverHistory!());
    assert.equal(row("完成的测试作品"), undefined, "a history response started before deletion must not restore the record");
    await act(async () => refresh().click());
    assert.equal(row("完成的测试作品"), undefined);
    assert.ok(row("生成中的测试作品"));
    assert.equal(dom.localStorage.getItem(`yingce:workbench:v1:${uploadUser}:favorites:${kind}`), "[]");
    await act(async () => host.querySelector<HTMLButtonElement>(".wb-queue-collapse")!.click());
    assert.equal(host.querySelector(".wb-shell")?.getAttribute("data-queue-collapsed"), "true");
    dom.localStorage.removeItem(`yingce:workbench:v1:${uploadUser}:queue-collapsed`);
}

async function checkLegacyVideoRetry(host: HTMLElement) {
    const now = new Date().toISOString();
    const prompt = "旧首帧作品";
    history.video = [
        {
            id: "legacy-keyframe",
            type: "canvas_video",
            model: "model",
            operation: "image_to_video",
            status: "failed",
            prompt,
            attempts: 1,
            createdAt: now,
            updatedAt: now,
            inputJson: JSON.stringify({ workbench: { kind: "video", parameters: { ratio: "9:16" }, references: [{ kind: "image", resourceId: "legacy-image", role: "first_frame" }] } }),
        },
    ];
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="刷新作品记录"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(`.wb-queue-rail-thumb[aria-label="${prompt}"]`)!.click());
    const retry = Array.from(host.querySelectorAll(".wb-stage-state-actions button")).find((button) => button.textContent?.trim() === "重新生成") as HTMLButtonElement | undefined;
    assert.ok(retry);
    resolveHandoff = undefined;
    confirmation = undefined;
    await act(async () => retry.click());
    assert.ok(confirmation);
    await act(async () => {
        void confirmation!.onOk();
    });
    assert.equal(legacyRetryRequests, 0);
    assert.ok(resolveHandoff);
    await act(async () => resolveHandoff!("https://example.com/legacy.png"));
    assert.ok(host.querySelector('.wb-ref-strip img[alt="图片1"]'));
    await act(async () => submit!());
    const request = requests.pop();
    assert.equal(request?.operation, "image_to_video");
    assert.deepEqual(request?.references, [{ kind: "image", resourceId: "legacy-image", role: "reference" }]);
    assert.equal(request?.parameters?.ratio, "9:16");
}

setActiveUserScope(uploadUser);
useUserStore.setState({
    user: { id: uploadUser, username: uploadUser, displayName: uploadUser, role: "user", status: "active" },
    features: { ...useUserStore.getState().features, creditsEnabled: true },
});
await initializeRemoteUserDataSession(uploadUser);
try {
    for (const { supportedAudio, handoff, custom, durationKind } of [
        { supportedAudio: false, durationKind: "enum" },
        { supportedAudio: true, handoff: "/toolbox/video?ref=pet", durationKind: "range" },
        { supportedAudio: false, handoff: "/toolbox/video?ref=product&context=commerce", durationKind: "fixed" },
        { supportedAudio: true, handoff: "/toolbox/video?ref=pet", custom: true, durationKind: "range" },
    ] satisfies Array<{ supportedAudio: boolean; handoff?: string; custom?: boolean; durationKind: "range" | "enum" | "fixed" }>) {
        const protocol = "newapi-channel-2";
        const capability = defaultModelCapabilityConfig(protocol);
        capability.video!.duration = durationKind === "range" ? { selection: "range", min: 3, max: 16, step: 2, default: 5 } : { selection: "enum", values: durationKind === "fixed" ? [5] : [10, 5, 7, 7], default: 5 };
        capability.video!.ratios = ["16:9", "9:16"];
        capability.video!.defaultRatio = "16:9";
        capability.video!.resolutions = ["720p"];
        capability.video!.defaultResolution = "720p";
        capability.video!.generateAudio = { supported: supportedAudio, default: false };
        capability.video!.watermark = { supported: false, default: false };
        capability.video!.operations = ["text_to_video", "image_to_video", "reference_to_video"];
        config = {
            ...stores.defaultConfig,
            videoGenerateAudio: "true",
            videoWatermark: "true",
            model: "test::model",
            videoModel: "test::model",
            channels: [
                stores.createModelChannel({
                    id: "test",
                    scope: custom ? "user" : "system",
                    baseUrl: "/api",
                    apiKey: "fixture-only",
                    models: ["model"],
                    modelCosts: [{ model: "model", capability: "video", protocol, capabilityConfig: capability, billingMode: "fixed_request", unitPriceMicrocredits: 0 }],
                }),
            ],
        };
        useCreationPreferencesStore.setState({ hydrated: true, preferences: { video: { seconds: "30", ratio: handoff ? "9:16" : "21:9", videoQuality: "2K" } } });
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        try {
            await act(async () =>
                root.render(
                    <MemoryRouter initialEntries={[handoff || "/toolbox/video"]}>
                        <WorkbenchPage kind="video" />
                    </MemoryRouter>,
                ),
            );
            assert.ok(setPrompt);
            assert.ok(submit);
            assert.match(host.textContent || "", /任务队列/);
            assert.doesNotMatch(host.textContent || "", /添加首帧|添加尾帧/);
            assert.ok(host.querySelector('[aria-label="添加参考素材"]'));
            assert.match(host.textContent || "", handoff?.includes("commerce") ? /展示商品细节/ : /智能编导/);
            if (!handoff) await checkTemplates(host, "video");
            await act(async () => setPrompt!("测试提示词"));
            assert.equal(host.querySelector(".wb-inspiration"), null);
            await checkDurationSlider(host, durationKind);
            if (handoff) {
                assert.ok(resolveHandoff);
                const previousCount = requests.length + customRequests.length;
                await act(async () => submit!());
                assert.equal(requests.length + customRequests.length, previousCount, "a pending handoff must not submit a text-only task");
                await act(async () => resolveHandoff!("https://example.com/photo.png"));
                assert.ok(host.querySelector(handoff.includes("commerce") ? 'img[alt="商品图"]' : 'img[alt="参考图"]'));
                assert.match(host.textContent || "", /想让画面怎么动/);
            }
            await act(async () => submit!());
            if (custom) {
                const request = customRequests.pop();
                assert.equal(request?.operation, "image_to_video");
                const input = request?.input;
                assert.equal(input?.metadata?.videoEditOperation, "image_to_video");
                assert.equal(input?.metadata?.videoStartFrameNodeId, undefined);
                assert.equal(input?.metadata?.videoEndFrameNodeId, undefined);
                assert.equal(input?.referenceImages?.[0]?.role, "reference");
                assert.equal(input?.config?.size, "9:16");
                continue;
            }
            const request = requests.pop();
            assert.ok(request, errors.join(";"));
            const expected = { seconds: durationKind === "enum" ? 7 : 5, ratio: handoff ? "9:16" : "16:9", resolution: "720p" };
            assert.equal(request.parameters.seconds, expected.seconds);
            assert.equal(request.parameters.ratio, expected.ratio);
            assert.equal(request.parameters.resolution, expected.resolution);
            assert.equal(request.parameters.generateAudio, supportedAudio ? true : undefined);
            assert.equal(request.parameters.watermark, undefined);
            const mode = handoff ? "image_to_video" : "text_to_video";
            assert.equal(request.operation, mode);
            if (handoff) assert.equal(request.references?.[0]?.role, "reference");
            const quote = quotes.at(-1)!;
            assert.ok(quote);
            assert.equal(quote.intent.operation, mode);
            assert.equal(quote.intent.options.videoSeconds, expected.seconds);
            assert.equal(quote.intent.options.size, expected.ratio);
            assert.equal(quote.intent.options.vquality, expected.resolution);
            assert.equal(quote.intent.options.videoGenerateAudio, supportedAudio ? true : undefined);
            if (!handoff) {
                await checkUploadLibrary(host, "video");
                await checkHistoryDeletion(host, "video");
                await checkLegacyVideoRetry(host);
            }
        } finally {
            await act(async () => root.unmount());
            host.remove();
        }
    }
    config = {
        ...stores.defaultConfig,
        model: "test::image-model",
        imageModel: "test::image-model",
        channels: [
            stores.createModelChannel({
                id: "test",
                scope: "system",
                baseUrl: "/api",
                apiKey: "fixture-only",
                models: ["image-model"],
                modelCosts: [{ model: "image-model", capability: "image", protocol: "openai", billingMode: "fixed_request", unitPriceMicrocredits: 0 }],
            }),
        ],
    };
    useCreationPreferencesStore.setState({ hydrated: true, preferences: { image: { count: "4" } } });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(
                <MemoryRouter initialEntries={["/toolbox/image"]}>
                    <ImageWorkbenchRoute />
                </MemoryRouter>,
            ),
        );
        assert.match(host.textContent || "", /你想画什么/);
        assert.ok(host.querySelector('[aria-label="图片创作步骤"]'));
        assert.ok(host.querySelector('[aria-label="任务队列"]'));
        assert.ok(host.querySelector('[aria-label="添加商品"]'));
        assert.ok(host.querySelector('[aria-label="添加模特"]'));
        assert.ok(host.querySelector('[aria-label="添加场景"]'));
        assert.equal(host.querySelector('[aria-label="添加声音"]'), null);
        assert.match(host.querySelector(".wb-capsule-spec")?.textContent || "", /图片设置.*1 张/);
        assert.equal(host.querySelector(".wb-guide-steps [aria-current] strong")?.textContent, "添加参考图");
        assert.match(host.querySelector(".wb-guide-assist")?.textContent || "", /帮我写描述/);
        await checkTemplates(host, "image");
        const example = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "做读书会封面");
        assert.ok(example);
        await act(async () => example.click());
        assert.equal(host.querySelector(".wb-guide-steps [aria-current] strong")?.textContent, "生成设置");
        assert.match(host.querySelector(".wb-guide-summary")?.textContent || "", /读书会封面/);
        assert.equal(host.querySelector<HTMLButtonElement>(".wb-submit")?.disabled, false);
        await act(async () => submit!());
        const request = requests.pop();
        assert.ok(request, errors.join(";"));
        assert.match(request.prompt || "", /读书会封面/);
        assert.equal(request.parameters.count, 1);
        assert.deepEqual(request.references, []);
        await checkUploadLibrary(host, "image");
        await checkHistoryDeletion(host, "image");
        const videoKey = "workbench-video-draft-v1";
        storedData.set(videoKey, "video-unchanged");
        await act(async () => root.render(null));
        await act(async () =>
            root.render(
                <MemoryRouter initialEntries={["/toolbox/image"]}>
                    <ImageWorkbenchRoute />
                </MemoryRouter>,
            ),
        );
        assert.match(host.querySelector(".wb-guide-summary")?.textContent || "", /图片草稿/);
        await act(async () => host.querySelector<HTMLButtonElement>(".wb-new-btn")!.click());
        assert.match(host.querySelector(".wb-guide-summary")?.textContent || "", /图片草稿/);
        assert.ok(confirmation);
        await act(async () => confirmation!.onOk());
        assert.equal(host.querySelector(".wb-guide-summary"), null);
        assert.equal(storedData.has("workbench-image-draft-v1"), false);
        assert.equal(storedData.get(videoKey), "video-unchanged");
        await act(async () => root.render(null));
        storedData.set("workbench-image-draft-v1", JSON.stringify({ kind: "image", prompt: "竖版封面", references: [], ratio: "1728x2304", quality: "auto", imageResolution: "auto", count: 2 }));
        await act(async () =>
            root.render(
                <MemoryRouter initialEntries={["/toolbox/image"]}>
                    <ImageWorkbenchRoute />
                </MemoryRouter>,
            ),
        );
        for (const selector of [".wb-capsule-spec", ".wb-guide-steps"]) {
            assert.match(host.querySelector(selector)?.textContent || "", /3:4 · 2K · 2 张/);
        }
        assert.match(host.querySelector(".wb-submit")?.textContent || "", /立即生成 2 张/);
        await act(async () => submit!());
        const restored = requests.pop();
        assert.equal(restored?.parameters.size, "1728x2304");
        assert.equal(restored?.parameters.count, 2);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
    console.log("workbench submission: passed");
} finally {
    resetRemoteUserDataSync();
    appQueryClient.clear();
    dom.happyDOM.abort();
}
