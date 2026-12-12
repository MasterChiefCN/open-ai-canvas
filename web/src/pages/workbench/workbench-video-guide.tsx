import { ArrowRight, Check, Clapperboard, FileText, Film, ImageOff, Music2, PenLine, SlidersHorizontal, Sparkles, Upload } from "lucide-react";
import { useMemo } from "react";

import type { WorkbenchTool } from "@/services/api/workbench";
import { parseDirectorScript, shotImageNumbers } from "../director/shot-data";
import type { WorkbenchReference } from "./workbench-composer";
import { missingWorkbenchInput, workbenchPromptRequired } from "./workbench-input";

export type VideoGuideProps = {
    prompt: string;
    references: WorkbenchReference[];
    settings: string;
    issue?: string;
    onAdd?: () => void;
    onEdit: () => void;
    onSettings: () => void;
    onDirector?: () => void;
};

function ScriptSummary({ prompt, references, onEdit }: Pick<VideoGuideProps, "prompt" | "references" | "onEdit">) {
    const { shots } = useMemo(() => parseDirectorScript(prompt), [prompt]);
    const images = references.filter((ref) => ref.kind === "image");
    return (
        <section className="wb-video-summary">
            <header>
                <h3>{shots.length ? `分镜预览 · ${shots.length} 段` : "脚本预览"}</h3>
                <button type="button" className="wb-stage-link" onClick={onEdit}>
                    <PenLine /> 编辑脚本
                </button>
            </header>
            {shots.length ? (
                <ol>
                    {shots.map((shot, index) => {
                        const image = images[shotImageNumbers(shot)[0] - 1];
                        const visual =
                            shot.fields
                                .filter((field) => field.kind === "visual")
                                .map((field) => field.text)
                                .join(" ") || shot.fields[0]?.text;
                        const voice = shot.fields.find((field) => field.kind === "voice")?.text;
                        return (
                            <li key={index}>
                                {image?.previewUrl && <img src={image.previewUrl} alt={image.name} />}
                                <div>
                                    <strong>{shot.time}</strong>
                                    <p>{visual}</p>
                                    {voice && voice !== visual && <small>{voice}</small>}
                                </div>
                            </li>
                        );
                    })}
                </ol>
            ) : (
                <p>{prompt}</p>
            )}
        </section>
    );
}

export function VideoGuide({ prompt, references, settings, issue, onAdd, onEdit, onSettings, onDirector, tool, onReturn }: VideoGuideProps & { tool: WorkbenchTool | null; onReturn: () => void }) {
    const requiredSlot = missingWorkbenchInput(tool, references);
    const uploading = references.some((item) => item.uploading);
    const failed = references.some((item) => item.error);
    const scripted = Boolean(prompt.trim());
    const needsScript = workbenchPromptRequired(tool) && !scripted;
    const hasMedia = references.length > 0;
    const step = requiredSlot || uploading || failed || (!hasMedia && onAdd && needsScript) ? 1 : needsScript ? 2 : 3;
    const guidance =
        step === 3
            ? issue
                ? "请先解决下方提示，再生成视频。"
                : "核对设置后，点击「立即生成视频」。"
            : step === 2
              ? "写下希望看到的画面、动作和台词。"
              : requiredSlot || hasMedia
                ? "添加素材，写下脚本，再确认生成设置。"
                : "可以先添加素材，也可以直接写脚本。";
    const materialHint = failed
        ? "请移除失效或上传失败的素材"
        : uploading
          ? "正在上传素材…"
          : requiredSlot
            ? `请添加${requiredSlot.name || "所需素材"}`
            : hasMedia
              ? `已添加 ${references.length} 个素材`
              : onAdd
                ? "可选，建议添加商品图"
                : "当前使用文字生成";
    const steps = [
        { title: "添加素材", hint: materialHint, icon: Upload, onClick: failed ? onReturn : onAdd, complete: hasMedia && step > 1 },
        { title: "写脚本", hint: scripted ? "已填写" : needsScript ? "描述想拍的画面" : "选填", icon: PenLine, onClick: onEdit, complete: scripted },
        { title: "生成设置", hint: settings, icon: SlidersHorizontal, onClick: onSettings, complete: false },
    ];
    return (
        <div className="wb-video-guide">
            <section className="wb-video-steps" aria-label="视频创作步骤">
                <header>
                    <div>
                        <h2>{step === 3 ? "确认视频设置" : "开始创作视频"}</h2>
                        <p>{guidance}</p>
                    </div>
                    <span className="wb-video-counter" aria-label={`第 ${step} 步，共 3 步`}>
                        <b>0{step}</b> / 03
                    </span>
                </header>
                <ol>
                    {steps.map(({ title, hint, icon: Icon, onClick, complete }, index) => (
                        <li key={title} aria-current={step === index + 1 ? "step" : undefined}>
                            <button type="button" onClick={onClick} disabled={!onClick}>
                                <span className="wb-video-step-index">{complete ? <Check size={15} /> : `0${index + 1}`}</span>
                                <span className="wb-video-step-content">
                                    <strong>{title}</strong>
                                    <small>{hint}</small>
                                    {index === 0 && hasMedia && (
                                        <span className="wb-video-materials">
                                            {references.slice(0, 5).map((ref) => (
                                                <span key={ref.id} title={ref.name}>
                                                    {ref.error || !ref.previewUrl ? <ImageOff size={15} /> : ref.kind === "image" ? <img src={ref.previewUrl} alt={ref.name} /> : ref.kind === "audio" ? <Music2 size={15} /> : <Film size={15} />}
                                                </span>
                                            ))}
                                            {references.length > 5 && <span>+{references.length - 5}</span>}
                                        </span>
                                    )}
                                </span>
                                {onClick && <Icon size={17} aria-hidden />}
                            </button>
                        </li>
                    ))}
                </ol>
                {issue && step === 3 && (
                    <p className="wb-video-issue" role="status">
                        {issue}
                    </p>
                )}
            </section>
            {scripted && <ScriptSummary prompt={prompt} references={references} onEdit={onEdit} />}
            {onDirector && (
                <button type="button" className="wb-video-director" onClick={onDirector}>
                    <span className="wb-video-art" aria-hidden>
                        <FileText />
                        <Clapperboard />
                        <Sparkles />
                    </span>
                    <span>
                        <strong>智能编导</strong>
                        <small>从商品图提炼卖点，规划镜头和台词。</small>
                        <span className="wb-video-director-action">
                            {scripted ? "打开智能编导" : "帮我写脚本"} <ArrowRight size={15} />
                        </span>
                    </span>
                </button>
            )}
            <button type="button" className="wb-chip wb-video-return" onClick={onReturn}>
                返回创作 <ArrowRight size={15} />
            </button>
        </div>
    );
}
