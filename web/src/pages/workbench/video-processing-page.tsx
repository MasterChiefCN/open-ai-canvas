import { App, Button, Progress, Select, Spin } from "antd";
import { ArrowLeft, Download, FolderOpen, Plus, Trash2, Upload, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { AppModal } from "@/components/ui/product/app-modal/app-modal";
import { getResource, resourceFileUrl, resourceStorageKey, uploadResourceFile, type RemoteResource } from "@/services/api/resources";
import { queryGenerationTask, type GenerationTask } from "@/services/api/task-center";
import { resolveWorkbenchResourceURL } from "@/services/api/workbench";
import {
    loadVideoTools,
    videoTools,
    videoToolHistory,
    quoteVideo,
    submitVideo,
    resolutions,
    resolutionHeights,
    type Region,
    type ToolSetting,
    type VideoToolOperation,
    type VideoToolInput,
    type VideoQuote,
    type VideoToolSettings,
} from "@/services/api/video-tools";
import { downloadBrowserMedia } from "@/services/browser-download";
import { flushAssetStorePersistence, useAssetStore } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { WorkbenchAssetPicker } from "./workbench-asset-picker";
import { VideoRegionEditor } from "./video-region-editor";
import { isActiveWorkbenchTask, parseWorkbenchInput, workbenchTaskOutputs, workbenchTaskStateLabel } from "./workbench-batches";

type Source = { selection: number; resourceId: string; name: string; url: string; bytes: number; width?: number; height?: number };
type Confirmation = { input: VideoToolInput; quote: VideoQuote };
const scenes = [
    { value: "aigc", label: "AIGC" },
    { value: "short_series", label: "短剧" },
    { value: "ugc", label: "日常实拍" },
    { value: "old_film", label: "老电影" },
];
const credits = (n: number) => (n / 1e6).toLocaleString("zh-CN", { maximumFractionDigits: 6 });
const box = (x: number, y: number, w: number, h: number): Region => ({ top_left_x: x, top_left_y: y, bottom_right_x: x + w, bottom_right_y: y + h });
const initialBoxes = (op: VideoToolOperation) => (op === "subtitle_erase" ? [box(0.08, 0.74, 0.84, 0.19)] : op === "watermark_remove" ? [box(0.78, 0.04, 0.18, 0.1)] : []);
const sizes = (s: number) => (s > 1048576 ? (s / 1048576).toFixed(2) + " MB" : Math.ceil(s / 1024) + " KB");
const card = "rounded-2xl border border-border bg-card p-4 sm:p-5";
function defaultResolution(t: ToolSetting, short: number) {
    const requested = resolutions.indexOf(t.defaultResolution || "");
    if (requested >= 0 && resolutionHeights[requested] >= short) return resolutions[requested];
    const index = resolutionHeights.findIndex((h) => h > short);
    return resolutions[index < 0 ? resolutions.length - 1 : index];
}
async function saveAsset(resource: RemoteResource, title: string) {
    const storageKey = resourceStorageKey(resource.id);
    const store = useAssetStore.getState();
    if (store.assets.some((a) => a.kind === "video" && a.data.storageKey === storageKey)) return;
    store.addAsset({
        title,
        tags: [],
        category: "other",
        status: "confirmed",
        source: "视频处理",
        kind: "video",
        coverUrl: "",
        data: { storageKey, url: resourceFileUrl(resource.id), width: resource.width || 0, height: resource.height || 0, bytes: resource.size, mimeType: resource.mimeType, durationMs: resource.durationMs },
    });
    await flushAssetStorePersistence();
}
export default function VideoProcessingPage({ operation }: { operation: VideoToolOperation }) {
    const userId = useUserStore((s) => s.user?.id);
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
    if (!tool || !settings || !userId)
        return (
            <div className="grid h-full place-items-center p-8">
                <div className="grid gap-4 text-center">
                    {error || (settings ? "当前工具未开放或账号没有使用权限" : <Spin />)}
                    <Link to="/create">返回首页</Link>
                </div>
            </div>
        );
    return <VideoWorkspace key={userId + operation} userId={userId} operation={operation} settings={settings} tool={tool} />;
}

function VideoWorkspace({ operation, tool, settings, userId }: { operation: VideoToolOperation; tool: ToolSetting; settings: Partial<VideoToolSettings>; userId: string }) {
    const { message } = App.useApp();
    const enhance = operation === "enhance",
        limit = tool.maxRegions || 0;
    const title = videoTools.find((t) => t.operation === operation)!.title;
    const file = useRef<HTMLInputElement>(null);
    const [source, setSource] = useState<Source>();
    const [spec, setSpec] = useState({ w: 0, h: 0, seconds: 0 });
    const [boxes, setBoxes] = useState<Region[]>(initialBoxes(operation));
    const [active, setActive] = useState(0);
    const [version, setVersion] = useState(tool.defaultVersion || "standard");
    const [scene, setScene] = useState("aigc");
    const [resolution, setResolution] = useState("1080p");
    const [fps, setFPS] = useState(0);
    const [picker, setPicker] = useState(false);
    const [busy, setBusy] = useState("");
    const [confirmation, setConfirmation] = useState<Confirmation>();
    const [expired, setExpired] = useState(false);
    useEffect(() => {
        if (!confirmation) return;
        setExpired(false);
        const timer = setTimeout(() => setExpired(true), Math.max(0, confirmation.quote.expires * 1000 - Date.now()));
        return () => clearTimeout(timer);
    }, [confirmation]);
    const [history, setHistory] = useState<GenerationTask[]>([]);
    const [historyError, setHistoryError] = useState("");
    const [current, setCurrent] = useState<GenerationTask>();
    const [output, setOutput] = useState<{ url: string; id?: string; storageKey?: string; width?: number; height?: number }>();
    const [outputSize, setOutputSize] = useState("");
    const [outputError, setOutputError] = useState("");
    const [refresh, setRefresh] = useState(0);
    const session = useRef<AbortController | null>(null);
    const submitted = useRef(false);
    const restoreResolution = useRef("");
    const selecting = useRef(0);
    const short = Math.min(spec.w, spec.h);
    const overLimit = spec.seconds > tool.maxSeconds;
    const blocked = !source || !short || (!enhance && !boxes.length);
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
                    const found = items.find((t) => t.id === prev.id);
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
    const taskId = current?.id,
        taskStatus = current?.status;
    useEffect(() => {
        let alive = true;
        setOutput(undefined);
        setOutputSize("");
        setOutputError("");
        if (!taskId || taskStatus !== "succeeded") return;
        void (async () => {
            const detail = await queryGenerationTask(taskId);
            const media = workbenchTaskOutputs(detail, "video")[0];
            if (!media) throw new Error("成片尚未就绪，请稍后从历史记录重新打开");
            // 仅预览走兼容播放副本，下载、保存和计价都指向原始文件。
            const url = media.resourceId ? await resolveWorkbenchResourceURL(media.resourceId, "playback") : media.url;
            if (!url) throw new Error("暂时无法读取成片，请重新打开任务");
            if (alive) setOutput({ url, id: media.resourceId, storageKey: media.storageKey, width: media.width, height: media.height });
        })().catch((e) => {
            if (alive) setOutputError(e.message);
        });
        return () => {
            alive = false;
        };
    }, [taskId, taskStatus, refresh]);

    function reset() {
        selecting.current++;
        setSource(undefined);
        setSpec({ w: 0, h: 0, seconds: 0 });
        setConfirmation(undefined);
        setCurrent(undefined);
        setBoxes(initialBoxes(operation));
        setActive(0);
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
        reset();
        setSource({ selection: token, url, name, resourceId: id, bytes: resource.size, width: resource.width, height: resource.height });
        if (snapshot) {
            const restored = (snapshot.regions || []).slice(0, limit);
            setBoxes(restored);
            if (restored.length !== (snapshot.regions || []).length) message.warning("选框上限已调整，请重新核对区域");
            setFPS(snapshot.fps && tool.fps?.includes(snapshot.fps) ? snapshot.fps : 0);
            setScene(snapshot.scene || "aigc");
            if (snapshot.version && tool[snapshot.version].enabled) setVersion(snapshot.version);
            restoreResolution.current = snapshot.resolution || "";
            setCurrent(task);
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
            const resource = await uploadResourceFile(item, "video", { fileName: item.name, expectedUserId: userId, signal: session.current?.signal }, (n, total) => {
                if (total) setBusy("正在上传 " + Math.round((100 * n) / total) + "%");
            });
            if (session.current?.signal.aborted) return;
            await choose(resource.id, item.name);
            if (!session.current?.signal.aborted) await saveAsset(resource, item.name);
        });
    }
    function openTask(task: GenerationTask) {
        void perform("正在读取记录", async () => {
            const detail = await queryGenerationTask(task.id);
            const snapshot = parseWorkbenchInput(detail.inputJson)?.metadata?.videoTool as VideoToolInput | undefined;
            reset();
            setCurrent(detail);
            setRefresh((v) => v + 1);
            if (snapshot?.operation === operation && snapshot.resourceId) await choose(snapshot.resourceId, "历史原片", snapshot, detail);
        });
    }
    function quote() {
        if (!source || blocked) return;
        const input: VideoToolInput = { operation, resourceId: source.resourceId, ...(enhance ? { version, scene, resolution, fps } : { regions: boxes }) };
        void perform("正在核算积分", async () => {
            const quote = await quoteVideo(input);
            setConfirmation({ quote, input });
            setExpired(false);
        });
    }
    function submit() {
        if (!confirmation || submitted.current) return;
        submitted.current = true;
        void perform("正在提交", async () => {
            try {
                const task = await submitVideo(confirmation.input, confirmation.quote);
                setCurrent(task);
                setConfirmation(undefined);
                setRefresh((v) => v + 1);
                message.success("已加入处理队列");
            } finally {
                submitted.current = false;
            }
        });
    }
    const q = confirmation?.quote;
    const selected = confirmation?.input;
    const chooseButtons = (
        <div className="flex flex-wrap justify-center gap-2">
            <Button disabled={!!busy} icon={<Upload size={15} />} onClick={() => file.current?.click()}>
                {source ? "更换视频" : "上传视频"}
            </Button>
            <Button disabled={!!busy} icon={<FolderOpen size={15} />} onClick={() => setPicker(true)}>
                我的资产
            </Button>
        </div>
    );
    return (
        <main className="h-full min-h-0 overflow-y-auto bg-background text-foreground">
            <div className="mx-auto grid w-full max-w-[1440px] gap-5 p-4 sm:p-7">
                <header className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                        <Link to="/create" aria-label="返回首页" className="rounded-full border border-border p-2">
                            <ArrowLeft size={17} />
                        </Link>
                        <nav className="flex gap-1 rounded-xl bg-muted p-1">
                            {videoTools
                                .filter((t) => settings[t.operation])
                                .map((t) => (
                                    <Link
                                        key={t.operation}
                                        to={t.path}
                                        aria-current={operation === t.operation ? "page" : undefined}
                                        className={"rounded-lg px-3 py-2 text-sm " + (operation === t.operation ? "bg-card font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground")}
                                    >
                                        {t.title}
                                    </Link>
                                ))}
                        </nav>
                    </div>
                    <Button icon={<Plus size={16} />} onClick={reset} disabled={!!busy}>
                        新建
                    </Button>
                </header>
                <div inert={!!busy} aria-busy={!!busy} className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <div className={"grid min-w-0 content-start gap-4 " + (current ? "xl:grid-cols-2" : "")}>
                        <section className={card + " min-w-0"}>
                            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                                <h2 className="font-semibold">原视频</h2>
                                {source && chooseButtons}
                            </div>
                            {source ? (
                                <>
                                    <VideoRegionEditor
                                        key={source.selection}
                                        url={source.url}
                                        limit={limit}
                                        regions={boxes}
                                        onChange={setBoxes}
                                        active={active}
                                        onActive={setActive}
                                        onSize={(w, h, seconds) => {
                                            const width = source.width || w,
                                                height = source.height || h;
                                            setSpec({ w: width, h: height, seconds });
                                            setResolution(restoreResolution.current || defaultResolution(tool, Math.min(width, height)));
                                            restoreResolution.current = "";
                                        }}
                                    />
                                    <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                                        <span className="max-w-full truncate">{source.name}</span>
                                        <span>
                                            {short ? spec.w + " × " + spec.h + " · " : ""}
                                            {sizes(source.bytes)}
                                        </span>
                                    </div>
                                    {overLimit && (
                                        <p role="alert" className="mt-2 text-sm text-destructive">
                                            容器时长超过 {tool.maxSeconds} 秒，报价时将按视频流时长核验。
                                        </p>
                                    )}
                                    {!enhance && Math.max(spec.w, spec.h) > 2048 && <p className="mt-2 text-sm text-muted-foreground">处理前会将长边缩至 2048 像素，保留原片。</p>}
                                </>
                            ) : (
                                <div
                                    className="grid min-h-72 place-items-center rounded-xl border border-dashed border-border bg-muted/30 p-5 text-center sm:min-h-96"
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        if (!busy) upload(e.dataTransfer.files);
                                    }}
                                >
                                    <div className="grid justify-items-center gap-4">
                                        <span className="rounded-2xl bg-muted p-4">
                                            <Video size={32} />
                                        </span>
                                        <div>
                                            <h2 className="text-lg font-semibold">选择或拖入一段视频</h2>
                                            <p className="mt-1 text-sm text-muted-foreground">MP4、MOV、AVI · 最长 {tool.maxSeconds} 秒</p>
                                        </div>
                                        {chooseButtons}
                                    </div>
                                </div>
                            )}
                        </section>
                        {current && (
                            <section className={card + " min-w-0"}>
                                <div className="mb-4 flex items-center justify-between">
                                    <h2 className="font-semibold">处理结果</h2>
                                    <span className="text-xs text-muted-foreground">{new Date(current.createdAt).toLocaleTimeString()}</span>
                                </div>
                                {output ? (
                                    <>
                                        <video
                                            key={output.url}
                                            className="max-h-[48vh] w-full rounded-xl bg-black"
                                            src={output.url}
                                            onError={() => setOutputSize("暂时无法播放，可下载原文件或稍后重新打开记录。")}
                                            controls
                                            playsInline
                                            onLoadedMetadata={(e) => {
                                                const el = e.currentTarget;
                                                setOutputSize((output.width || el.videoWidth) + " × " + (output.height || el.videoHeight) + " · " + el.duration.toFixed(2) + " s");
                                            }}
                                        />
                                        <p className="my-3 text-xs text-muted-foreground">{outputSize}</p>
                                        <div className="flex flex-wrap gap-2">
                                            <Button
                                                icon={<Download size={16} />}
                                                onClick={() =>
                                                    void perform("正在下载", () =>
                                                        downloadBrowserMedia({ fileName: title + "-" + current.id.slice(0, 8) + ".mp4", storageKey: output.storageKey || (output.id ? resourceStorageKey(output.id) : undefined), url: output.url }),
                                                    )
                                                }
                                            >
                                                下载
                                            </Button>
                                            {output.id && (
                                                <Button
                                                    onClick={() =>
                                                        void perform("正在保存", async () => {
                                                            await saveAsset(await getResource(output.id!), title + " · " + current.id.slice(0, 8));
                                                            message.success("已保存至我的资产");
                                                        })
                                                    }
                                                >
                                                    保存到资产
                                                </Button>
                                            )}
                                        </div>
                                    </>
                                ) : (
                                    <div className="grid min-h-52 content-center gap-3 rounded-xl bg-muted/40 p-6 text-center text-sm">
                                        <p>{outputError || workbenchTaskStateLabel(current)}</p>
                                        {isActiveWorkbenchTask(current) && (
                                            <>
                                                <Progress percent={current.progress || 0} status="active" />
                                                <span className="text-xs text-muted-foreground">可以离开页面，稍后从处理记录查看成片。</span>
                                            </>
                                        )}
                                        {outputError && <Button onClick={() => setRefresh((v) => v + 1)}>刷新成片</Button>}
                                    </div>
                                )}
                            </section>
                        )}
                    </div>
                    <aside className={card + " grid content-start gap-5"}>
                        <h1 className="text-lg font-semibold">{title}</h1>
                        {enhance ? (
                            <>
                                <label className="grid gap-2 text-sm">
                                    增强版本
                                    <Select
                                        value={version}
                                        onChange={setVersion}
                                        options={[
                                            { value: "standard", label: "标准版", disabled: !tool.standard.enabled },
                                            { value: "pro", label: "专业版", disabled: !tool.pro.enabled },
                                        ]}
                                    />
                                </label>
                                <label className="grid gap-2 text-sm">
                                    目标分辨率
                                    <Select value={resolution} onChange={setResolution} options={resolutions.map((r, i) => ({ label: r.toUpperCase(), value: r, disabled: resolutionHeights[i] < short }))} />
                                </label>
                                <label className="grid gap-2 text-sm">
                                    视频场景
                                    <Select value={scene} onChange={setScene} options={scenes} />
                                </label>
                                <label className="grid gap-2 text-sm">
                                    补帧
                                    <Select value={fps} onChange={setFPS} options={[{ value: 0, label: "不补帧 · 保持原帧率" }, ...(tool.fps || []).map((value) => ({ value, label: value + " fps" }))]} />
                                </label>
                                <p className="text-xs leading-5 text-muted-foreground">原片短边 360–1440 像素，长边不超过 2560 像素。专业版长视频处理可能需要较长时间。</p>
                            </>
                        ) : (
                            <>
                                <p className="text-sm leading-6 text-muted-foreground">{limit === 1 ? "拖动选框覆盖字幕，或在画面上重新框选。" : "在画面上拖出多个选框，分别覆盖水印。"}拖动四角调整大小，所有选框作用于整段视频。</p>
                                <div className="flex items-center justify-between text-sm">
                                    <strong>
                                        擦除区域 {boxes.length}/{limit}
                                    </strong>
                                    <Button
                                        size="small"
                                        onClick={() => {
                                            setBoxes(initialBoxes(operation));
                                            setActive(0);
                                        }}
                                    >
                                        重置
                                    </Button>
                                </div>
                                <div className="grid max-h-64 gap-2 overflow-y-auto">
                                    {boxes.map((b, i) => (
                                        <div key={i} className={"flex items-center justify-between rounded-lg border p-2 " + (active === i ? "border-primary bg-muted" : "border-border")}>
                                            <button type="button" onClick={() => setActive(i)} className="flex-1 text-left text-xs">
                                                <strong>区域 {i + 1}</strong>
                                                <span className="mt-1 block text-muted-foreground">{[b.top_left_x, b.top_left_y, b.bottom_right_x, b.bottom_right_y].map((v) => Math.round(v * 100) + "%").join(" · ")}</span>
                                            </button>
                                            <Button
                                                type="text"
                                                size="small"
                                                aria-label={"删除区域 " + (i + 1)}
                                                icon={<Trash2 size={15} />}
                                                onClick={() => {
                                                    setBoxes(boxes.filter((_, j) => i !== j));
                                                    setActive(Math.max(0, i - 1));
                                                }}
                                            />
                                        </div>
                                    ))}
                                </div>
                                {boxes.length < limit && (
                                    <Button
                                        type="dashed"
                                        onClick={() => {
                                            setActive(boxes.length);
                                            setBoxes([...boxes, box(0.3, 0.25 + 0.05 * (boxes.length % 10), 0.32, 0.13)]);
                                        }}
                                    >
                                        添加选框
                                    </Button>
                                )}
                            </>
                        )}
                        <div className="grid gap-2 border-t border-border pt-4">
                            <Button type="primary" size="large" loading={!!busy} disabled={blocked} onClick={quote}>
                                {busy || "查看报价并确认"}
                            </Button>
                            <p className="text-center text-xs text-muted-foreground">确认后才会提交处理并预扣积分</p>
                        </div>
                    </aside>
                </div>
                <section className={card}>
                    <div className="flex items-center justify-between">
                        <h2 className="font-semibold">处理记录</h2>
                        <Button type="text" onClick={() => setRefresh((v) => v + 1)}>
                            刷新
                        </Button>
                    </div>
                    {historyError && <p role="alert">{historyError}</p>}
                    {!history.length && <p className="py-8 text-center text-sm text-muted-foreground">还没有{title}记录</p>}
                    <div className="mt-3 grid max-h-80 gap-2 overflow-auto sm:grid-cols-2 xl:grid-cols-3">
                        {history.map((task) => (
                            <button key={task.id} disabled={!!busy} onClick={() => openTask(task)} className={"grid min-w-0 gap-2 rounded-xl border p-3 text-left text-sm hover:bg-muted " + (task.id === taskId ? "border-primary" : "border-border")}>
                                <span className="flex justify-between gap-2">
                                    <strong>{title}</strong>
                                    <span className="truncate">{workbenchTaskStateLabel(task)}</span>
                                </span>
                                <span className="text-xs text-muted-foreground">
                                    {new Date(task.createdAt).toLocaleString()} · {task.id.slice(0, 8)}
                                </span>
                            </button>
                        ))}
                    </div>
                </section>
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
            {picker && (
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
            )}
            <AppModal
                title={"确认" + title}
                open={!!q}
                flush
                onCancel={() => {
                    if (!busy) setConfirmation(undefined);
                }}
                footer={[
                    <Button key="cancel" disabled={!!busy} onClick={() => setConfirmation(undefined)}>
                        返回调整
                    </Button>,
                    <Button key="submit" type="primary" loading={!!busy} disabled={!expired && !!q && q.balanceMicrocredits < q.maxChargeMicrocredits} onClick={expired ? quote : submit}>
                        {expired ? "重新报价" : "确认提交"}
                    </Button>,
                ]}
            >
                {q && (
                    <div className="grid gap-3 px-6 py-4 text-sm">
                        <p>
                            {q.width} × {q.height} · {(q.durationMs / 1000).toFixed(3)} 秒 · {q.fps.toFixed(2)} fps
                        </p>
                        <p>
                            {enhance
                                ? [selected?.version === "pro" ? "专业版" : "标准版", selected?.resolution?.toUpperCase(), scenes.find((s) => s.value === selected?.scene)?.label, selected?.fps ? selected.fps + " fps" : "不补帧"].join(" · ")
                                : selected?.regions?.length + " 个选区 · 整段处理"}
                        </p>
                        {q.resize && <p>原片保留，将生成长边 2048 像素的处理副本。</p>}
                        <div className="rounded-xl bg-muted p-4">
                            <p>
                                预计预扣 <strong className="text-xl">{credits(q.maxChargeMicrocredits)}</strong> 积分
                            </p>
                            <p className="mt-2 text-xs">
                                {q.billingMode ? "可用积分 " + credits(q.balanceMicrocredits) : "平台未启用积分计费"}
                                {q.balanceMicrocredits < q.maxChargeMicrocredits ? " · 余额不足" : ""}
                            </p>
                        </div>
                        <p className="text-xs leading-5 text-muted-foreground">
                            {q.billingMode === "per_second" ? "按秒进位预扣，按成片时长结算。" : q.billingMode ? "按次计费。" : ""}报价有效至 {new Date(q.expires * 1000).toLocaleTimeString()}。请确认你有权处理此视频。
                        </p>
                    </div>
                )}
            </AppModal>
        </main>
    );
}
