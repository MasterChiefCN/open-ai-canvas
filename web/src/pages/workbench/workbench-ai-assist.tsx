import { Button, Input } from "antd";
import { ArrowRight, Check, Copy, ImagePlus, LoaderCircle, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CanvasResourceMentionTextarea, type CanvasResourceMentionTextareaActions } from "@/components/canvas/canvas-resource-mention-textarea";
import { ModelPicker } from "@/components/model-picker";
import { AppModal } from "@/components/ui/product/app-modal/app-modal";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { cn } from "@/lib/utils";
import type { WorkbenchKind, WorkbenchTool } from "@/services/api/workbench";
import type { AiConfig } from "@/stores/use-config-store";

import type { WorkbenchReference } from "./workbench-composer";
import { computeOnboardingProgress, generateWorkbenchPromptAssist, resolveWorkbenchAssistTextModel, WORKBENCH_AI_DIRECTIONS, WORKBENCH_AI_PREFERENCES } from "./workbench-prompt-assist";
import type { WorkbenchSavedPrompt } from "./workbench-storage";

export function WorkbenchOnboardingStage({
    kind,
    tool,
    quickTools,
    references,
    prompt,
    modelLabel,
    specSummary,
    estimateLabel,
    disabledReason,
    onOpenUpload,
    onChooseTool,
    onOpenScenes,
    onOpenAiAssist,
}: {
    kind: WorkbenchKind;
    tool: WorkbenchTool | null;
    quickTools: WorkbenchTool[];
    references: WorkbenchReference[];
    prompt: string;
    modelLabel: string;
    specSummary: string;
    estimateLabel: string;
    disabledReason?: string;
    onOpenUpload: () => void;
    onChooseTool: (tool: WorkbenchTool | null) => void;
    onOpenScenes: () => void;
    onOpenAiAssist: () => void;
}) {
    const progress = computeOnboardingProgress({
        referenceCount: references.length,
        promptLength: prompt.trim().length,
        disabledReason,
    });
    const isImage = kind === "image";
    const hotScenes = quickTools.slice(0, 3);

    return (
        <div className="wb-onboard">
            <div className="wb-onboard-card">
                <header className="wb-onboard-head">
                    <div>
                        <h2>{isImage ? "开始创作图片" : "开始创作视频"}</h2>
                        <p>{isImage ? "上传商品图或选一个场景技能，简单 3 步就能出图。" : "添加参考素材并写下简单脚本（或交给智能编导），轻松成片。"}</p>
                    </div>
                    <div className="wb-onboard-counter" aria-label={`当前第 ${progress.activeStep} 步，共 3 步`}>
                        <strong>0{progress.activeStep}</strong>
                        <span>/ 03</span>
                    </div>
                </header>

                <div className="wb-onboard-steps">
                    <div className={cn("wb-onboard-step", progress.activeStep === 1 && "is-current", progress.hasRefs && "is-done")}>
                        <span className="wb-step-dot">{progress.hasRefs ? <Check /> : "01"}</span>
                        <div className="wb-step-copy">
                            <strong>{isImage ? "添加商品 / 参考图" : "添加参考素材"}</strong>
                            <small>{progress.hasRefs ? `已添加 ${references.length} 个素材，主体外观更稳定` : isImage ? "先传商品实拍或白底图，生成效果更贴近实物" : "支持商品图、模特图、场景图或配音，先加素材更稳"}</small>
                        </div>
                        <Button size="small" icon={<ImagePlus className="size-3.5" />} onClick={onOpenUpload}>
                            {progress.hasRefs ? "继续添加" : "添加素材"}
                        </Button>
                    </div>

                    <div className={cn("wb-onboard-step is-stack", progress.activeStep === 2 && "is-current", progress.hasPrompt && "is-done")}>
                        <div className="wb-step-row">
                            <span className="wb-step-dot">{progress.hasPrompt ? <Check /> : "02"}</span>
                            <div className="wb-step-copy">
                                <strong>{isImage ? "选场景技能，或描述想要的画面" : "选镜头场景，或写下视频脚本"}</strong>
                                <small>{progress.hasPrompt ? `已写 ${prompt.trim().length} 字${tool ? ` · 已套用「${tool.name}」` : ""}` : "不用背提示词，可以直接套用下方热门场景"}</small>
                            </div>
                            <span className={cn("wb-step-pill", progress.hasPrompt ? "is-done" : "is-required")}>{progress.hasPrompt ? `已写 ${prompt.trim().length} 字` : "必填"}</span>
                        </div>
                        <div className="wb-step-shortcuts">
                            {hotScenes.map((item) => (
                                <button key={item.id} type="button" className="wb-chip" aria-pressed={tool?.id === item.id} onClick={() => onChooseTool(tool?.id === item.id ? null : item)}>
                                    {item.name}
                                </button>
                            ))}
                            <button type="button" className="wb-text-link-inline" onClick={onOpenScenes}>
                                查看全部技能
                                <ArrowRight />
                            </button>
                        </div>
                    </div>

                    <div className={cn("wb-onboard-step", progress.activeStep === 3 && "is-current", progress.ready && "is-done")}>
                        <span className="wb-step-dot">{progress.ready ? <Check /> : "03"}</span>
                        <div className="wb-step-copy">
                            <strong>确认规格并生成</strong>
                            <small>{[modelLabel || "未选模型", specSummary].filter(Boolean).join(" · ")}</small>
                        </div>
                        <span className={cn("wb-step-pill", progress.ready && "is-ready")}>{progress.ready ? estimateLabel || "已就绪" : "待就绪"}</span>
                    </div>
                </div>
            </div>

            <div className="wb-assist-banner">
                <div className="wb-assist-banner-icon" aria-hidden>
                    <Sparkles />
                </div>
                <div className="wb-assist-banner-copy">
                    <strong>{isImage ? "AI 画面策划" : "智能编导"}</strong>
                    <p>{isImage ? "不知道怎么写画面描述？传张商品图或说一句用途，帮你自动写好棚拍提示词。" : "从商品素材出发，帮你提炼卖点、构思场景并写好分镜脚本。"}</p>
                    <span>{isImage ? "卖点提炼 · 构图光线 · 自动带入 @参考图" : "商品卖点 · 场景构思 · 镜头脚本"}</span>
                </div>
                <Button onClick={onOpenAiAssist} icon={<ArrowRight className="size-3.5" />} iconPlacement="end">
                    {isImage ? "帮我写描述" : "帮我写脚本"}
                </Button>
            </div>
        </div>
    );
}

export function WorkbenchAiAssistModal({
    open,
    kind,
    tool,
    references,
    currentPrompt,
    maxChars,
    config,
    onClose,
    onApply,
}: {
    open: boolean;
    kind: WorkbenchKind;
    tool: WorkbenchTool | null;
    references: WorkbenchReference[];
    currentPrompt: string;
    maxChars: number;
    config: AiConfig;
    onClose: () => void;
    onApply: (prompt: string) => void;
}) {
    const directions = WORKBENCH_AI_DIRECTIONS[kind];
    const preferenceChips = WORKBENCH_AI_PREFERENCES[kind];
    const [step, setStep] = useState<1 | 2 | 3>(1);
    const [idea, setIdea] = useState("");
    const [directionId, setDirectionId] = useState(directions[0]?.id || "");
    const [preferences, setPreferences] = useState<string[]>([]);
    const [textModel, setTextModel] = useState("");
    const [draft, setDraft] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const abortRef = useRef<AbortController | null>(null);

    useEffect(() => {
        if (!open) {
            abortRef.current?.abort();
            setBusy(false);
            return;
        }
        setStep(1);
        setIdea(currentPrompt.trim());
        setDirectionId(WORKBENCH_AI_DIRECTIONS[kind][0]?.id || "");
        setPreferences([]);
        setTextModel(resolveWorkbenchAssistTextModel(config));
        setDraft("");
        setError("");
    }, [config, currentPrompt, kind, open]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const activeDirection = directions.find((item) => item.id === directionId) || directions[0];
    const readyRefs = references.filter((item) => item.resourceId && !item.uploading && !item.error);

    const runGenerate = async () => {
        if (!activeDirection) return;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setStep(3);
        setBusy(true);
        setError("");
        setDraft("");
        try {
            const generated = await generateWorkbenchPromptAssist({
                kind,
                idea,
                direction: activeDirection,
                preferences,
                tool,
                references: readyRefs,
                maxChars,
                config,
                textModel: textModel || resolveWorkbenchAssistTextModel(config),
                signal: controller.signal,
                onTextDelta: (text) => setDraft(text),
            });
            if (!controller.signal.aborted) setDraft(generated);
        } catch (reason) {
            if (!controller.signal.aborted) {
                setError(reason instanceof Error && reason.message ? reason.message : "生成失败，请稍后重试");
            }
        } finally {
            if (!controller.signal.aborted) setBusy(false);
        }
    };

    const togglePreference = (item: string) => {
        setPreferences((current) => (current.includes(item) ? current.filter((entry) => entry !== item) : [...current, item]));
    };

    const isImage = kind === "image";

    return (
        <AppModal open={open} flush footer={null} closable={false} centered width="min(780px, calc(100vw - 32px))" onCancel={onClose} className="wb-assist-modal" title={null}>
            <div className="wb-assist-dialog">
                <header className="wb-assist-dialog-head">
                    <div className="wb-assist-dialog-title">
                        <Sparkles />
                        <h2>{isImage ? "AI 画面策划 · 帮我写描述" : "智能编导 · 帮我写脚本"}</h2>
                    </div>
                    <button type="button" className="wb-icon-button" data-icon-only aria-label="关闭" onClick={onClose}>
                        <X />
                    </button>
                </header>

                <div className="wb-assist-dialog-body">
                    <nav className="wb-assist-rail" aria-label="创作步骤">
                        {[
                            { n: 1, title: "梳理素材与想法", sub: "读取已传素材或一句话需求" },
                            { n: 2, title: "选择用途与偏好", sub: "点选画面方向与节奏要求" },
                            { n: 3, title: isImage ? "预览并填入描述" : "预览并填入脚本", sub: "自动带入 @参考素材 引用" },
                        ].map((item) => {
                            const active = step === item.n;
                            const done = step > item.n;
                            return (
                                <div key={item.n} className={cn("wb-assist-rail-item", active && "is-active", done && "is-done")}>
                                    <span>{done ? <Check /> : item.n}</span>
                                    <div>
                                        <strong>{item.title}</strong>
                                        <small>{item.sub}</small>
                                    </div>
                                </div>
                            );
                        })}
                    </nav>

                    <div className="wb-assist-main">
                        <div className="wb-assist-content">
                            {step === 1 ? (
                                <div className="wb-assist-pane">
                                    <div className="wb-assist-field">
                                        <span className="wb-field-label">已准备的参考素材</span>
                                        {readyRefs.length ? (
                                            <div className="wb-assist-ref-tags">
                                                {readyRefs.map((ref) => (
                                                    <span key={ref.id} className="wb-tag">
                                                        @{ref.name}
                                                    </span>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="wb-muted-note">暂未上传参考素材，将根据下方一句话想法直接为你编写。</p>
                                        )}
                                    </div>

                                    <div className="wb-assist-field">
                                        <label className="wb-field-label" htmlFor="wb-assist-idea">
                                            想拍什么 / 商品核心卖点（大白话即可）
                                        </label>
                                        <Input.TextArea
                                            id="wb-assist-idea"
                                            rows={4}
                                            value={idea}
                                            onChange={(event) => setIdea(event.target.value)}
                                            placeholder={isImage ? "例如：白色磨砂保温杯，想拍一张秋季清晨桌面质感主图，突出高级极简感" : "例如：这款连衣裙很显瘦垂坠感好，想做一个 10 秒抖音带货短片，先近景再走秀展示"}
                                        />
                                    </div>

                                    <div className="wb-assist-field">
                                        <span className="wb-field-label">编写文本模型</span>
                                        {textModel ? (
                                            <ModelPicker config={config} value={textModel} capability="text" variant="creation" fullWidth onChange={setTextModel} placeholder="选择文本模型" />
                                        ) : (
                                            <div className="wb-inline-error">
                                                <span>暂无可用的文本模型</span>
                                                <a href="/settings?section=models" target="_blank" rel="noreferrer">
                                                    去模型设置
                                                </a>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ) : step === 2 ? (
                                <div className="wb-assist-pane">
                                    <div className="wb-assist-field">
                                        <span className="wb-field-label">选择成品用途与方向</span>
                                        <div className="wb-assist-dir-grid">
                                            {directions.map((item) => (
                                                <button key={item.id} type="button" className={cn("wb-assist-dir", directionId === item.id && "is-active")} aria-pressed={directionId === item.id} onClick={() => setDirectionId(item.id)}>
                                                    <strong>{item.title}</strong>
                                                    <small>{item.description}</small>
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="wb-assist-field">
                                        <span className="wb-field-label">补充偏好（可选，多选）</span>
                                        <div className="wb-assist-pref-chips">
                                            {preferenceChips.map((item) => {
                                                const active = preferences.includes(item);
                                                return (
                                                    <button key={item} type="button" className="wb-chip" aria-pressed={active} onClick={() => togglePreference(item)}>
                                                        {active ? <Check /> : null}
                                                        {item}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <div className="wb-assist-pane">
                                    <div className="wb-assist-result-head">
                                        <span className="wb-field-label">{isImage ? "生成的画面描述（可直接微调）" : "生成的分镜脚本（可直接微调）"}</span>
                                        {busy ? (
                                            <span className="wb-assist-status">
                                                <LoaderCircle className="wb-spin" />
                                                正在构思…
                                            </span>
                                        ) : null}
                                    </div>

                                    {error ? (
                                        <div className="wb-inline-error" role="alert">
                                            <span>{error}</span>
                                            <Button size="small" onClick={() => void runGenerate()}>
                                                重试
                                            </Button>
                                        </div>
                                    ) : null}

                                    <Input.TextArea rows={8} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={busy ? "AI 正在生成中…" : "生成结果将显示在这里"} maxLength={maxChars} />
                                </div>
                            )}
                        </div>

                        <footer className="wb-assist-dialog-foot">
                            {step > 1 ? (
                                <Button
                                    onClick={() => {
                                        abortRef.current?.abort();
                                        setBusy(false);
                                        setStep((current) => (current === 3 ? 2 : 1));
                                    }}
                                >
                                    上一步
                                </Button>
                            ) : (
                                <span />
                            )}
                            <div className="wb-assist-foot-right">
                                {step === 1 ? (
                                    <Button type="primary" disabled={!textModel || (!idea.trim() && !readyRefs.length)} onClick={() => setStep(2)}>
                                        下一步
                                    </Button>
                                ) : step === 2 ? (
                                    <Button type="primary" disabled={!textModel} onClick={() => void runGenerate()}>
                                        {isImage ? "生成画面描述" : "生成视频脚本"}
                                    </Button>
                                ) : (
                                    <>
                                        <Button icon={<RefreshCw className="size-3.5" />} disabled={busy} onClick={() => void runGenerate()}>
                                            重新生成
                                        </Button>
                                        <Button
                                            type="primary"
                                            disabled={busy || !draft.trim()}
                                            onClick={() => {
                                                onApply(draft.trim());
                                                onClose();
                                            }}
                                        >
                                            一键填入编辑器
                                        </Button>
                                    </>
                                )}
                            </div>
                        </footer>
                    </div>
                </div>
            </div>
        </AppModal>
    );
}

export function SavedPromptsModal({ open, kind, items, onClose, onApply, onDelete }: { open: boolean; kind: WorkbenchKind; items: WorkbenchSavedPrompt[]; onClose: () => void; onApply: (prompt: string) => void; onDelete: (id: string) => void }) {
    return (
        <AppModal open={open} flush footer={null} closable={false} centered width="min(620px, calc(100vw - 32px))" onCancel={onClose} className="wb-simple-modal" title={null}>
            <div className="wb-simple-dialog">
                <header className="wb-simple-dialog-head">
                    <div>
                        <h2>我的常用提示词</h2>
                        <p>保存在当前浏览器（按账号隔离），方便下次一键复用{kind === "image" ? "画面描述" : "视频脚本"}</p>
                    </div>
                    <button type="button" className="wb-icon-button" data-icon-only aria-label="关闭" onClick={onClose}>
                        <X />
                    </button>
                </header>

                <div className="wb-simple-dialog-body">
                    {items.length ? (
                        <div className="wb-saved-list">
                            {items.map((item) => (
                                <div key={item.id} className="wb-saved-item">
                                    <div className="wb-saved-copy">
                                        <strong>{item.title}</strong>
                                        <p>{item.prompt}</p>
                                    </div>
                                    <div className="wb-saved-actions">
                                        <Button
                                            size="small"
                                            type="primary"
                                            onClick={() => {
                                                onApply(item.prompt);
                                                onClose();
                                            }}
                                        >
                                            套用
                                        </Button>
                                        <button type="button" className="wb-icon-button" data-icon-only aria-label="删除提示词" onClick={() => onDelete(item.id)}>
                                            <Trash2 />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="wb-saved-empty">
                            <strong>还没有保存过常用提示词</strong>
                            <p>在左侧编辑好满意的描述后，点击工具栏上的「保存」图标，就会出现在这里。</p>
                        </div>
                    )}
                </div>
            </div>
        </AppModal>
    );
}

export function ExpandedPromptModal({
    open,
    kind,
    prompt,
    maxChars,
    references,
    promptReferences,
    onChange,
    onCopy,
    onClose,
}: {
    open: boolean;
    kind: WorkbenchKind;
    prompt: string;
    maxChars: number;
    references: WorkbenchReference[];
    promptReferences: CanvasResourceReference[];
    onChange: (value: string) => void;
    onCopy: () => void;
    onClose: () => void;
}) {
    const actionsRef = useRef<CanvasResourceMentionTextareaActions | null>(null);

    const insertMention = (name: string) => {
        const token = `@${name} `;
        if (actionsRef.current?.insertTextAtSelection(token)) return;
        onChange(prompt ? `${prompt.trimEnd()} ${token}` : token);
    };

    return (
        <AppModal open={open} flush footer={null} closable={false} centered width="min(840px, calc(100vw - 32px))" onCancel={onClose} className="wb-simple-modal" title={null}>
            <div className="wb-simple-dialog">
                <header className="wb-simple-dialog-head">
                    <div>
                        <h2>{kind === "image" ? "画面描述 · 放大编辑" : "视频脚本 · 放大编辑"}</h2>
                        <p>输入 @ 可随时引用已上传的参考素材</p>
                    </div>
                    <div className="wb-simple-dialog-head-actions">
                        <Button size="small" icon={<Copy className="size-3.5" />} disabled={!prompt.trim()} onClick={onCopy}>
                            复制
                        </Button>
                        <button type="button" className="wb-icon-button" data-icon-only aria-label="收起" onClick={onClose}>
                            <X />
                        </button>
                    </div>
                </header>

                <div className="wb-simple-dialog-body">
                    {references.length ? (
                        <div className="wb-mention-bar">
                            <span>点击插入引用：</span>
                            {references.map((item) => (
                                <button key={item.id} type="button" className="wb-mention-chip" onClick={() => insertMention(item.name)}>
                                    @{item.name}
                                </button>
                            ))}
                        </div>
                    ) : null}

                    <div className="wb-expanded-editor-wrap">
                        <CanvasResourceMentionTextarea
                            aria-label="放大编辑画面描述"
                            actionsRef={actionsRef}
                            className="wb-prompt-input is-expanded"
                            containerClassName="wb-prompt-editor is-expanded"
                            value={prompt}
                            references={promptReferences}
                            onChange={onChange}
                            sendOnEnter={false}
                            style={{ color: "var(--wb-ink)" }}
                            placeholder={kind === "image" ? "写清商品主体、环境背景、光线和需要保留的细节…" : "写清开场画面、主体动作、镜头运动、节奏与结尾定格…"}
                            maxLength={maxChars}
                        />
                    </div>

                    <footer className="wb-expanded-foot">
                        <span className={cn("wb-char-count", prompt.length > maxChars * 0.9 && "is-warning")}>
                            {prompt.length.toLocaleString("zh-CN")} / {maxChars.toLocaleString("zh-CN")}
                        </span>
                        <Button type="primary" onClick={onClose}>
                            完成并返回
                        </Button>
                    </footer>
                </div>
            </div>
        </AppModal>
    );
}
