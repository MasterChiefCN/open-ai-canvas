import { App, Button, Spin } from "antd";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { WorkspacePage } from "@/components/layout/workspace-page";
import { SegmentedControl } from "@/components/ui/base/segmented-control/segmented-control";
import { AppModal } from "@/components/ui/product/app-modal/app-modal";
import { getResource, resourceFileUrl, resourceStorageKey, uploadResourceFile, type RemoteResource } from "@/services/api/resources";
import { queryGenerationTask, type GenerationTask } from "@/services/api/task-center";
import {
    loadVideoTools,
    quoteVideo,
    submitVideo,
    videoToolHistory,
    videoTools,
    type Region,
    type ToolSetting,
    type VideoQuote,
    type VideoToolInput,
    type VideoToolOperation,
    type VideoToolSettings,
} from "@/services/api/video-tools";
import { resolveWorkbenchResourceURL } from "@/services/api/workbench";
import { downloadBrowserMedia } from "@/services/browser-download";
import { flushAssetStorePersistence, useAssetStore } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { VideoProcessingEditor, type VideoSourceState } from "./video-processing-editor";
import {
    VIDEO_TOOL_META,
    defaultResolution,
    formatCredits,
    initialBoxes,
    isFpsDisabled,
    nextWatermarkBox,
    sceneLabel,
    shouldConfirmBeforeSubmit,
    videoToolInputKey,
    videoToolPricingKey,
} from "./video-processing-helpers";
import { VideoProcessingQueue } from "./video-processing-queue";
import { VideoProcessingStage, type VideoOutputMedia } from "./video-processing-stage";
import { WorkbenchAssetPicker } from "./workbench-asset-picker";
import { isActiveWorkbenchTask, parseWorkbenchInput, workbenchTaskOutputs } from "./workbench-batches";
import { loadQueueCollapsed, saveQueueCollapsed } from "./workbench-storage";
import "./workbench.css";
import "./workbench-composer.css";
import "./workbench-stage.css";
import "./video-processing.css";

type Confirmation = { input: VideoToolInput; quote: VideoQuote };
type LiveQuoteState = { quote: VideoQuote; inputKey: string; pricingKey: string };
type MobileTab = "compose" | "stage" | "queue";

async function saveAsset(resource: RemoteResource, title: string) {
    const storageKey = resourceStorageKey(resource.id);
    const store = useAssetStore.getState();
    if (store.assets.some((asset) => asset.kind === "video" && asset.data.storageKey === storageKey)) return;
    store.addAsset({
        title,
        tags: [],
        category: "other",
        status: "confirmed",
        source: "视频处理",
        kind: "video",
        coverUrl: "",
        data: {
            storageKey,
            url: resourceFileUrl(resource.id),
            width: resource.width || 0,
            height: resource.height || 0,
            bytes: resource.size,
            mimeType: resource.mimeType,
            durationMs: resource.durationMs,
        },
    });
    await flushAssetStorePersistence();
}

export default function VideoProcessingPage({ operation }: { operation: VideoToolOperation }) {
    const userId = useUserStore((state) => state.user?.id);
    const [settings, setSettings] = useState<Partial<VideoToolSettings>>();
    const [error, setError] = useState("");
    useEffect(() => {
        const ctl = new AbortController();
        void loadVideoTools(ctl.signal)
            .then(setSettings)
            .catch((e) => {
                if (!ctl.signal.aborted) setError(e.message);
            });
        return () => ctl.abort();
    }, [userId]);

    const tool = settings?.[operation];
    if (!tool || !settings || !userId) {
        return (
            <div className="grid h-full place-items-center p-8">
                <div className="grid gap-4 text-center">
                    {error || (settings ? "当前工具未开放或账号没有使用权限" : <Spin />)}
                    <Link to="/create">返回首页</Link>
                </div>
            </div>
        );
    }

    return <VideoWorkspace key={userId + operation} userId={userId} operation={operation} tool={tool} />;
}

function VideoWorkspace({ operation, tool, userId }: { operation: VideoToolOperation; tool: ToolSetting; userId: string }) {
    const { message } = App.useApp();
    const enhance = operation === "enhance";
    const limit = tool.maxRegions || 0;
    const title = videoTools.find((t) => t.operation === operation)!.title;
    const file = useRef<HTMLInputElement>(null);

    const [mobileTab, setMobileTab] = useState<MobileTab>("compose");
    const [queueCollapsed, setQueueCollapsed] = useState(() => loadQueueCollapsed(userId) ?? false);
    const [source, setSource] = useState<VideoSourceState>();
    const [spec, setSpec] = useState({ w: 0, h: 0, seconds: 0 });
    const [sourceFps, setSourceFps] = useState<number>();
    const [boxes, setBoxes] = useState<Region[]>(() => initialBoxes(operation));
    const [activeBox, setActiveBox] = useState(0);
    const [version, setVersion] = useState<"standard" | "pro">(tool.defaultVersion || "standard");
    const [scene, setScene] = useState("aigc");
    const [resolution, setResolution] = useState("1080p");
    const [fps, setFPS] = useState(0);
    const [picker, setPicker] = useState(false);
    const [busy, setBusy] = useState("");
    const [submitting, setSubmitting] = useState(false);

    const [liveQuote, setLiveQuote] = useState<LiveQuoteState>();
    const [quoting, setQuoting] = useState(false);
    const [quoteError, setQuoteError] = useState("");
    const [acknowledgedResizeResourceId, setAcknowledgedResizeResourceId] = useState("");
    const [confirmation, setConfirmation] = useState<Confirmation>();
    const [expired, setExpired] = useState(false);

    const [history, setHistory] = useState<GenerationTask[]>([]);
    const [historyError, setHistoryError] = useState("");
    const [current, setCurrent] = useState<GenerationTask>();
    const [output, setOutput] = useState<VideoOutputMedia>();
    const [outputSize, setOutputSize] = useState("");
    const [outputError, setOutputError] = useState("");
    const [refresh, setRefresh] = useState(0);

    const session = useRef<AbortController | null>(null);
    const submitted = useRef(false);
    const restoreResolution = useRef("");
    const selecting = useRef(0);
    const quoteSeq = useRef(0);

    const shortEdge = Math.min(spec.w, spec.h);
    const overLimit = spec.seconds > tool.maxSeconds;
    const blocked = !source || !shortEdge || (!enhance && !boxes.length);

    useEffect(() => {
        if (!confirmation) return;
        setExpired(false);
        const timer = setTimeout(() => setExpired(true), Math.max(0, confirmation.quote.expires * 1000 - Date.now()));
        return () => clearTimeout(timer);
    }, [confirmation]);

    useEffect(() => {
        const ctl = new AbortController();
        session.current = ctl;
        return () => {
            ctl.abort();
            selecting.current++;
        };
    }, []);

    useEffect(() => {
        const ctl = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function sync() {
            let delay = 15000;
            try {
                const items = await videoToolHistory(operation, ctl.signal);
                if (ctl.signal.aborted) return;
                setHistory(items);
                setHistoryError("");
                if (items.some(isActiveWorkbenchTask)) delay = 4000;
                setCurrent((prev) => {
                    if (!prev || !isActiveWorkbenchTask(prev)) return prev;
                    const found = items.find((task) => task.id === prev.id);
                    return found ? { ...prev, ...found } : prev;
                });
            } catch (e) {
                if (!ctl.signal.aborted) setHistoryError((e as Error).message);
            }
            if (!ctl.signal.aborted) timer = setTimeout(sync, delay);
        }
        void sync();
        return () => {
            clearTimeout(timer);
            ctl.abort();
        };
    }, [operation, refresh]);

    const taskId = current?.id;
    const taskStatus = current?.status;
    useEffect(() => {
        let alive = true;
        setOutput(undefined);
        setOutputSize("");
        setOutputError("");
        if (!taskId || taskStatus !== "succeeded") return;
        void (async () => {
            const detail = await queryGenerationTask(taskId);
            const media = workbenchTaskOutputs(detail, "video")[0];
            if (!media) throw new Error("成片尚未就绪，请稍后从任务队列重新打开");
            // 仅预览走兼容播放副本，下载、保存和计价都指向原始文件。
            const url = media.resourceId ? await resolveWorkbenchResourceURL(media.resourceId, "playback") : media.url;
            if (!url) throw new Error("暂时无法读取成片，请重新打开任务");
            if (alive) setOutput({ url, id: media.resourceId, storageKey: media.storageKey, width: media.width, height: media.height });
        })().catch((e) => {
            if (alive) setOutputError((e as Error).message);
        });
        return () => {
            alive = false;
        };
    }, [taskId, taskStatus, refresh]);

    function buildInput(): VideoToolInput | null {
        if (!source) return null;
        return {
            operation,
            resourceId: source.resourceId,
            ...(enhance ? { version, scene, resolution, fps } : { regions: boxes }),
        };
    }

    const currentInput = buildInput();
    const pricingKey = currentInput && !blocked && !overLimit ? videoToolPricingKey(currentInput) : "";

    useEffect(() => {
        if (!pricingKey || !currentInput) {
            setLiveQuote(undefined);
            setQuoting(false);
            setQuoteError("");
            return;
        }
        const seq = ++quoteSeq.current;
        setQuoting(true);
        setQuoteError("");
        const inputSnapshot = currentInput;
        const inputKey = videoToolInputKey(inputSnapshot);
        const timer = setTimeout(() => {
            void quoteVideo(inputSnapshot)
                .then((quote) => {
                    if (seq !== quoteSeq.current || session.current?.signal.aborted) return;
                    setLiveQuote({ quote, inputKey, pricingKey });
                    setSourceFps(quote.fps || undefined);
                    if (enhance && inputSnapshot.fps && isFpsDisabled(inputSnapshot.fps, quote.fps)) {
                        setFPS(0);
                    }
                    setQuoteError("");
                })
                .catch((e) => {
                    if (seq !== quoteSeq.current || session.current?.signal.aborted) return;
                    setLiveQuote(undefined);
                    setQuoteError((e as Error).message || "暂时无法核算积分");
                })
                .finally(() => {
                    if (seq === quoteSeq.current && !session.current?.signal.aborted) setQuoting(false);
                });
        }, 450);
        return () => clearTimeout(timer);
        // 刻意仅监听 pricingKey，确保拖动字幕/水印选框不会触发高频 /quote 限流
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pricingKey]);

    function resetDraft(preservePreview = false) {
        selecting.current++;
        quoteSeq.current++;
        setSource(undefined);
        setSpec({ w: 0, h: 0, seconds: 0 });
        setSourceFps(undefined);
        setLiveQuote(undefined);
        setQuoting(false);
        setQuoteError("");
        setAcknowledgedResizeResourceId("");
        setConfirmation(undefined);
        if (!preservePreview) setCurrent(undefined);
        setBoxes(initialBoxes(operation));
        setActiveBox(0);
        setVersion(tool.defaultVersion || "standard");
        setScene("aigc");
        setFPS(0);
        setResolution("1080p");
        restoreResolution.current = "";
    }

    async function choose(id: string, name: string, snapshot?: VideoToolInput, task?: GenerationTask) {
        const token = ++selecting.current;
        const [url, resource] = await Promise.all([resolveWorkbenchResourceURL(id, "playback"), getResource(id)]);
        if (token !== selecting.current) return;
        if (!url) throw new Error("无法读取视频，请更换素材");
        resetDraft(Boolean(task));
        setSource({ selection: token, url, name, resourceId: id, bytes: resource.size, width: resource.width, height: resource.height });
        if (snapshot) {
            const restored = (snapshot.regions || []).slice(0, limit);
            setBoxes(restored.length ? restored : initialBoxes(operation));
            if (restored.length !== (snapshot.regions || []).length) message.warning("选框上限已调整，请重新核对区域");
            setFPS(snapshot.fps && tool.fps?.includes(snapshot.fps) ? snapshot.fps : 0);
            setScene(snapshot.scene || "aigc");
            if (snapshot.version && tool[snapshot.version].enabled) setVersion(snapshot.version);
            restoreResolution.current = snapshot.resolution || "";
            if (task) setCurrent(task);
        }
    }

    async function perform(label: string, action: () => Promise<void>) {
        setBusy(label);
        try {
            await action();
        } catch (e) {
            if (!session.current?.signal.aborted) message.error((e as Error).message || "操作失败");
        } finally {
            setBusy("");
        }
    }

    function upload(files: FileList | null) {
        const item = files?.[0];
        setPicker(false);
        if (!item) return;
        if (!/\.(mp4|mov|avi)$/i.test(item.name)) {
            message.warning("请上传 MP4、MOV 或 AVI 视频");
            return;
        }
        void perform("正在上传", async () => {
            const resource = await uploadResourceFile(item, "video", { fileName: item.name, expectedUserId: userId, signal: session.current?.signal }, (loaded, total) => {
                if (total) setBusy(`正在上传 ${Math.round((100 * loaded) / total)}%`);
            });
            if (session.current?.signal.aborted) return;
            await choose(resource.id, item.name);
            if (!session.current?.signal.aborted) await saveAsset(resource, item.name);
        });
    }

    function openTask(task: GenerationTask) {
        void perform("正在读取记录", async () => {
            const detail = await queryGenerationTask(task.id);
            setCurrent(detail);
            setRefresh((value) => value + 1);
            setMobileTab("stage");
        });
    }

    function reuseTask(task: GenerationTask) {
        void perform("正在载入参数", async () => {
            const detail = await queryGenerationTask(task.id);
            const snapshot = parseWorkbenchInput(detail.inputJson)?.metadata?.videoTool as VideoToolInput | undefined;
            if (snapshot?.operation === operation && snapshot.resourceId) {
                await choose(snapshot.resourceId, "历史原片", snapshot, detail);
                setMobileTab("compose");
                message.success("已载入原片与参数");
            } else {
                message.warning("该记录缺少可复用的原片参数");
            }
        });
    }

    async function dispatchSubmission(input: VideoToolInput, quoteToUse: VideoQuote) {
        const task = await submitVideo(input, quoteToUse);
        setCurrent(task);
        setConfirmation(undefined);
        setRefresh((value) => value + 1);
        setMobileTab("stage");
        message.success("已加入处理队列");
    }

    function handlePrimarySubmit() {
        const input = buildInput();
        if (!input || blocked || overLimit || submitted.current) return;
        submitted.current = true;
        setSubmitting(true);
        void perform("正在提交", async () => {
            try {
                const inputKey = videoToolInputKey(input);
                const cachedValid =
                    liveQuote &&
                    liveQuote.inputKey === inputKey &&
                    liveQuote.quote.expires * 1000 > Date.now() + 5000;
                const displayedCharge = liveQuote?.quote.maxChargeMicrocredits ?? null;
                const quoteToUse = cachedValid ? liveQuote.quote : await quoteVideo(input);
                if (!cachedValid) {
                    setLiveQuote({ quote: quoteToUse, inputKey, pricingKey: videoToolPricingKey(input) });
                    setSourceFps(quoteToUse.fps || undefined);
                }
                if (shouldConfirmBeforeSubmit(quoteToUse, displayedCharge, acknowledgedResizeResourceId === input.resourceId)) {
                    setConfirmation({ input, quote: quoteToUse });
                    return;
                }
                await dispatchSubmission(input, quoteToUse);
            } finally {
                submitted.current = false;
                setSubmitting(false);
            }
        });
    }

    function handleConfirmSubmit() {
        if (!confirmation || submitted.current) return;
        submitted.current = true;
        setSubmitting(true);
        void perform(expired ? "正在重新报价" : "正在提交", async () => {
            try {
                if (expired) {
                    const nextQuote = await quoteVideo(confirmation.input);
                    setConfirmation({ input: confirmation.input, quote: nextQuote });
                    setExpired(false);
                    setLiveQuote({
                        quote: nextQuote,
                        inputKey: videoToolInputKey(confirmation.input),
                        pricingKey: videoToolPricingKey(confirmation.input),
                    });
                    return;
                }
                if (confirmation.quote.resize) {
                    setAcknowledgedResizeResourceId(confirmation.input.resourceId);
                }
                await dispatchSubmission(confirmation.input, confirmation.quote);
            } finally {
                submitted.current = false;
                setSubmitting(false);
            }
        });
    }

    const q = confirmation?.quote;
    const selected = confirmation?.input;
    const meta = VIDEO_TOOL_META[operation];

    return (
        <WorkspacePage fluid scroll={false} className="wb-page">
            <div className="wb-shell vp-shell" data-mobile-tab={mobileTab} data-queue-collapsed={queueCollapsed ? "true" : "false"} inert={Boolean(busy && !submitting)} aria-busy={Boolean(busy)}>
                <div className="wb-mobile-tabs">
                    <SegmentedControl<MobileTab>
                        block
                        ariaLabel="切换编辑、预览与任务队列"
                        value={mobileTab}
                        onChange={setMobileTab}
                        options={[
                            { value: "compose", label: "编辑" },
                            { value: "stage", label: "预览" },
                            { value: "queue", label: "任务队列" },
                        ]}
                    />
                </div>

                <VideoProcessingEditor
                    operation={operation}
                    tool={tool}
                    source={source}
                    spec={spec}
                    sourceFps={sourceFps}
                    boxes={boxes}
                    activeBox={activeBox}
                    version={version}
                    resolution={resolution}
                    scene={scene}
                    fps={fps}
                    busy={busy}
                    submitting={submitting}
                    blocked={blocked}
                    overLimit={overLimit}
                    quoting={quoting}
                    liveQuote={liveQuote?.quote}
                    quoteError={quoteError}
                    onReset={() => resetDraft(false)}
                    onPickLocalFile={() => file.current?.click()}
                    onOpenPicker={() => setPicker(true)}
                    onDropFiles={upload}
                    onBoxesChange={setBoxes}
                    onActiveBoxChange={setActiveBox}
                    onAddBox={() => {
                        if (boxes.length >= limit) return;
                        setActiveBox(boxes.length);
                        setBoxes([...boxes, nextWatermarkBox(boxes.length)]);
                    }}
                    onRemoveBox={(index) => {
                        if (boxes.length <= 1) return;
                        const next = boxes.filter((_, i) => i !== index);
                        setBoxes(next);
                        setActiveBox(Math.max(0, Math.min(activeBox, next.length - 1)));
                    }}
                    onResetBoxes={() => {
                        setBoxes(initialBoxes(operation));
                        setActiveBox(0);
                    }}
                    onVideoSpec={(w, h, seconds) => {
                        const width = source?.width || w;
                        const height = source?.height || h;
                        setSpec({ w: width, h: height, seconds });
                        setResolution(restoreResolution.current || defaultResolution(tool, Math.min(width, height)));
                        restoreResolution.current = "";
                    }}
                    onVersionChange={setVersion}
                    onResolutionChange={setResolution}
                    onSceneChange={setScene}
                    onFpsChange={setFPS}
                    onSubmit={handlePrimarySubmit}
                />

                <VideoProcessingStage
                    operation={operation}
                    current={current}
                    output={output}
                    outputSize={outputSize}
                    outputError={outputError}
                    busy={busy}
                    onOutputMeta={setOutputSize}
                    onOutputError={setOutputError}
                    onRefresh={() => setRefresh((value) => value + 1)}
                    onDownload={() => {
                        if (!output || !current) return;
                        void perform("正在下载", () =>
                            downloadBrowserMedia({
                                fileName: `${title}-${current.id.slice(0, 8)}.mp4`,
                                storageKey: output.storageKey || (output.id ? resourceStorageKey(output.id) : undefined),
                                url: output.url,
                            }),
                        );
                    }}
                    onSaveAsset={() => {
                        if (!output?.id || !current) return;
                        void perform("正在保存", async () => {
                            await saveAsset(await getResource(output.id!), `${title} · ${current.id.slice(0, 8)}`);
                            message.success("已保存至我的资产");
                        });
                    }}
                    onReuseTask={reuseTask}
                    onBackToEdit={() => setMobileTab("compose")}
                />

                <VideoProcessingQueue
                    operation={operation}
                    history={history}
                    historyError={historyError}
                    selectedTaskId={current?.id}
                    collapsed={queueCollapsed}
                    busy={busy}
                    onToggleCollapse={() => {
                        const next = !queueCollapsed;
                        setQueueCollapsed(next);
                        saveQueueCollapsed(userId, next);
                    }}
                    onRefresh={() => setRefresh((value) => value + 1)}
                    onSelectTask={openTask}
                    onReuseTask={reuseTask}
                />
            </div>

            <input
                ref={file}
                type="file"
                accept=".mp4,.mov,.avi"
                hidden
                onChange={(e) => {
                    upload(e.target.files);
                    e.target.value = "";
                }}
            />

            {picker ? (
                <WorkbenchAssetPicker
                    open
                    accept={["video"]}
                    maxCount={1}
                    onClose={() => setPicker(false)}
                    onUploadFiles={upload}
                    onPick={(items) => {
                        setPicker(false);
                        if (items[0]) void perform("正在读取视频", () => choose(items[0].resourceId, items[0].name));
                    }}
                />
            ) : null}

            <AppModal
                title={`确认${meta.shortTitle}`}
                open={Boolean(q)}
                flush
                onCancel={() => {
                    if (!busy) setConfirmation(undefined);
                }}
                footer={[
                    <Button key="cancel" disabled={Boolean(busy)} onClick={() => setConfirmation(undefined)}>
                        返回调整
                    </Button>,
                    <Button key="submit" type="primary" loading={Boolean(busy)} disabled={!expired && Boolean(q?.billingMode) && Boolean(q && q.balanceMicrocredits < q.maxChargeMicrocredits)} onClick={handleConfirmSubmit}>
                        {expired ? "重新报价" : "确认提交"}
                    </Button>,
                ]}
            >
                {q ? (
                    <div className="vp-confirm-body">
                        <p>
                            {q.width} × {q.height} · {(q.durationMs / 1000).toFixed(3)} 秒 · {q.fps.toFixed(2)} fps
                        </p>
                        <p>
                            {enhance
                                ? [selected?.version === "pro" ? "专业版" : "标准版", selected?.resolution?.toUpperCase(), sceneLabel(selected?.scene), selected?.fps ? `${selected.fps} fps` : "不补帧"].join(" · ")
                                : `${selected?.regions?.length || 0} 个选区 · 整段处理`}
                        </p>
                        {q.resize ? <p>原片长边超过 2048 像素，将生成长边 2048 像素的处理副本并保留原片。</p> : null}
                        <div className="vp-confirm-card">
                            <p>
                                预计预扣 <strong>{formatCredits(q.maxChargeMicrocredits)}</strong> 积分
                            </p>
                            <p className="mt-2 text-xs text-muted-foreground">
                                {q.billingMode ? `可用积分 ${formatCredits(q.balanceMicrocredits)}` : "平台未启用积分计费"}
                                {q.billingMode && q.balanceMicrocredits < q.maxChargeMicrocredits ? " · 余额不足" : ""}
                            </p>
                        </div>
                        <p className="text-xs leading-5 text-muted-foreground">
                            {q.billingMode === "per_second" ? "按秒进位预扣，按成片时长结算。" : q.billingMode ? "按次计费。" : ""}报价有效至 {new Date(q.expires * 1000).toLocaleTimeString()}。请确认你有权处理此视频。
                        </p>
                    </div>
                ) : null}
            </AppModal>
        </WorkspacePage>
    );
}
