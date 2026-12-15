import { Popover } from "antd";
import { Check, ChevronDown, SlidersHorizontal, Sparkles } from "lucide-react";
import { useState } from "react";
import { resolutions, type ToolSetting } from "@/services/api/video-tools";
import { cn } from "@/lib/utils";
import { ENHANCE_SCENES, isFpsDisabled, isResolutionDisabled, sceneLabel } from "./video-processing-helpers";

const VERSION_OPTIONS = [
    { value: "standard", label: "标准版", description: "清晰度稳定提升 · 高性价比" },
    { value: "pro", label: "专业版", description: "细节重绘更强 · 适合精修" },
] as const;

export function VideoEnhanceControls({
    tool,
    hasSource,
    shortEdge,
    sourceFps,
    version,
    resolution,
    scene,
    fps,
    disabled,
    onVersionChange,
    onResolutionChange,
    onSceneChange,
    onFpsChange,
}: {
    tool: ToolSetting;
    hasSource: boolean;
    shortEdge: number;
    sourceFps?: number;
    version: "standard" | "pro";
    resolution: string;
    scene: string;
    fps: number;
    disabled?: boolean;
    onVersionChange: (value: "standard" | "pro") => void;
    onResolutionChange: (value: string) => void;
    onSceneChange: (value: string) => void;
    onFpsChange: (value: number) => void;
}) {
    const [versionOpen, setVersionOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);

    const versionLabel = version === "pro" ? "专业版" : "标准版";
    const summaryText = `${resolution.toUpperCase()} · ${sceneLabel(scene)} · ${fps ? `${fps}fps` : "无"}`;

    const versionPopoverContent = (
        <div className="vp-popover-body" role="radiogroup" aria-label="增强版本">
            <div className="vp-popover-head">
                <span>增强版本</span>
                <small>按输出规格与时长计费</small>
            </div>
            <div className="vp-opt-grid-2">
                {VERSION_OPTIONS.map((option) => {
                    const optionDisabled = option.value === "standard" ? !tool.standard.enabled : !tool.pro.enabled;
                    const active = version === option.value;
                    return (
                        <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            disabled={optionDisabled}
                            className={cn("vp-opt-card is-detailed", active && "is-active")}
                            onClick={() => {
                                onVersionChange(option.value);
                                setVersionOpen(false);
                            }}
                        >
                            <span>{option.label}</span>
                            <small>{option.description}</small>
                            {active ? (
                                <span className="vp-opt-check" aria-hidden="true">
                                    <Check />
                                </span>
                            ) : null}
                        </button>
                    );
                })}
            </div>
        </div>
    );

    const settingsPopoverContent = (
        <div className="vp-popover-body">
            <div className="vp-popover-section" role="radiogroup" aria-label="分辨率">
                <div className="vp-popover-head">
                    <span>分辨率</span>
                    <small>{hasSource && shortEdge > 0 ? `原片短边 ${shortEdge}px · 已锁定不低于原片规格` : "上传视频后解锁可选规格"}</small>
                </div>
                <div className="vp-opt-grid-4">
                    {resolutions.map((res, index) => {
                        const resDisabled = isResolutionDisabled(index, shortEdge, hasSource);
                        const active = resolution === res;
                        return (
                            <button
                                key={res}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                disabled={resDisabled}
                                className={cn("vp-opt-card", active && "is-active")}
                                onClick={() => onResolutionChange(res)}
                            >
                                <span>{res.toUpperCase()}</span>
                                {active ? (
                                    <span className="vp-opt-check" aria-hidden="true">
                                        <Check />
                                    </span>
                                ) : null}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="vp-popover-section" role="radiogroup" aria-label="场景">
                <div className="vp-popover-head">
                    <span>场景</span>
                </div>
                <div className="vp-opt-grid-4">
                    {ENHANCE_SCENES.map((item) => {
                        const active = scene === item.value;
                        return (
                            <button
                                key={item.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={cn("vp-opt-card", active && "is-active")}
                                onClick={() => onSceneChange(item.value)}
                            >
                                <span>{item.label}</span>
                                {active ? (
                                    <span className="vp-opt-check" aria-hidden="true">
                                        <Check />
                                    </span>
                                ) : null}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="vp-popover-section" role="radiogroup" aria-label="补帧">
                <div className="vp-popover-head">
                    <span>补帧</span>
                    {sourceFps && sourceFps > 0 ? <small>原片 {Math.round(sourceFps)}fps</small> : null}
                </div>
                <div className="vp-opt-grid-3">
                    {[{ value: 0, label: "无" }, ...(tool.fps || []).map((value) => ({ value, label: `${value}fps` }))].map((option) => {
                        const active = fps === option.value;
                        const fpsDisabled = isFpsDisabled(option.value, sourceFps);
                        return (
                            <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                disabled={fpsDisabled}
                                className={cn("vp-opt-card", active && "is-active")}
                                onClick={() => onFpsChange(option.value)}
                            >
                                <span>{option.label}</span>
                                {active ? (
                                    <span className="vp-opt-check" aria-hidden="true">
                                        <Check />
                                    </span>
                                ) : null}
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );

    return (
        <div className="vp-enhance-grid">
            <Popover
                open={versionOpen}
                onOpenChange={(open) => {
                    if (!disabled) setVersionOpen(open);
                }}
                trigger="click"
                placement="topLeft"
                arrow={false}
                classNames={{ root: "wb-spec-popover" }}
                content={versionPopoverContent}
            >
                <button type="button" className="vp-selector-trigger" data-open={versionOpen ? "true" : "false"} disabled={disabled} aria-label={`选择版本，当前为${versionLabel}`}>
                    <span className="vp-selector-icon" aria-hidden="true">
                        <Sparkles />
                    </span>
                    <span className="vp-selector-copy">
                        <span className="vp-selector-kicker">版本</span>
                        <span className="vp-selector-value">{versionLabel}</span>
                    </span>
                    <ChevronDown className="vp-selector-chevron" aria-hidden="true" />
                </button>
            </Popover>

            <Popover
                open={settingsOpen}
                onOpenChange={(open) => {
                    if (!disabled) setSettingsOpen(open);
                }}
                trigger="click"
                placement="topRight"
                arrow={false}
                classNames={{ root: "wb-spec-popover" }}
                content={settingsPopoverContent}
            >
                <button type="button" className="vp-selector-trigger" data-open={settingsOpen ? "true" : "false"} disabled={disabled} aria-label={`视频设置，当前为${summaryText}`}>
                    <span className="vp-selector-icon" aria-hidden="true">
                        <SlidersHorizontal />
                    </span>
                    <span className="vp-selector-copy">
                        <span className="vp-selector-kicker">视频设置</span>
                        <span className="vp-selector-value">{summaryText}</span>
                    </span>
                    <ChevronDown className="vp-selector-chevron" aria-hidden="true" />
                </button>
            </Popover>
        </div>
    );
}
