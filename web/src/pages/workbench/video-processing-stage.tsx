import { Button } from "antd";
import { CircleAlert, Download, FolderPlus, LoaderCircle, RefreshCw, SquarePen, Video } from "lucide-react";
import { useState } from "react";
import { RelativeTime } from "@/components/ui/product/relative-time";
import type { GenerationTask } from "@/services/api/task-center";
import type { VideoToolInput, VideoToolOperation } from "@/services/api/video-tools";
import { VIDEO_TOOL_META, sceneLabel, videoFrameStyle } from "./video-processing-helpers";
import { isActiveWorkbenchTask, parseWorkbenchInput, workbenchTaskStateLabel } from "./workbench-batches";

export type VideoOutputMedia = {
    url: string;
    id?: string;
    storageKey?: string;
    width?: number;
    height?: number;
};

function taskTags(task: GenerationTask, operation: VideoToolOperation) {
    const snapshot = parseWorkbenchInput(task.inputJson)?.metadata?.videoTool as VideoToolInput | undefined;
    if (!snapshot) return [];
    if (operation === "enhance") {
        return [snapshot.version === "pro" ? "专业版" : "标准版", snapshot.resolution ? snapshot.resolution.toUpperCase() : "", snapshot.scene ? sceneLabel(snapshot.scene) : "", snapshot.fps ? `${snapshot.fps}fps` : ""].filter(Boolean);
    }
    const count = snapshot.regions?.length || 0;
    return count > 0 ? [`${count} 个选区`] : [];
}

export function VideoProcessingStage({
    operation,
    current,
    output,
    outputSize,
    outputError,
    busy,
    onOutputMeta,
    onOutputError,
    onRefresh,
    onDownload,
    onSaveAsset,
    onReuseTask,
    onBackToEdit,
}: {
    operation: VideoToolOperation;
    current?: GenerationTask;
    output?: VideoOutputMedia;
    outputSize: string;
    outputError: string;
    busy: string;
    onOutputMeta: (sizeText: string) => void;
    onOutputError: (errText: string) => void;
    onRefresh: () => void;
    onDownload: () => void;
    onSaveAsset: () => void;
    onReuseTask: (task: GenerationTask) => void;
    onBackToEdit?: () => void;
}) {
    const meta = VIDEO_TOOL_META[operation];
    const isActive = Boolean(current && isActiveWorkbenchTask(current));
    const tags = current ? taskTags(current, operation) : [];
    const [playback, setPlayback] = useState<{ url: string; ratio: number }>();
    const outputRatio = output?.width && output.height ? output.width / output.height : undefined;

    return (
        <section className="wb-stage vp-stage" aria-label="处理结果预览">
            <div className="vp-stage-body">
                {!current ? (
                    <div className="vp-stage-empty">
                        <span className="vp-stage-empty-icon" aria-hidden="true">
                            <Video />
                        </span>
                        <p>{meta.emptyPreviewText}</p>
                    </div>
                ) : output ? (
                    <div className="wb-stage-detail">
                        <header className="wb-stage-meta">
                            <div className="wb-stage-meta-info">
                                <strong>{meta.shortTitle}成片</strong>
                                <RelativeTime value={current.createdAt} />
                                {tags.map((tag) => (
                                    <span key={tag} className="wb-tag">
                                        {tag}
                                    </span>
                                ))}
                            </div>
                        </header>

                        <div className="vp-stage-video-wrap" data-backdrop="darkroom">
                            <video
                                key={output.url}
                                src={output.url}
                                style={videoFrameStyle(playback?.url === output.url ? playback.ratio : outputRatio)}
                                controls
                                playsInline
                                onError={() => onOutputError("暂时无法播放，可下载原文件或稍后重新打开记录。")}
                                onLoadedMetadata={(e) => {
                                    const el = e.currentTarget;
                                    if (el.videoWidth && el.videoHeight) setPlayback({ url: output.url, ratio: el.videoWidth / el.videoHeight });
                                    const w = output.width || el.videoWidth;
                                    const h = output.height || el.videoHeight;
                                    const sizeParts = [w && h ? `${w} × ${h}` : "", Number.isFinite(el.duration) && el.duration > 0 ? `${el.duration.toFixed(2)} s` : ""].filter(Boolean);
                                    onOutputMeta(sizeParts.join(" · "));
                                }}
                            />
                        </div>

                        <footer className="wb-stage-dock">
                            <div className="wb-stage-dock-left">
                                <Button type="primary" icon={<Download size={15} />} loading={busy === "正在下载"} disabled={Boolean(busy)} onClick={onDownload}>
                                    下载成片
                                </Button>
                                {output.id ? (
                                    <Button icon={<FolderPlus size={15} />} loading={busy === "正在保存"} disabled={Boolean(busy)} onClick={onSaveAsset}>
                                        保存到资产
                                    </Button>
                                ) : null}
                                <Button icon={<SquarePen size={15} />} disabled={Boolean(busy)} onClick={() => onReuseTask(current)}>
                                    复用参数
                                </Button>
                            </div>
                            {outputSize ? <span className="vp-stage-meta-right">{outputSize}</span> : null}
                        </footer>
                    </div>
                ) : isActive ? (
                    <div className="wb-stage-state-wrap">
                        <div className="wb-stage-progress-card">
                            <LoaderCircle className="wb-spin" />
                            <strong>{workbenchTaskStateLabel(current)}</strong>
                            <small>进度 {Math.round(current.progress || 0)}% · 可以离开页面或继续提交新任务</small>
                            <div className="wb-stage-progress-bar">
                                <span style={{ width: `${Math.max(4, Math.round(current.progress || 0))}%` }} />
                            </div>
                            <div className="wb-stage-state-actions">
                                <Button size="small" icon={<RefreshCw size={13} />} onClick={onRefresh}>
                                    刷新进度
                                </Button>
                                {onBackToEdit ? (
                                    <Button size="small" onClick={onBackToEdit}>
                                        返回编辑
                                    </Button>
                                ) : null}
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="wb-stage-state-wrap">
                        <div className="wb-stage-error-card">
                            <CircleAlert />
                            <strong>{current.status === "succeeded" ? "成片暂不可用" : workbenchTaskStateLabel(current)}</strong>
                            <p>{outputError || current.error || "可尝试刷新记录，或复用原片与参数重新提交。"}</p>
                            <div className="wb-stage-state-actions">
                                <Button type="primary" size="small" icon={<RefreshCw size={13} />} onClick={onRefresh}>
                                    刷新成片
                                </Button>
                                <Button size="small" icon={<SquarePen size={13} />} disabled={Boolean(busy)} onClick={() => onReuseTask(current)}>
                                    复用参数
                                </Button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </section>
    );
}
