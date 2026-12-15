import { ChevronLeft, ChevronRight, CircleAlert, LoaderCircle, Play, RefreshCw, SquarePen } from "lucide-react";
import { useState } from "react";
import { AntTooltip as Tooltip } from "@/components/ui/base/tooltip/ant-tooltip";
import { RelativeTime } from "@/components/ui/product/relative-time";
import { cn } from "@/lib/utils";
import type { GenerationTask } from "@/services/api/task-center";
import type { VideoToolInput, VideoToolOperation } from "@/services/api/video-tools";
import { VIDEO_TOOL_META, sceneLabel } from "./video-processing-helpers";
import { isActiveWorkbenchTask, parseWorkbenchInput, workbenchTaskStateLabel } from "./workbench-batches";

type QueueFilter = "all" | "done" | "active" | "failed";

function isFailedTask(task: GenerationTask) {
    return task.status === "failed" || task.status === "cancelled";
}

function taskSummary(task: GenerationTask, operation: VideoToolOperation) {
    const snapshot = parseWorkbenchInput(task.inputJson)?.metadata?.videoTool as VideoToolInput | undefined;
    if (!snapshot) return VIDEO_TOOL_META[operation].shortTitle;
    if (operation === "enhance") {
        return [snapshot.resolution?.toUpperCase(), snapshot.version === "pro" ? "专业版" : "标准版", snapshot.scene ? sceneLabel(snapshot.scene) : ""].filter(Boolean).join(" · ");
    }
    const count = snapshot.regions?.length || 0;
    return count > 0 ? `${VIDEO_TOOL_META[operation].shortTitle} · ${count} 个选区` : VIDEO_TOOL_META[operation].shortTitle;
}

function statusText(task: GenerationTask) {
    if (task.status === "running" && task.progress) return `生成中 ${Math.round(task.progress)}%`;
    return workbenchTaskStateLabel(task);
}

export function VideoProcessingQueue({
    operation,
    history,
    historyError,
    selectedTaskId,
    collapsed,
    busy,
    onToggleCollapse,
    onRefresh,
    onSelectTask,
    onReuseTask,
}: {
    operation: VideoToolOperation;
    history: GenerationTask[];
    historyError: string;
    selectedTaskId?: string;
    collapsed: boolean;
    busy: string;
    onToggleCollapse: () => void;
    onRefresh: () => void;
    onSelectTask: (task: GenerationTask) => void;
    onReuseTask: (task: GenerationTask) => void;
}) {
    const [filter, setFilter] = useState<QueueFilter>("all");
    const queuedCount = history.filter((task) => task.status === "queued").length;
    const runningCount = history.filter((task) => task.status === "running").length;
    const failedCount = history.filter(isFailedTask).length;
    const activeTotal = queuedCount + runningCount;

    const visible = history.filter((task) => {
        if (filter === "done") return task.status === "succeeded";
        if (filter === "active") return isActiveWorkbenchTask(task);
        if (filter === "failed") return isFailedTask(task);
        return true;
    });

    if (collapsed) {
        return (
            <aside className="wb-queue vp-queue is-collapsed" aria-label="任务队列（已收起）">
                <span className="sr-only">任务队列</span>
                <div className="wb-queue-rail-top">
                    <Tooltip title="展开任务队列" placement="left">
                        <button type="button" className="wb-icon-button" data-icon-only aria-label="展开任务队列" onClick={onToggleCollapse}>
                            <ChevronLeft />
                        </button>
                    </Tooltip>
                    <Tooltip title="刷新任务记录" placement="left">
                        <button type="button" className="wb-icon-button" data-icon-only aria-label="刷新任务记录" onClick={onRefresh}>
                            <RefreshCw />
                        </button>
                    </Tooltip>
                    {activeTotal > 0 ? <span className="wb-queue-rail-count is-active">{activeTotal}</span> : null}
                </div>

                {history.length > 0 ? (
                    <div className="wb-queue-rail-thumbs" role="list" aria-label="最近处理记录">
                        {history.slice(0, 12).map((task) => {
                            const selected = task.id === selectedTaskId;
                            const isActive = isActiveWorkbenchTask(task);
                            const isFailed = isFailedTask(task);
                            return (
                                <Tooltip key={task.id} title={`${taskSummary(task, operation)} · ${statusText(task)}`} placement="left">
                                    <button
                                        type="button"
                                        role="listitem"
                                        aria-label={taskSummary(task, operation)}
                                        aria-pressed={selected}
                                        disabled={Boolean(busy)}
                                        className={cn("wb-queue-rail-thumb", selected && "is-active", isActive && "is-running", isFailed && "is-failed")}
                                        onClick={() => onSelectTask(task)}
                                    >
                                        {isActive ? <LoaderCircle className="wb-spin" /> : isFailed ? <CircleAlert /> : <Play />}
                                    </button>
                                </Tooltip>
                            );
                        })}
                    </div>
                ) : (
                    <>
                        <button type="button" className="wb-queue-rail-label" onClick={onToggleCollapse}>
                            任务队列
                        </button>
                        <span className="wb-queue-rail-count">0</span>
                    </>
                )}
            </aside>
        );
    }

    return (
        <aside className="wb-queue vp-queue" aria-label="任务队列">
            <header className="wb-queue-head">
                <div className="wb-queue-title-wrap">
                    <h2>任务队列</h2>
                </div>
                <div className="wb-queue-head-actions">
                    <Tooltip title="刷新任务">
                        <button type="button" className="wb-icon-button" data-icon-only aria-label="刷新任务记录" onClick={onRefresh}>
                            <RefreshCw />
                        </button>
                    </Tooltip>
                    <button type="button" className="wb-queue-collapse" aria-label="收起任务队列" onClick={onToggleCollapse}>
                        <span>收起</span>
                        <ChevronRight />
                    </button>
                </div>
            </header>

            <div className="wb-queue-counts" role="status">
                <span>
                    排队中 <strong>{queuedCount}</strong>
                </span>
                <span>
                    生成中 <strong>{runningCount}</strong>
                </span>
            </div>

            {history.length > 0 || filter !== "all" ? (
                <div className="wb-queue-controls">
                    <div className="wb-queue-filters" role="group" aria-label="筛选任务">
                        {[
                            { key: "all", label: "全部" },
                            { key: "done", label: "已完成" },
                            { key: "active", label: "进行中" },
                            ...(failedCount > 0 || filter === "failed" ? [{ key: "failed", label: `失败 ${failedCount}` }] : []),
                        ].map((item) => (
                            <button
                                key={item.key}
                                type="button"
                                className={cn("wb-queue-filter-btn", filter === item.key && "is-active")}
                                aria-pressed={filter === item.key}
                                onClick={() => setFilter(item.key as QueueFilter)}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>
                </div>
            ) : null}

            <div className="wb-queue-list">
                {historyError ? (
                    <p role="alert" className="vp-queue-note">
                        {historyError}
                    </p>
                ) : null}
                {!visible.length ? (
                    <div className="wb-queue-empty">{history.length ? "当前筛选下暂无记录" : "处理完成后的视频会出现在这里"}</div>
                ) : (
                    <div className="wb-queue-grid">
                        {visible.map((task) => {
                            const selected = task.id === selectedTaskId;
                            const isActive = isActiveWorkbenchTask(task);
                            const isFailed = isFailedTask(task);
                            const summary = taskSummary(task, operation);
                            return (
                                <div key={task.id} className={cn("wb-queue-item", selected && "is-active", isFailed && "is-failed")}>
                                    <button type="button" className="wb-queue-select" aria-pressed={selected} disabled={Boolean(busy)} onClick={() => onSelectTask(task)}>
                                        <span className="wb-queue-card-thumb" aria-hidden="true">
                                            {isActive ? <LoaderCircle className="wb-spin" /> : isFailed ? <CircleAlert /> : <Play />}
                                        </span>
                                        <span className="wb-queue-copy">
                                            <strong>{summary}</strong>
                                            <small className={cn("wb-queue-status", isActive && "is-running", isFailed && "is-error")}>{statusText(task)}</small>
                                            <small>
                                                <RelativeTime value={task.createdAt} />
                                            </small>
                                        </span>
                                    </button>
                                    <div className="wb-queue-card-actions">
                                        <Tooltip title="载入原片与参数">
                                            <button type="button" className="wb-icon-button wb-queue-reuse" aria-label="复用参数" disabled={Boolean(busy)} onClick={() => onReuseTask(task)}>
                                                <SquarePen />
                                            </button>
                                        </Tooltip>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </aside>
    );
}
