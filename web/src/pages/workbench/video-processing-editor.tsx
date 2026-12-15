import { Button } from "antd";
import { ArrowLeft, Crop, EyeOff, Film, FolderOpen, Hand, Monitor, Plus, RotateCcw, Sparkles, Upload, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { AntTooltip as Tooltip } from "@/components/ui/base/tooltip/ant-tooltip";
import { cn } from "@/lib/utils";
import type { Region, ToolSetting, VideoQuote, VideoToolOperation } from "@/services/api/video-tools";
import { VideoEnhanceControls } from "./video-enhance-controls";
import {
    VIDEO_TOOL_META,
    formatAspectRatio,
    formatCredits,
    formatDurationShort,
    formatFileSize,
    formatRegionCoords,
    type VideoGuideStep,
} from "./video-processing-helpers";
import { VideoRegionEditor } from "./video-region-editor";

export type VideoSourceState = {
    selection: number;
    resourceId: string;
    name: string;
    url: string;
    bytes: number;
    width?: number;
    height?: number;
};

function GuideIcon({ icon }: { icon: VideoGuideStep["icon"] }) {
    if (icon === "film") return <Film />;
    if (icon === "crop") return <Crop />;
    if (icon === "move") return <Hand />;
    if (icon === "eyeOff") return <EyeOff />;
    if (icon === "monitor") return <Monitor />;
    return <Sparkles />;
}

export function VideoProcessingEditor({
    operation,
    tool,
    source,
    spec,
    sourceFps,
    boxes,
    activeBox,
    version,
    resolution,
    scene,
    fps,
    busy,
    submitting,
    blocked,
    overLimit,
    quoting,
    liveQuote,
    quoteError,
    onReset,
    onPickLocalFile,
    onOpenPicker,
    onDropFiles,
    onBoxesChange,
    onActiveBoxChange,
    onAddBox,
    onRemoveBox,
    onResetBoxes,
    onVideoSpec,
    onVersionChange,
    onResolutionChange,
    onSceneChange,
    onFpsChange,
    onSubmit,
}: {
    operation: VideoToolOperation;
    tool: ToolSetting;
    source?: VideoSourceState;
    spec: { w: number; h: number; seconds: number };
    sourceFps?: number;
    boxes: Region[];
    activeBox: number;
    version: "standard" | "pro";
    resolution: string;
    scene: string;
    fps: number;
    busy: string;
    submitting: boolean;
    blocked: boolean;
    overLimit: boolean;
    quoting: boolean;
    liveQuote?: VideoQuote;
    quoteError?: string;
    onReset: () => void;
    onPickLocalFile: () => void;
    onOpenPicker: () => void;
    onDropFiles: (files: FileList | null) => void;
    onBoxesChange: (regions: Region[]) => void;
    onActiveBoxChange: (index: number) => void;
    onAddBox: () => void;
    onRemoveBox: (index: number) => void;
    onResetBoxes: () => void;
    onVideoSpec: (w: number, h: number, seconds: number) => void;
    onVersionChange: (value: "standard" | "pro") => void;
    onResolutionChange: (value: string) => void;
    onSceneChange: (value: string) => void;
    onFpsChange: (value: number) => void;
    onSubmit: () => void;
}) {
    const [dragging, setDragging] = useState(false);
    const meta = VIDEO_TOOL_META[operation];
    const enhance = operation === "enhance";
    const limit = tool.maxRegions || 0;
    const shortEdge = Math.min(spec.w, spec.h);
    const longEdge = Math.max(spec.w, spec.h);
    const guides = meta.guides(tool.maxSeconds);

    const metadataParts = [
        formatDurationShort(spec.seconds),
        formatAspectRatio(spec.w, spec.h),
        spec.w > 0 && spec.h > 0 ? `${spec.w}×${spec.h}` : "",
        sourceFps && sourceFps > 0 ? `${Math.round(sourceFps)}fps` : "",
        source ? formatFileSize(source.bytes) : "",
    ].filter(Boolean);

    let estimateText = "预计 -- 积分";
    if (!blocked && !overLimit) {
        if (quoting) estimateText = "预计 计算中…";
        else if (liveQuote) {
            estimateText = !liveQuote.billingMode && liveQuote.maxChargeMicrocredits <= 0 ? "免费" : `预计 ${formatCredits(liveQuote.maxChargeMicrocredits)} 积分`;
        }
    }

    const ctaDisabled = blocked || overLimit || Boolean(busy && !submitting);

    return (
        <aside className="wb-composer vp-editor" aria-label={`${meta.panelTitle}编辑区`}>
            <header className="wb-composer-head vp-editor-head">
                <div className="wb-composer-head-left">
                    <Link to="/create" aria-label="返回首页" className="wb-icon-button">
                        <ArrowLeft />
                    </Link>
                    <h1 className="wb-composer-title">{meta.panelTitle}</h1>
                </div>
                <div className="wb-composer-head-actions">
                    <button type="button" className="wb-new-btn" onClick={onReset} disabled={Boolean(busy)}>
                        <Plus />
                        <span>新建</span>
                    </button>
                </div>
            </header>

            <div className="wb-composer-body vp-editor-body">
                <div className="vp-media-card">
                    {source ? (
                        <>
                            <div className="vp-media-head">
                                <div className="vp-media-meta">
                                    <strong title={source.name}>{source.name}</strong>
                                    <small>{metadataParts.join(" · ") || "正在读取视频信息…"}</small>
                                </div>
                                <div className="flex items-center gap-1">
                                    {!enhance && boxes.length > 0 && (
                                        <Tooltip title="重置选框">
                                            <button type="button" className="wb-icon-button" aria-label="重置选框" disabled={Boolean(busy)} onClick={onResetBoxes}>
                                                <RotateCcw />
                                            </button>
                                        </Tooltip>
                                    )}
                                    <Tooltip title="更换视频">
                                        <button type="button" className="wb-icon-button" aria-label="更换视频" disabled={Boolean(busy)} onClick={onOpenPicker}>
                                            <Upload />
                                        </button>
                                    </Tooltip>
                                </div>
                            </div>

                            <VideoRegionEditor
                                key={source.selection}
                                url={source.url}
                                limit={limit}
                                regions={boxes}
                                active={activeBox}
                                onActive={onActiveBoxChange}
                                onChange={onBoxesChange}
                                onSize={onVideoSpec}
                            />

                            {(overLimit || (!enhance && longEdge > 2048) || quoteError) && (
                                <div className="vp-media-alerts">
                                    {overLimit ? (
                                        <p role="alert" className="vp-media-alert is-danger">
                                            视频时长超过 {tool.maxSeconds} 秒上限，请剪辑或更换视频后再处理。
                                        </p>
                                    ) : null}
                                    {!enhance && longEdge > 2048 ? (
                                        <p className="vp-media-alert">原片超过 2K（长边 2048px），提交后将自动压缩至 2K 处理并保留原片。</p>
                                    ) : null}
                                    {quoteError ? (
                                        <p role="alert" className="vp-media-alert is-danger">
                                            {quoteError}
                                        </p>
                                    ) : null}
                                </div>
                            )}
                        </>
                    ) : (
                        <div
                            role="button"
                            tabIndex={0}
                            aria-label="上传或选择视频"
                            className={cn("vp-dropzone", dragging && "is-dragging")}
                            onClick={() => {
                                if (!busy) onOpenPicker();
                            }}
                            onKeyDown={(e) => {
                                if ((e.key === "Enter" || e.key === " ") && !busy) {
                                    e.preventDefault();
                                    onOpenPicker();
                                }
                            }}
                            onDragOver={(e) => {
                                e.preventDefault();
                                setDragging(true);
                            }}
                            onDragLeave={() => setDragging(false)}
                            onDrop={(e) => {
                                e.preventDefault();
                                setDragging(false);
                                if (!busy) onDropFiles(e.dataTransfer.files);
                            }}
                        >
                            <span className="vp-dropzone-icon" aria-hidden="true">
                                <Upload />
                            </span>
                            <strong className="vp-dropzone-title">上传视频</strong>
                            <p className="vp-dropzone-hint">{meta.uploadHint(tool.maxSeconds)}</p>
                            <div className="vp-dropzone-actions" onClick={(e) => e.stopPropagation()}>
                                <Button size="small" disabled={Boolean(busy)} icon={<Upload size={14} />} onClick={onPickLocalFile}>
                                    本地上传
                                </Button>
                                <Button size="small" disabled={Boolean(busy)} icon={<FolderOpen size={14} />} onClick={onOpenPicker}>
                                    我的资产
                                </Button>
                            </div>
                        </div>
                    )}
                </div>

                {operation === "watermark_remove" && source ? (
                    <div className="vp-watermark-bar" role="region" aria-label="水印选区管理">
                        {boxes.map((region, index) => {
                            const active = index === activeBox;
                            const canDelete = boxes.length > 1;
                            return (
                                <div key={index} className={cn("vp-wm-chip", active && "is-active")}>
                                    <button type="button" className="vp-wm-chip-select" onClick={() => onActiveBoxChange(index)}>
                                        <strong>水印区 {index + 1}</strong>
                                        <span>{formatRegionCoords(region)}</span>
                                    </button>
                                    <button
                                        type="button"
                                        className="vp-wm-chip-del"
                                        aria-label={`删除区域 ${index + 1}`}
                                        disabled={!canDelete}
                                        onClick={() => onRemoveBox(index)}
                                    >
                                        <X size={13} />
                                    </button>
                                </div>
                            );
                        })}
                        {boxes.length < limit ? (
                            <button type="button" className="vp-wm-add" aria-label="新增水印区" onClick={onAddBox}>
                                <Plus size={16} />
                            </button>
                        ) : null}
                    </div>
                ) : null}

                <section className="vp-guide-card" aria-label="操作指引">
                    <h2 className="vp-guide-title">操作指引</h2>
                    <ol className="vp-guide-list">
                        {guides.map((step, index) => (
                            <li key={step.title} className="vp-guide-item">
                                <span className="vp-guide-num" aria-hidden="true">
                                    {index + 1}
                                </span>
                                <div className="vp-guide-copy">
                                    <span className="vp-guide-step-head">
                                        <GuideIcon icon={step.icon} />
                                        <span>{step.title}</span>
                                    </span>
                                    <p>{step.description}</p>
                                </div>
                            </li>
                        ))}
                    </ol>
                </section>
            </div>

            <div className="wb-composer-dock vp-editor-dock">
                {enhance ? (
                    <VideoEnhanceControls
                        tool={tool}
                        hasSource={Boolean(source)}
                        shortEdge={shortEdge}
                        sourceFps={sourceFps}
                        version={version}
                        resolution={resolution}
                        scene={scene}
                        fps={fps}
                        disabled={Boolean(busy)}
                        onVersionChange={onVersionChange}
                        onResolutionChange={onResolutionChange}
                        onSceneChange={onSceneChange}
                        onFpsChange={onFpsChange}
                    />
                ) : null}

                <footer className="wb-footer">
                    <Button type="primary" size="large" className="wb-submit is-full" loading={submitting} disabled={ctaDisabled} onClick={onSubmit}>
                        {operation === "subtitle_erase" ? <EyeOff /> : <Sparkles />}
                        <span className="wb-submit-main">{busy || meta.ctaVerb}</span>
                        <span className="wb-submit-meta">{estimateText}</span>
                    </Button>
                </footer>
            </div>
        </aside>
    );
}
