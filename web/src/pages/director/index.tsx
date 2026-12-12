import { App, Button, Input, Popconfirm, Spin } from "antd";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, Clapperboard, Copy, Film, Images, NotebookPen, Plus, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { WorkspacePage } from "@/components/layout/workspace-page";
import { ModelPicker } from "@/components/model-picker";
import { localForageStorageForScope } from "@/lib/localforage-storage";
import { systemModelQuoteRequest } from "@/lib/model-pricing";
import { modelCompatibilityError } from "@/lib/model-selection";
import { captureUserSession, assertCurrentUserSession } from "@/lib/user-scope";
import { parseBackendGenerationResult } from "@/services/api/generation-task";
import { quoteModel } from "@/services/api/logical-models";
import { resourceStorageKey } from "@/services/api/resources";
import { waitForGenerationTask } from "@/services/api/task-center";
import { resolveWorkbenchResourceURL } from "@/services/api/workbench";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { WorkbenchAssetPicker } from "../workbench/workbench-asset-picker";
import { resolveWorkbenchAssistTextModel, stripPromptMarkdownFence } from "../workbench/workbench-prompt-assist";
import { directorInput, directorTransfer, freshDraft, imageLimit, scriptInputs, steps, type DirectorDraft, type DirectorImage, type DirectorStage } from "./director-draft";
import { readDirectorVideo, startDirectorTask, uploadDirectorFiles } from "./director-tasks";
import "./director.css";

const storageKey = "director-draft-v1";
const labels = { analyze: "分析素材", breakdown: "拆解参考视频", script: "生成脚本" };
function Choices({ label, values, value, onChange }: { label: string; values: string[]; value: string; onChange: (value: string) => void }) {
    return (
        <div className="dir-field" role="group" aria-label={label}>
            <strong>{label}</strong>
            <div className="dir-choices">
                {values.map((v) => (
                    <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
                        {v}
                    </button>
                ))}
            </div>
        </div>
    );
}

export default function DirectorPage() {
    const userId = useUserStore((s) => s.user?.id);
    return userId ? <Studio key={userId} userId={userId} /> : null;
}

function Studio({ userId }: { userId: string }) {
    const navigate = useNavigate();
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const { videoWorkbenchEnabled, creditsEnabled } = useUserStore((s) => s.features);
    const [model, setModel] = useState("");
    const textModel = model || resolveWorkbenchAssistTextModel(config);
    const [draft, setDraft] = useState<DirectorDraft>(freshDraft);
    const [ready, setReady] = useState(false);
    const [storageError, setStorageError] = useState(false);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [picker, setPicker] = useState<"image" | "video" | null>(null);
    const [videoURL, setVideoURL] = useState("");
    const [storage] = useState(() => localForageStorageForScope(userId));
    const active = useRef<AbortController | null>(null);
    const top = useRef<HTMLDivElement>(null);
    const { images, step, video, pending } = draft;
    const byVideo = draft.mode === "reference";
    const locked = !!busy || !!pending;
    const stage: DirectorStage = step === 0 ? "analyze" : step === 1 && byVideo && !draft.report.trim() ? "breakdown" : "script";
    const hasMaterial = !!(images.length || draft.idea.trim() || draft.facts.trim());
    const canRun = stage === "analyze" ? !!(images.length || draft.idea.trim()) : stage === "breakdown" ? !!video : hasMaterial;
    const input = step < 2 && canRun ? directorInput(draft, stage).input : undefined;
    const issue = !textModel ? "请先配置文本模型" : input ? modelCompatibilityError(config, textModel, { capability: "text", input }) : "";
    const quoteRequest = creditsEnabled && input && !issue ? systemModelQuoteRequest(config, textModel, "text", { capability: "text", input }) : undefined;
    const quote = useQuery({
        queryKey: ["director-quote", userId, quoteRequest],
        enabled: !!quoteRequest && !locked,
        queryFn: ({ signal }) => quoteModel(quoteRequest!, signal),
        retry: false,
        staleTime: 30000,
    });
    const price = quote.data?.quote.amountMicrocredits;
    const patch = (changes: Partial<DirectorDraft>) => {
        setError("");
        setDraft((d) => ({ ...d, ...changes }));
    };
    const go = (step: number) => patch({ step });
    useEffect(() => {
        let live = true;
        void Promise.resolve(storage.getItem(storageKey))
            .then((raw) => {
                if (!live || !raw) return;
                const saved = JSON.parse(raw);
                if (!Array.isArray(saved.images) || !steps[saved.step]) throw new Error();
                setDraft({ ...freshDraft, ...saved });
            })
            .catch(() => {
                if (live) setStorageError(true);
            })
            .finally(() => {
                if (live) setReady(true);
            });
        return () => {
            live = false;
            active.current?.abort();
        };
    }, [storage]);
    useEffect(() => {
        if (!ready || storageError) return;
        void Promise.resolve(storage.setItem(storageKey, JSON.stringify(draft))).catch(() => setStorageError(true));
    }, [draft, ready, storage, storageError]);
    useEffect(() => {
        top.current?.scrollIntoView({ block: "start" });
    }, [step]);
    useEffect(() => {
        let live = true;
        setVideoURL("");
        if (video)
            void resolveWorkbenchResourceURL(video.resourceId, "original").then((url) => {
                if (live) setVideoURL(url || "");
            });
        return () => {
            live = false;
        };
    }, [video]);

    async function run() {
        if (active.current || (!pending && (!canRun || issue))) return;
        const action = pending?.stage || stage;
        const controller = new AbortController();
        active.current = controller;
        const signal = controller.signal;
        setBusy(labels[action] + "中…");
        setError("");
        try {
            const session = captureUserSession();
            const id = pending?.id || (await startDirectorTask(draft, action, config, textModel, signal)).id;
            assertCurrentUserSession(session);
            if (!id) throw new Error("未获得任务编号");
            if (!pending) {
                const next = { ...draft, pending: { id, stage: action } };
                if (!signal.aborted) setDraft(next);
                await Promise.resolve(storage.setItem(storageKey, JSON.stringify(next))).catch(() => setStorageError(true));
            }
            signal.throwIfAborted();
            const task = await waitForGenerationTask(id, {
                signal,
                onTaskUpdate: (t) => {
                    if (!signal.aborted && (t.status === "failed" || t.status === "cancelled")) patch({ pending: null });
                },
            });
            assertCurrentUserSession(session);
            signal.throwIfAborted();
            patch({ pending: null });
            const text = stripPromptMarkdownFence(parseBackendGenerationResult(task).text || "");
            if (!text) throw new Error("模型未返回文本，请检查模型设置");
            if (action === "analyze") patch({ facts: text });
            else if (action === "breakdown") patch({ report: text });
            else patch({ step: 2, script: text, scriptInputs: scriptInputs(draft) });
        } catch (reason) {
            if (!signal.aborted) setError(reason instanceof Error ? reason.message : "任务失败，请稍后再试");
        } finally {
            active.current = null;
            if (!signal.aborted) setBusy("");
        }
    }

    async function select(kind: "image" | "video", source: DirectorImage[] | FileList) {
        if (locked || active.current) return;
        setError("");
        setBusy("正在读取素材…");
        try {
            if (!source.length || source.length > (kind === "video" ? 1 : imageLimit - images.length)) throw new Error("超出可选素材数量");
            const selected = Array.isArray(source) ? source : await uploadDirectorFiles(Array.from(source), kind);
            if (kind === "video") {
                const next = await readDirectorVideo(selected[0]!);
                if (next.resourceId !== video?.resourceId) patch({ video: next, report: "" });
            } else {
                const merged = Array.from(new Map([...images, ...selected].map((i) => [i.resourceId, i])).values());
                if (merged.length !== images.length) patch({ images: merged, facts: "" });
                else message.info("这些图片已添加");
            }
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "读取失败，请重新选择");
        } finally {
            setBusy("");
        }
    }
    function transfer() {
        try {
            const director = directorTransfer(draft, userId);
            navigate("/toolbox/video", { state: { director } });
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "无法带入脚本");
        }
    }
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(draft.script);
            message.success("已复制脚本");
        } catch {
            setError("复制失败，请选中脚本手动复制");
        }
    };
    if (!ready)
        return (
            <WorkspacePage>
                <Spin />
            </WorkspacePage>
        );
    const modelSelector = (
        <div className="dir-model">
            <span>文本模型</span>
            <ModelPicker config={config} value={textModel} capability="text" variant="creation" fullWidth onChange={setModel} placeholder="选择文本模型" />
        </div>
    );
    const runButton = (
        <Button type="primary" icon={<Sparkles size={16} />} onClick={() => void run()} disabled={locked || !canRun || !!issue || quote.isFetching}>
            {stage === "analyze" && draft.facts ? "重新分析" : stage === "script" && draft.script ? "重新生成脚本" : labels[stage]}
        </Button>
    );
    const material = (
        <section className="dir-box">
            <div className="dir-line">
                <h2>
                    <Images />
                    商品素材
                </h2>
                <span>
                    {images.length} / {imageLimit}
                </span>
            </div>
            <div className="dir-images">
                {images.map((img, i) => (
                    <figure key={img.resourceId}>
                        <CachedResourceImage storageKey={resourceStorageKey(img.resourceId)} variant="thumbnail" alt={img.name} fallback={<span>图片不可用</span>} />
                        <figcaption>图片{i + 1}</figcaption>
                        <button type="button" aria-label={"移除图片" + (i + 1)} onClick={() => patch({ images: images.filter((image) => image !== img), facts: "" })}>
                            <X size={14} />
                        </button>
                    </figure>
                ))}
                {images.length < imageLimit && (
                    <button type="button" className="dir-add" onClick={() => setPicker("image")}>
                        {images.length ? (
                            <Plus />
                        ) : (
                            <>
                                <Images size={30} />
                                <strong>添加商品图</strong>
                                <span>从素材库选择或上传本地图片</span>
                            </>
                        )}
                    </button>
                )}
            </div>
            <label className="dir-field">
                <strong>创作想法</strong>
                <Input.TextArea rows={5} maxLength={2000} placeholder="例如，拍一条羊脂皂的开箱短片，重点展示包装、皂体和搓出的泡沫。" value={draft.idea} onChange={(e) => patch({ idea: e.target.value })} />
            </label>
            <small>也可以只写想法。更换图片后需要重新核对商品信息。</small>
        </section>
    );
    const preferences = (
        <section className="dir-box">
            <h2>
                <Clapperboard />
                脚本生成方式
            </h2>
            <div className="dir-modes">
                <button type="button" aria-pressed={!byVideo} onClick={() => patch({ mode: "config" })}>
                    <NotebookPen />
                    <strong>按配置生成脚本</strong>
                    <span>选择内容方向和拍摄方式</span>
                </button>
                <button type="button" aria-pressed={byVideo} onClick={() => patch({ mode: "reference" })}>
                    <Film />
                    <strong>参考视频生成脚本</strong>
                    <span>借用原片节奏，改写商品与台词</span>
                </button>
            </div>
            {byVideo ? (
                <div className="dir-field">
                    {video ? (
                        <>
                            <div className="dir-line">
                                <strong>
                                    {video.name} · {(video.durationMs / 1000).toFixed(1)} 秒
                                </strong>
                                <Button type="text" onClick={() => patch({ video: null, report: "" })}>
                                    移除
                                </Button>
                            </div>
                            {videoURL && <video src={videoURL} controls preload="metadata" />}
                        </>
                    ) : null}
                    <Button onClick={() => setPicker("video")} icon={<Plus size={16} />}>
                        {video ? "更换参考视频" : "选择参考视频"}
                    </Button>
                    <small>限 30 秒以内，建议包含开场、展示和结尾。仅用于拆解，换片会清空原报告。</small>
                </div>
            ) : (
                <>
                    <Choices label="内容方向" values={["卖点展示", "体验种草", "痛点对比", "剧情反转"]} value={draft.direction} onChange={(direction) => patch({ direction })} />
                    <Choices label="拍摄方式" values={["实物演示", "真人口播", "桌拍开箱", "场景短片"]} value={draft.style} onChange={(style) => patch({ style })} />
                </>
            )}
            <Choices label="目标时长" values={["5 秒", "10 秒", "15 秒", "30 秒"]} value={draft.seconds + " 秒"} onChange={(v) => patch({ seconds: parseInt(v, 10) })} />
            <Choices label="画幅" values={["9:16", "16:9", "1:1", "4:3"]} value={draft.ratio} onChange={(ratio) => patch({ ratio })} />
        </section>
    );

    return (
        <WorkspacePage fluid className="director-page">
            <div ref={top} className="dir-studio">
                <header className="dir-line">
                    <div>
                        <h1>智能编导</h1>
                        <span>{storageError ? "本机草稿存储不可用，请及时复制脚本" : "草稿自动保存在本机"}</span>
                    </div>
                    <Popconfirm title="清空当前草稿并新建？" description="素材库中的文件会保留。" onConfirm={() => patch(freshDraft)} okText="新建" cancelText="取消">
                        <Button disabled={locked} icon={<Plus size={16} />}>
                            新建脚本
                        </Button>
                    </Popconfirm>
                </header>
                <ol className="dir-steps">
                    {steps.map((label, i) => (
                        <li key={label} aria-current={i === step ? "step" : undefined} className={i <= step ? "dir-active" : ""}>
                            <b>{step > i ? <Check size={15} /> : i + 1}</b>
                            {label}
                        </li>
                    ))}
                </ol>
                <fieldset disabled={locked} inert={locked} className="dir-layout">
                    {step === 0 ? (
                        <>
                            {material}
                            <section className="dir-box">
                                <h2>
                                    <NotebookPen />
                                    商品信息
                                </h2>
                                <small>分析结果可直接修改。请核对商品名称、卖点和适用人群，删除未经证实的功效。</small>
                                <Input.TextArea
                                    aria-label="商品信息"
                                    className="dir-notes"
                                    rows={12}
                                    value={draft.facts}
                                    placeholder="添加图片或填写想法后，点击「分析素材」。也可以在这里直接填写商品信息，跳过 AI 分析。"
                                    onChange={(e) => patch({ facts: e.target.value })}
                                />
                                {modelSelector}
                            </section>
                        </>
                    ) : step === 1 ? (
                        <>
                            {preferences}
                            <section className="dir-box">
                                <h2>
                                    {byVideo ? (
                                        <>
                                            <Film />
                                            参考片拆解
                                        </>
                                    ) : (
                                        <>
                                            <NotebookPen />
                                            创作要求
                                        </>
                                    )}
                                </h2>
                                {byVideo ? (
                                    <Input.TextArea
                                        aria-label="拆解报告"
                                        rows={10}
                                        className="dir-notes"
                                        value={draft.report}
                                        disabled={!draft.report && !video}
                                        readOnly={!draft.report}
                                        placeholder="选择参考视频并点击拆解，查看镜头结构、台词功能与节奏。确认报告后再生成脚本。"
                                        onChange={(e) => patch({ report: e.target.value })}
                                    />
                                ) : (
                                    <div className="dir-summary">{draft.facts || draft.idea || "已添加 " + images.length + " 张商品图"}</div>
                                )}
                                <label className="dir-field">
                                    <strong>补充说明</strong>
                                    <Input.TextArea rows={4} value={draft.notes} maxLength={2000} onChange={(e) => patch({ notes: e.target.value })} placeholder="例如，前三秒用产品特写吸引注意，保留自然环境声，结尾不要出现价格。" />
                                </label>
                                {modelSelector}
                            </section>
                        </>
                    ) : (
                        <section className="dir-box dir-preview">
                            <div className="dir-line">
                                <h2>
                                    <Clapperboard />
                                    分镜脚本
                                </h2>
                                <span>
                                    {byVideo ? "参考视频" : "按配置"} · {draft.seconds} 秒 · {draft.ratio} · {images.length} 张图
                                </span>
                            </div>
                            <Input.TextArea aria-label="分镜脚本" className="dir-script" value={draft.script} onChange={(e) => patch({ script: e.target.value })} />
                            <div className="dir-line">
                                <small>可直接编辑。请核对时间、素材引用和商品表述。</small>
                                <span>{draft.script.length} 字</span>
                            </div>
                        </section>
                    )}
                </fieldset>
                {error && (
                    <div className="dir-error" role="alert">
                        {error}
                    </div>
                )}
                <footer className="dir-line">
                    {busy ? (
                        <span role="status">
                            <Spin size="small" /> {busy}
                        </span>
                    ) : pending ? (
                        <>
                            <span>上次任务尚未取回。继续查询不会重新提交。</span>
                            <Button onClick={() => void run()}>取回结果</Button>
                            <Button onClick={() => patch({ pending: null })}>放弃等待</Button>
                        </>
                    ) : (
                        <>
                            {step > 0 && (
                                <Button icon={<ArrowLeft size={15} />} onClick={() => go(step - 1)}>
                                    上一步
                                </Button>
                            )}
                            {step < 2 ? (
                                <>
                                    <span className="dir-price">
                                        {issue ||
                                            (!canRun
                                                ? stage === "breakdown"
                                                    ? "请先选择参考视频"
                                                    : "可直接填写商品信息后继续"
                                                : creditsEnabled
                                                  ? quote.isFetching
                                                      ? "正在估价…"
                                                      : price != null
                                                        ? labels[stage] + "预计 " + price / 1e6 + " 积分"
                                                        : "暂时无法估价，提交可能产生费用"
                                                  : "仅创建文本任务")}
                                    </span>
                                    {step === 1 &&
                                        draft.script &&
                                        (draft.scriptInputs === scriptInputs(draft) ? (
                                            <Button onClick={() => go(2)}>查看上次脚本</Button>
                                        ) : (
                                            <Popconfirm title="恢复上次脚本和对应素材？" description="当前修改的配置将被替换。" okText="恢复" cancelText="取消" onConfirm={() => patch({ ...JSON.parse(draft.scriptInputs), step: 2 })}>
                                                <Button>恢复上次脚本</Button>
                                            </Popconfirm>
                                        ))}
                                    {stage === "script" && draft.script ? (
                                        <Popconfirm title="重新生成会替换上次脚本，是否继续？" okText="重新生成" cancelText="取消" onConfirm={() => void run()}>
                                            <Button type="primary" disabled={!!issue || !canRun || quote.isFetching}>
                                                重新生成脚本
                                            </Button>
                                        </Popconfirm>
                                    ) : (
                                        runButton
                                    )}
                                    {step === 0 && (
                                        <Button type={draft.facts.trim() ? "primary" : "default"} disabled={!hasMaterial} onClick={() => go(1)}>
                                            下一步 <ArrowRight size={15} />
                                        </Button>
                                    )}
                                </>
                            ) : (
                                <>
                                    <span className="dir-price">{videoWorkbenchEnabled ? "带入后仍需单独确认生成视频" : "视频工作台未开放，可复制脚本使用"}</span>
                                    <Button icon={<Copy size={15} />} onClick={() => void copy()} disabled={!draft.script.trim()}>
                                        复制脚本
                                    </Button>
                                    {videoWorkbenchEnabled && (
                                        <Button type="primary" onClick={transfer} disabled={!draft.script.trim()}>
                                            带到视频生成 <ArrowRight size={15} />
                                        </Button>
                                    )}
                                </>
                            )}
                        </>
                    )}
                </footer>
                {picker && (
                    <WorkbenchAssetPicker
                        open
                        accept={[picker]}
                        maxCount={picker === "video" ? 1 : imageLimit - images.length}
                        slotName={picker === "video" ? "参考视频" : "商品图"}
                        onClose={() => setPicker(null)}
                        onPick={(items) => void select(picker, items)}
                        onUploadFiles={(files) => void select(picker, files)}
                    />
                )}
            </div>
        </WorkspacePage>
    );
}
