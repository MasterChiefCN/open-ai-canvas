import { Input } from "antd";
import { ChevronLeft, ChevronRight, CircleAlert, ImageOff, LoaderCircle, PenLine, RefreshCw, Search, Star } from "lucide-react";

import { AntTooltip as Tooltip } from "@/components/ui/base/tooltip/ant-tooltip";
import { RelativeTime } from "@/components/ui/product/relative-time";
import { cn } from "@/lib/utils";
import type { WorkbenchKind } from "@/services/api/workbench";

import { galleryBatchMatches, type GalleryBatch, type GalleryFilter } from "./workbench-gallery";

export function WorkbenchQueue({
    kind,
    batches,
    loading,
    collapsed,
    onToggleCollapse,
    selectedBatchKey,
    onSelectBatch,
    filter,
    onFilterChange,
    query,
    onQueryChange,
    onRefresh,
    favoriteKeys,
    onToggleFavorite,
    hasActiveToolOrDraft,
    draftTitle,
    historyCapped,
}: {
    kind: WorkbenchKind;
    batches: GalleryBatch[];
    loading: boolean;
    collapsed: boolean;
    onToggleCollapse: () => void;
    selectedBatchKey: string | null;
    onSelectBatch: (batchKey: string | null) => void;
    filter: GalleryFilter;
    onFilterChange: (filter: GalleryFilter) => void;
    query: string;
    onQueryChange: (query: string) => void;
    onRefresh: () => void;
    favoriteKeys: ReadonlySet<string>;
    onToggleFavorite: (batchKey: string) => void;
    hasActiveToolOrDraft: boolean;
    draftTitle: string;
    historyCapped: boolean;
}) {
    let queuedCount = 0;
    let runningCount = 0;
    for (const batch of batches) {
        if (batch.submitting && !batch.tasks.length) runningCount += 1;
        for (const task of batch.tasks) {
            if (task.status === "queued") queuedCount += 1;
            else if (task.status === "running") runningCount += 1;
        }
    }

    const visible = batches.filter((batch) => galleryBatchMatches(batch, filter, query));
    const failedBatches = batches.filter((batch) => galleryBatchMatches(batch, "failed", "")).length;

    if (collapsed) {
        return (
            <aside className="wb-queue is-collapsed" aria-label="任务队列（已收起）">
                <Tooltip title="展开任务队列" placement="left">
                    <button type="button" className="wb-icon-button" data-icon-only aria-label="展开任务队列" onClick={onToggleCollapse}>
                        <ChevronLeft />
                    </button>
                </Tooltip>
                <button type="button" className="wb-queue-rail-label" onClick={onToggleCollapse}>
                    任务队列
                </button>
                <span className={cn("wb-queue-rail-count", runningCount + queuedCount > 0 && "is-active")}>{runningCount + queuedCount > 0 ? runningCount + queuedCount : batches.length}</span>
            </aside>
        );
    }

    return (
        <aside className="wb-queue" aria-label="任务队列">
            <header className="wb-queue-head">
                <h2>任务队列</h2>
                <div className="wb-queue-head-actions">
                    <Tooltip title="刷新任务">
                        <button type="button" className="wb-icon-button" data-icon-only aria-label="刷新任务队列" onClick={onRefresh}>
                            <RefreshCw />
                        </button>
                    </Tooltip>
                    <button type="button" className="wb-queue-collapse" onClick={onToggleCollapse}>
                        <span>收起</span>
                        <ChevronRight />
                    </button>
                </div>
            </header>

            <div className="wb-queue-stats">
                <div className="wb-queue-stat">
                    <span>排队中</span>
                    <strong>{queuedCount}</strong>
                </div>
                <div className="wb-queue-stat">
                    <span>生成中</span>
                    <strong className={cn(runningCount > 0 && "is-active")}>{runningCount}</strong>
                </div>
            </div>

            <div className="wb-queue-controls">
                <div className="wb-queue-filters" role="group" aria-label="筛选任务">
                    {[{ key: "all", label: "全部" }, { key: "done", label: "已完成" }, { key: "active", label: "进行中" }, ...(failedBatches ? [{ key: "failed", label: `失败 ${failedBatches}` }] : [])].map((item) => (
                        <button key={item.key} type="button" className={cn("wb-queue-filter-btn", filter === item.key && "is-active")} onClick={() => onFilterChange(item.key as GalleryFilter)}>
                            {item.label}
                        </button>
                    ))}
                </div>
                <Input size="small" allowClear className="wb-queue-search" prefix={<Search className="size-3.5" />} placeholder="搜索记录" aria-label="搜索历史任务" value={query} onChange={(event) => onQueryChange(event.target.value)} />
            </div>

            <div className="wb-queue-list">
                <button type="button" className={cn("wb-queue-item is-draft", selectedBatchKey === null && "is-active")} onClick={() => onSelectBatch(null)}>
                    <span className="wb-queue-thumb is-draft">
                        <PenLine />
                    </span>
                    <span className="wb-queue-copy">
                        <strong>编辑中</strong>
                        <small>{hasActiveToolOrDraft ? draftTitle : "新创作引导"}</small>
                    </span>
                </button>

                {loading && !batches.length ? (
                    <div className="wb-queue-empty">正在读取记录…</div>
                ) : !visible.length ? (
                    <div className="wb-queue-empty">{batches.length ? "当前筛选下暂无记录" : `生成后的${kind === "image" ? "图片" : "视频"}会出现在这里`}</div>
                ) : (
                    visible.map((batch) => {
                        const selected = selectedBatchKey === batch.key;
                        const cover = batch.outputs[0];
                        const isActive = batch.submitting || batch.counts.active > 0;
                        const isFailed = !batch.outputs.length && !isActive && (batch.counts.failed > 0 || batch.resumable > 0);
                        const isFav = favoriteKeys.has(batch.key);
                        const title = batch.toolName || batch.prompt.replace(/\s+/g, " ").trim().slice(0, 20) || "自由创作";

                        return (
                            <div
                                key={batch.key}
                                role="button"
                                tabIndex={0}
                                className={cn("wb-queue-item", selected && "is-active", isFailed && "is-failed")}
                                onClick={() => onSelectBatch(batch.key)}
                                onKeyDown={(event) => {
                                    if (event.target !== event.currentTarget) return;
                                    if (event.key === "Enter" || event.key === " ") {
                                        event.preventDefault();
                                        onSelectBatch(batch.key);
                                    }
                                }}
                            >
                                <span className="wb-queue-thumb">
                                    {cover?.thumbUrl ? (
                                        <img src={cover.thumbUrl} alt="" loading="lazy" />
                                    ) : cover?.kind === "video" ? (
                                        <video src={cover.url} muted playsInline preload="metadata" />
                                    ) : isActive ? (
                                        <LoaderCircle className="wb-spin" />
                                    ) : isFailed ? (
                                        <CircleAlert />
                                    ) : (
                                        <ImageOff />
                                    )}
                                    {batch.outputs.length > 1 ? <span className="wb-queue-count-badge">+{batch.outputs.length}</span> : null}
                                </span>
                                <span className="wb-queue-copy">
                                    <strong>{title}</strong>
                                    <small>{isActive ? <span className="is-running">生成中</span> : isFailed ? <span className="is-error">未完成 · 可重试</span> : <RelativeTime value={batch.createdAt} />}</small>
                                </span>
                                {batch.outputs.length ? (
                                    <button
                                        type="button"
                                        className={cn("wb-queue-star", isFav && "is-active")}
                                        aria-label={isFav ? "取消收藏" : "收藏"}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            onToggleFavorite(batch.key);
                                        }}
                                    >
                                        <Star fill={isFav ? "currentColor" : "none"} />
                                    </button>
                                ) : null}
                            </div>
                        );
                    })
                )}
                {historyCapped ? <p className="wb-queue-end">仅展示最近 100 条记录</p> : null}
            </div>
        </aside>
    );
}
