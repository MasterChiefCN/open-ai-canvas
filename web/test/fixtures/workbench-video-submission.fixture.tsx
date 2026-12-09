import assert from "node:assert/strict";
import { mock } from "bun:test";
import { Window } from "happy-dom";
import type { AiConfig } from "../../src/stores/use-config-store";
import type { ModelQuoteRequest } from "../../src/services/api/logical-models";
import type { GenerationTask } from "../../src/services/api/task-center";
import type { WorkbenchKind, WorkbenchTool } from "../../src/services/api/workbench";
const dom = new Window({ url: "http://localhost/" });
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
const storage = { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };
mock.module("@/lib/localforage-storage", () => ({ localForageStorage: storage, localForageStorageForScope: () => storage }));
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const antd = await import("antd");
const errors: string[] = [];
let confirmation: { onOk(): Promise<void> } | undefined;
const app = {
    message: { error: (v: string) => errors.push(v), warning: (v: string) => errors.push(v), success() {} },
    modal: { confirm: (options: NonNullable<typeof confirmation>) => (confirmation = options) },
};
mock.module("antd", () => ({ ...antd, App: { useApp: () => app } }));
const stores = await import("../../src/stores/use-config-store");
let config: AiConfig;
mock.module("@/stores/use-config-store", () => ({ ...stores, useEffectiveConfig: () => config }));
const api = await import("../../src/services/api/workbench");
const requests: Parameters<typeof api.createWorkbenchTask>[0][] = [];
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
const { defaultModelCapabilityConfig } = await import("../../src/lib/model-capabilities");
const { WorkbenchPage } = await import("../../src/pages/workbench/image-workbench-page");

async function checkQuickTemplates(host: HTMLElement, kind: WorkbenchKind) {
    const cards = () => Array.from(host.querySelectorAll<HTMLButtonElement>(".wb-quick-template"));
    const names = () => cards().map((card) => card.querySelector("strong")?.textContent);
    const checkBatch = (batch: ReturnType<typeof names>) => {
        assert.equal(new Set(batch).size, 3);
        assert.ok(batch.every((name) => name?.startsWith(`${kind} 模板 `) && name !== `${kind} 模板 0`));
    };

    assert.ok(host.querySelector<HTMLButtonElement>(".wb-submit")?.disabled);
    assert.doesNotMatch(host.textContent || "", /写一句描述即可生成/);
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
    await act(async () => host.querySelector<HTMLButtonElement>(".wb-active-scene-clear")!.click());
    assert.deepEqual(names(), changed);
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
    assert.equal(host.querySelector(".wb-shell")?.getAttribute("data-queue-collapsed"), "true");
    await act(async () => refresh().click());
    assert.ok(host.querySelectorAll(".wb-queue-rail-thumb").length >= 2);
    assert.ok(host.querySelector('.wb-queue-rail-thumb[aria-label*="完成的测试作品"]'));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="展开我的作品"]')!.click());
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
    assert.equal(dom.localStorage.getItem(`yingce:workbench:v1:guest:favorites:${kind}`), "[]");
    await act(async () => host.querySelector<HTMLButtonElement>(".wb-queue-collapse")!.click());
    assert.equal(host.querySelector(".wb-shell")?.getAttribute("data-queue-collapsed"), "true");
    dom.localStorage.removeItem("yingce:workbench:v1:guest:queue-collapsed");
}

useUserStore.setState({ features: { ...useUserStore.getState().features, creditsEnabled: true } });
try {
    for (const { supportedAudio, handoff, frameRole } of [
        { supportedAudio: false },
        { supportedAudio: true, handoff: "/toolbox/video?ref=pet", frameRole: "first_frame" },
        { supportedAudio: false, handoff: "/toolbox/video?ref=product&context=commerce", frameRole: "reference" },
    ]) {
        const protocol = "newapi-channel-2";
        const capability = defaultModelCapabilityConfig(protocol);
        capability.video!.duration = { selection: "enum", values: [5, 10], default: 5 };
        capability.video!.ratios = ["16:9"];
        capability.video!.defaultRatio = "16:9";
        capability.video!.resolutions = ["720p"];
        capability.video!.defaultResolution = "720p";
        capability.video!.generateAudio = { supported: supportedAudio, default: false };
        capability.video!.watermark = { supported: false, default: false };
        if (frameRole === "reference") capability.video!.operations = ["text_to_video", "reference_to_video"];
        config = {
            ...stores.defaultConfig,
            videoGenerateAudio: "true",
            videoWatermark: "true",
            model: "test::model",
            videoModel: "test::model",
            channels: [
                stores.createModelChannel({
                    id: "test",
                    scope: "system",
                    baseUrl: "/api",
                    apiKey: "fixture-only",
                    models: ["model"],
                    modelCosts: [{ model: "model", capability: "video", protocol, capabilityConfig: capability, billingMode: "fixed_request", unitPriceMicrocredits: 0 }],
                }),
            ],
        };
        useCreationPreferencesStore.setState({ hydrated: true, preferences: { video: { seconds: "30", ratio: "21:9", videoQuality: "2K" } } });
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
            assert.match(host.textContent || "", /我的作品/);
            assert.match(host.textContent || "", handoff?.includes("commerce") ? /展示商品细节/ : /猫咪眨眼/);
            if (!handoff) await checkQuickTemplates(host, "video");
            await act(async () => setPrompt!("测试提示词"));
            if (handoff) {
                assert.ok(resolveHandoff);
                const previousCount = requests.length;
                await act(async () => submit!());
                assert.equal(requests.length, previousCount, "a pending handoff must not submit a text-only task");
                await act(async () => resolveHandoff!("https://example.com/photo.png"));
                assert.ok(host.querySelector(frameRole === "first_frame" ? 'img[alt="参考图"]' : 'img[alt="商品图"]'));
                assert.match(host.textContent || "", /想让画面怎么动/);
            }
            await act(async () => submit!());
            const request = requests.pop();
            assert.ok(request, errors.join(";"));
            const expected = { seconds: 5, ratio: "16:9", resolution: "720p" };
            assert.equal(request.parameters.seconds, expected.seconds);
            assert.equal(request.parameters.ratio, expected.ratio);
            assert.equal(request.parameters.resolution, expected.resolution);
            assert.equal(request.parameters.generateAudio, supportedAudio ? true : undefined);
            assert.equal(request.parameters.watermark, undefined);
            if (frameRole) assert.equal(request.references?.[0]?.role, frameRole);
            const quote = quotes.at(-1)!;
            assert.ok(quote);
            assert.equal(quote.intent.options.videoSeconds, expected.seconds);
            assert.equal(quote.intent.options.size, expected.ratio);
            assert.equal(quote.intent.options.vquality, expected.resolution);
            assert.equal(quote.intent.options.videoGenerateAudio, supportedAudio ? true : undefined);
            if (!handoff) await checkHistoryDeletion(host, "video");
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
                    <WorkbenchPage kind="image" />
                </MemoryRouter>,
            ),
        );
        assert.match(host.textContent || "", /你想画什么/);
        await checkQuickTemplates(host, "image");
        const example = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "做读书会封面");
        assert.ok(example);
        await act(async () => example.click());
        assert.equal(host.querySelector<HTMLButtonElement>(".wb-submit")?.disabled, false);
        await act(async () => submit!());
        const request = requests.pop();
        assert.ok(request, errors.join(";"));
        assert.match(request.prompt || "", /读书会封面/);
        assert.equal(request.parameters.count, 1);
        assert.deepEqual(request.references, []);
        await checkHistoryDeletion(host, "image");
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
    console.log("workbench submission: passed");
} finally {
    dom.happyDOM.abort();
}
