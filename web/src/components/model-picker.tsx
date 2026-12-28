import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, Sparkles, X } from "lucide-react";
import { Popover } from "antd";
import { usePopoverAnchorAlign } from "@/hooks/use-popover-anchor-align";

import { canvasThemes, type CanvasTheme } from "@/lib/canvas-theme";
import { modelCapabilityConfigFor, videoDraftCapabilityFor, videoDurationOptions } from "@/lib/model-capabilities";
import { compatibleModelInGroup, configuredModelDisplayName, modelCompatibilityError, resolveCompatibleModel, type DisplayModelGroup, type ModelRequirements } from "@/lib/model-selection";
import { groupModelsForPicker, isDirectSystemModel, modelChannelLabel, type ModelPickerGroup } from "@/lib/model-picker-groups";
import { cn } from "@/lib/utils";
import { modelDisplayName, modelIcon, modelOptionName, resolveModelChannel, selectableModelsByCapability, type AiConfig, type ModelCapability } from "@/stores/use-config-store";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { useModelCatalogStore } from "@/stores/use-model-catalog-store";
import { ModelLogo } from "@/components/model-logo";
import { ModelTags } from "@/components/model-tags";
import { referenceCapabilityTag } from "@/lib/model-tags";
import type { PublicChannelModelAvailability, PublicChannelModelAvailabilityRun } from "@/services/api/logical-models";

const DEFAULT_CHANNEL_LABEL = "官方渠道";
const SEARCH_THRESHOLD = 6;

type ModelPickerProps = {
    config: AiConfig;
    value?: string;
    onChange: (model: string) => void;
    capability?: ModelCapability;
    className?: string;
    popoverClassName?: string;
    fullWidth?: boolean;
    placeholder?: string;
    disabled?: boolean;
    onMissingConfig?: () => void;
    variant?: "default" | "creation";
    requirements?: ModelRequirements;
    showConfiguredModelName?: boolean;
    modelFilter?: (model: string) => boolean;
    /** 独立编辑或预览配置不读取当前会话的系统目录状态。 */
    catalogSource?: "session" | "provided";
    /** 调用方额外的不可选原因（例如短剧只能用平台模型）；返回非空串时选项置灰并显示原因。 */
    modelDisabledReason?: (model: string) => string;
    /** 将型号与渠道拆开显示，供调用方按可用空间收纳。 */
    adaptiveTrigger?: boolean;
    /** 工作台的窄触发器只显示简短型号，悬停时仍显示完整名称。 */
    compactLabel?: boolean;
    /** 仅视频节点使用：插件声明支持 videoDrafts 时的样片→成片模式。 */
    /** 节点面板内使用：菜单固定向下展开，不翻转/移位，可超出屏幕。 */
    fixedPlacement?: boolean;
    videoDraftMode?: boolean;
    onVideoDraftModeChange?: (enabled: boolean) => void;
};

type ResolvedOption = {
    modelGroup: DisplayModelGroup;
    selected: boolean;
    model?: string;
    displayModel: string;
    disabledReason: string;
    draftCapability: ReturnType<typeof videoDraftCapabilityFor>;
};

function videoDraftOptionLabel(modelLabel: string) {
    return `${modelLabel}（样片模式）`;
}

export function ModelPicker({
    config,
    value,
    onChange,
    capability,
    className,
    popoverClassName,
    fullWidth = false,
    placeholder = "选择模型",
    disabled = false,
    onMissingConfig,
    variant = "creation",
    requirements,
    showConfiguredModelName = false,
    modelFilter,
    catalogSource = "session",
    modelDisabledReason,
    adaptiveTrigger = false,
    compactLabel = false,
    fixedPlacement = false,
    videoDraftMode = false,
    onVideoDraftModeChange,
}: ModelPickerProps) {
    const userId = useUserStore((state) => state.user?.id);
    const catalogStatus = useModelCatalogStore((state) => state.status);
    const pickerId = useId();
    // 双保险：即使 store merge 写出非法 theme，这里也兜底到 dark，避免 "reading 'node'" 崩溃
    const rawTheme = useActiveTheme();
    const theme = (canvasThemes[rawTheme as keyof typeof canvasThemes] ?? canvasThemes.dark) as CanvasTheme;
    const [open, setOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const popoverOpen = open && !disabled;
    const popoverRef = usePopoverAnchorAlign(popoverOpen);
    const [availableHeight, setAvailableHeight] = useState(0);
    const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    // 画布编辑器里的弹窗要和节点面板同色；其余入口跟随工作台浮层表面。
    const [inSpatialWorkspace, setInSpatialWorkspace] = useState(false);
    useLayoutEffect(() => {
        setInSpatialWorkspace(Boolean(triggerRef.current?.closest(".app-spatial-workspace")));
    }, []);
    const options = useMemo(() => Array.from(new Set(selectableModelsByCapability(config, capability).filter((model) => Boolean(model) && (!modelFilter || modelFilter(model))))), [capability, config, modelFilter]);
    const usesSystemCatalog = catalogSource === "session" && (!config.channels.length || config.channels.some((channel) => channel.scope === "system"));
    const catalogRelevant = usesSystemCatalog && (!options.length || options.some((model) => resolveModelChannel(config, model).scope === "system"));
    const catalogPending = catalogRelevant && Boolean(userId) && catalogStatus !== "ready";
    const catalogMessage = catalogStatus === "loading" ? "正在加载模型…" : catalogStatus === "error" ? (options.length ? "模型列表刷新失败，仍可选择已加载模型。" : "模型列表加载失败，请重试。") : "模型列表尚未加载，请重试。";
    const retryCatalog = () => {
        // 按需加载，避免静态模型展示也初始化整个用户会话模块。
        void import("@/lib/user-session").then(({ refreshSystemChannels }) => refreshSystemChannels()).catch(() => {});
    };
    const getOptionGroups = useMemo(() => {
        let groups: ModelPickerGroup[] | undefined;
        return () => (groups ??= groupModelsForPicker(config, options));
    }, [config, options]);
    const optionGroups = popoverOpen ? getOptionGroups() : [];
    const storedCurrent = value?.trim() || "";
    // 参数档位会在选中模型后由调用方归一到其能力配置，不能因为旧模型留下的参数而禁止切换。
    const selectionRequirements = requirements ? { ...requirements, videoSeconds: undefined, imageSize: undefined, options: undefined } : undefined;
    const resolvedCurrent = isDirectSystemModel(config, storedCurrent) ? storedCurrent : resolveCompatibleModel(config, storedCurrent, selectionRequirements) || storedCurrent;
    // 旧画布可能保存过已下架或前端历史内置模型；它们不能重新进入当前可选目录。
    const current = options.includes(resolvedCurrent) ? resolvedCurrent : "";
    const creationVariant = variant === "creation";
    const currentChannel = current ? resolveModelChannel(config, current) : undefined;
    const isCurrentCustomChannel = Boolean(current && currentChannel && currentChannel.scope !== "system");
    const selectedVideoDraft = Boolean(videoDraftMode && current && videoDraftCapabilityFor(config, current));
    const compactTrigger = compactLabel && current ? compactModelTrigger(config, current, showConfiguredModelName, capability === "video") : null;
    const currentLabelParts = compactTrigger || (current ? triggerLabelParts(config, current, creationVariant || adaptiveTrigger, showConfiguredModelName) : null);

    useLayoutEffect(() => {
        if (!popoverOpen) return;
        const updateAvailableHeight = () => {
            const { top, bottom } = triggerRef.current!.getBoundingClientRect();
            setAvailableHeight(Math.max(top, window.innerHeight - bottom));
        };
        updateAvailableHeight();
        window.addEventListener("resize", updateAvailableHeight);
        window.addEventListener("scroll", updateAvailableHeight, true);
        return () => {
            window.removeEventListener("resize", updateAvailableHeight);
            window.removeEventListener("scroll", updateAvailableHeight, true);
        };
    }, [popoverOpen]);

    useEffect(() => {
        const closeOtherPicker = (event: Event) => {
            if ((event as CustomEvent<string>).detail !== pickerId) setOpen(false);
        };
        window.addEventListener("model-picker-open", closeOtherPicker);
        return () => window.removeEventListener("model-picker-open", closeOtherPicker);
    }, [pickerId]);

    useEffect(() => {
        if (!popoverOpen) return;
        // 画布拖拽从 pointerdown 开始，须在捕获阶段关闭 Portal 菜单，避免菜单与触发器分离。
        const closeOnOutsidePointer = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
            setOpen(false);
        };
        window.addEventListener("pointerdown", closeOnOutsidePointer, true);
        return () => window.removeEventListener("pointerdown", closeOnOutsidePointer, true);
    }, [popoverOpen]);

    const resolveGroupOption = (modelGroup: DisplayModelGroup): ResolvedOption => {
        const selected = modelGroup.models.includes(current);
        const usable = modelDisabledReason ? modelGroup.models.filter((item) => !modelDisabledReason(item)) : modelGroup.models;
        const model = usable.length ? compatibleModelInGroup(config, usable, selectionRequirements, selected ? current : undefined) : undefined;
        const displayModel = model || (selected ? current : modelGroup.models[0]);
        const disabledReason = model ? "" : usable.length ? modelCompatibilityError(config, usable[0], selectionRequirements) || "当前输入不符合该模型能力" : modelDisabledReason?.(modelGroup.models[0]) || "该模型不可用";
        const draftCapability = capability === "video" && model && onVideoDraftModeChange ? videoDraftCapabilityFor(config, displayModel) : undefined;
        return { modelGroup, selected, model, displayModel, disabledReason, draftCapability };
    };

    const setPickerOpen = (nextOpen: boolean) => {
        if (disabled) {
            setOpen(false);
            return;
        }
        if (nextOpen && !options.length && !catalogPending) onMissingConfig?.();
        if (nextOpen) {
            window.dispatchEvent(new CustomEvent("model-picker-open", { detail: pickerId }));
            setSearchQuery("");
            const groups = getOptionGroups();
            setActiveGroupKey(groups.find((group) => group.models.some((item) => item.models.includes(current)))?.key ?? null);
        } else {
            setSearchQuery("");
        }
        setOpen(nextOpen);
    };

    const selectModel = (model: string | undefined, draft: boolean) => {
        if (!model) return;
        onChange(model);
        onVideoDraftModeChange?.(draft);
        setOpen(false);
        setSearchQuery("");
        window.requestAnimationFrame(() => triggerRef.current?.focus());
    };

    const focusMenuOption = (last = false) => {
        window.requestAnimationFrame(() => {
            const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>("[data-model-picker-item]:not(:disabled)");
            const target = last ? buttons?.item((buttons?.length || 1) - 1) : buttons?.item(0);
            focusPickerOption(target);
        });
    };

    const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
        if (disabled || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
        event.preventDefault();
        setPickerOpen(true);
        focusMenuOption(event.key === "ArrowUp");
    };

    const showModelGroups = () => {
        setActiveGroupKey(null);
        focusMenuOption();
    };

    const normalizedQuery = searchQuery.trim().toLowerCase();
    const visibleGroups = normalizedQuery ? filterPickerGroups(config, optionGroups, normalizedQuery, showConfiguredModelName) : optionGroups;
    // 所有模型均为单渠道且无样片模式时自动收起为紧凑单栏，避免右侧空留单条「官方渠道」。
    const isSinglePane = optionGroups.length > 0 && optionGroups.every((group) => group.kind === "product" && group.models.length === 1 && !resolveGroupOption(group.models[0]).draftCapability);
    const activeGroup = isSinglePane || !visibleGroups.length ? null : activeGroupKey !== null ? visibleGroups.find((group) => group.key === activeGroupKey) || (normalizedQuery ? visibleGroups[0] : null) : normalizedQuery ? visibleGroups[0] : null;
    const showSearch = optionGroups.length >= SEARCH_THRESHOLD || searchQuery.length > 0;

    const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const inInput = searchInputRef.current !== null && event.target === searchInputRef.current;
        if (event.key === "Escape") {
            event.preventDefault();
            if (inInput && searchQuery) {
                setSearchQuery("");
                return;
            }
            setOpen(false);
            setSearchQuery("");
            triggerRef.current?.focus({ preventScroll: true });
            return;
        }
        if (event.key === "ArrowLeft" && !inInput && !isSinglePane && activeGroupKey !== null) {
            event.preventDefault();
            showModelGroups();
            return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        if (inInput && (event.key === "Home" || event.key === "End")) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-model-picker-item]:not(:disabled)"));
        if (!buttons.length) return;
        event.preventDefault();
        if (inInput) {
            focusPickerOption(event.key === "ArrowUp" ? buttons[buttons.length - 1] : buttons[0]);
            return;
        }
        const activeIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : event.key === "ArrowUp" ? Math.max(0, activeIndex - 1) : Math.min(buttons.length - 1, activeIndex + 1);
        focusPickerOption(buttons[nextIndex]);
    };

    const renderGroupRow = (group: ModelPickerGroup, isPreview: boolean, focusable: boolean) => {
        const isCurrent = group.models.some((item) => item.models.includes(current));
        const isPressed = focusable ? isCurrent : isPreview;
        return (
            <button
                key={group.key}
                type="button"
                data-model-picker-item={focusable ? "" : undefined}
                className={cn("canvas-model-picker-brand", isPreview && "is-active", isCurrent && "is-current")}
                aria-pressed={isPressed}
                onClick={() => {
                    setActiveGroupKey(group.key);
                    if (focusable) focusMenuOption();
                }}
            >
                {isCurrent ? <span className="canvas-model-picker-current-bar" aria-hidden="true" /> : null}
                <span className="canvas-model-picker-brand-icon">
                    <ModelLogo icon={group.icon} size={18} />
                </span>
                <span className="canvas-model-picker-brand-copy">
                    <strong className="truncate">{group.label}</strong>
                    <small className="canvas-model-picker-brand-meta">
                        <span className="canvas-model-picker-brand-subtext">
                            {group.models.length} {group.kind === "product" ? "渠道" : "模型"}
                        </span>
                        <ModelAvailabilityBadge availability={groupAvailability(config, group)} available showAvailability={group.scope !== "我的模型"} />
                        {group.scope === "我的模型" ? <span className="canvas-model-picker-scope-badge">个人</span> : null}
                        {isCurrent && !isPreview ? <span className="canvas-model-picker-current-tag">使用中</span> : null}
                    </small>
                </span>
                <ChevronRight className="canvas-model-picker-brand-arrow" aria-hidden="true" />
            </button>
        );
    };

    const renderOptionButton = ({ modelGroup, selected, model, displayModel, disabledReason, draftCapability }: ResolvedOption, optionsConfig: { label?: string; channelHint?: string; showIcon: boolean; iconSize?: number }) => {
        const regularSelected = selected && !selectedVideoDraft;
        const regularOption = (
            <button
                key={modelGroup.key}
                type="button"
                data-model-picker-item
                role="option"
                aria-selected={regularSelected}
                aria-disabled={Boolean(disabledReason)}
                disabled={Boolean(disabledReason)}
                className="canvas-model-picker-option disabled:cursor-not-allowed disabled:opacity-45"
                onClick={() => selectModel(model, false)}
            >
                <ModelLabel
                    config={config}
                    model={displayModel}
                    capability={capability}
                    theme={theme}
                    creationVariant
                    showConfiguredModelName={showConfiguredModelName}
                    label={optionsConfig.label}
                    channelHint={optionsConfig.channelHint}
                    showIcon={optionsConfig.showIcon}
                    iconSize={optionsConfig.iconSize}
                    disabledReason={disabledReason}
                    showDescription
                />
                <span className="canvas-model-picker-option-check shrink-0" aria-hidden="true">
                    {regularSelected ? <Check className="size-full" /> : null}
                </span>
            </button>
        );
        if (!draftCapability || !onVideoDraftModeChange) return regularOption;
        const draftSelected = selected && selectedVideoDraft;
        return (
            <Fragment key={`${modelGroup.key}:draft`}>
                {regularOption}
                <button
                    type="button"
                    data-model-picker-item
                    role="option"
                    aria-selected={draftSelected}
                    aria-disabled={Boolean(disabledReason)}
                    disabled={Boolean(disabledReason)}
                    className="canvas-model-picker-option disabled:cursor-not-allowed disabled:opacity-45"
                    onClick={() => selectModel(model, true)}
                >
                    <ModelLabel
                        config={{ ...config, vquality: draftCapability.resolution, videoDraftMode: true }}
                        model={displayModel}
                        capability={capability}
                        theme={theme}
                        creationVariant
                        showConfiguredModelName={showConfiguredModelName}
                        label={optionsConfig.label ?? pickerModelDisplayName(config, displayModel, showConfiguredModelName)}
                        showIcon={optionsConfig.showIcon}
                        iconSize={optionsConfig.iconSize}
                        draftBadge
                        disabledReason={disabledReason}
                        showDescription
                    />
                    <span className="canvas-model-picker-option-check shrink-0" aria-hidden="true">
                        {draftSelected ? <Check className="size-full" /> : null}
                    </span>
                </button>
            </Fragment>
        );
    };

    const menuModeClass = !optionGroups.length || isSinglePane ? "is-single-pane" : activeGroup === null ? "is-brand-list" : "is-model-list";

    const renderMenu = () => (
        <div
            ref={menuRef}
            data-canvas-no-zoom
            className={cn("canvas-model-picker-menu creation-model-picker-menu max-w-[calc(100vw-24px)]", menuModeClass)}
            style={{ "--canvas-model-picker-available-height": `${availableHeight}px` } as CSSProperties}
            role="listbox"
            aria-label={placeholder}
            onKeyDown={handleMenuKeyDown}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            {options.length > 0 && catalogPending ? (
                <div className="canvas-model-picker-status" role="status">
                    <span>{catalogMessage}</span>
                    {catalogStatus !== "loading" ? (
                        <button type="button" onClick={retryCatalog}>
                            重新加载
                        </button>
                    ) : null}
                </div>
            ) : null}
            {showSearch ? (
                <div className="canvas-model-picker-search">
                    <Search className="canvas-model-picker-search-icon" aria-hidden="true" />
                    <input ref={searchInputRef} type="text" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="搜索模型或渠道…" aria-label="搜索模型或渠道" className="canvas-model-picker-search-input" />
                    {searchQuery ? (
                        <button
                            type="button"
                            className="canvas-model-picker-search-clear"
                            aria-label="清空搜索"
                            onClick={() => {
                                setSearchQuery("");
                                searchInputRef.current?.focus({ preventScroll: true });
                            }}
                        >
                            <X className="size-3.5" aria-hidden="true" />
                        </button>
                    ) : null}
                </div>
            ) : null}
            {optionGroups.length ? (
                !visibleGroups.length ? (
                    <div className="canvas-model-picker-empty">未找到匹配的模型</div>
                ) : isSinglePane ? (
                    <div className="canvas-model-picker-single-list" aria-label="选择模型">
                        {visibleGroups.map((group) => {
                            const resolved = resolveGroupOption(group.models[0]);
                            const rawChannel = resolved.modelGroup.label;
                            const channelHint = rawChannel && rawChannel !== DEFAULT_CHANNEL_LABEL && rawChannel !== group.label && rawChannel !== modelOptionName(resolved.displayModel) ? rawChannel : undefined;
                            return renderOptionButton(resolved, { label: group.label, channelHint, showIcon: true, iconSize: 20 });
                        })}
                    </div>
                ) : activeGroup === null ? (
                    <div className="canvas-model-picker-brands" aria-label="选择产品模型">
                        {visibleGroups.map((group) => renderGroupRow(group, false, true))}
                    </div>
                ) : (
                    <div className="canvas-model-picker-two-pane">
                        <div className="canvas-model-picker-brand-rail" aria-label="产品模型">
                            {visibleGroups.map((group) => renderGroupRow(group, activeGroup.key === group.key, false))}
                        </div>
                        <section key={activeGroup.key} className="canvas-model-picker-group canvas-model-picker-model-pane min-w-0">
                            <button type="button" className="canvas-model-picker-return" onClick={showModelGroups}>
                                <ChevronLeft aria-hidden="true" />
                                返回模型列表
                            </button>
                            <header className="canvas-model-picker-pane-head">
                                <span className="canvas-model-picker-pane-title">
                                    <ModelLogo icon={activeGroup.icon} size={18} />
                                    <strong className="truncate">{activeGroup.label}</strong>
                                </span>
                                <span className="canvas-model-picker-pane-hint">{activeGroup.kind === "product" ? "选择渠道" : "选择模型"}</span>
                            </header>
                            <div className="canvas-model-picker-options">
                                {activeGroup.models.map((modelGroup) =>
                                    renderOptionButton(resolveGroupOption(modelGroup), {
                                        label: activeGroup.kind === "product" ? modelGroup.label : undefined,
                                        showIcon: activeGroup.kind !== "product",
                                        iconSize: 16,
                                    }),
                                )}
                            </div>
                        </section>
                    </div>
                )
            ) : (
                <div className="canvas-model-picker-empty">
                    <span role={catalogPending ? "status" : undefined}>{catalogPending ? catalogMessage : emptyModelLabel(config, capability)}</span>
                    {catalogPending && catalogStatus !== "loading" ? (
                        <button type="button" className="canvas-model-picker-recovery" onClick={retryCatalog}>
                            重新加载
                        </button>
                    ) : null}
                </div>
            )}
        </div>
    );

    const triggerSecondary = currentLabelParts?.secondary ? (currentLabelParts.secondary.startsWith("（") ? currentLabelParts.secondary : ` · ${currentLabelParts.secondary}`) : "";

    return (
        <div className={cn(fullWidth ? "w-full min-w-0" : "w-fit max-w-full")} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            <Popover
                ref={popoverRef}
                open={popoverOpen}
                onOpenChange={setPickerOpen}
                trigger="click"
                placement={fixedPlacement ? "topLeft" : "bottomLeft"}
                autoAdjustOverflow={!fixedPlacement}
                align={{ overflow: fixedPlacement ? { adjustX: false, adjustY: false, shiftX: false, shiftY: false } : { adjustY: true, shiftX: true } }}
                arrow={false}
                motion={{ motionName: "" }}
                destroyOnHidden
                content={popoverOpen ? renderMenu() : <></>}
                classNames={{
                    root: cn("canvas-model-picker-popover", "creation-model-picker-popover", popoverClassName),
                    container: cn("canvas-composer-popover-surface", "creation-model-picker-surface"),
                    content: "canvas-composer-popover-content",
                }}
                // 弹窗与发起它的输入框同一表面：画布入口取节点面板色，工作台入口回退到 --user-surface-raised（model-picker.css）。
                styles={{
                    container: (!inSpatialWorkspace
                        ? {}
                        : {
                              "--model-picker-surface": theme.node.panel,
                              "--model-picker-ink": theme.node.text,
                              "--model-picker-edge": theme.toolbar.border,
                              "--model-picker-accent": theme.node.activeStroke,
                          }) as CSSProperties,
                }}
            >
                <button
                    ref={triggerRef}
                    type="button"
                    disabled={disabled}
                    className={cn("canvas-composer-model-picker", fullWidth ? "w-full" : "min-w-36 max-w-full", className)}
                    aria-haspopup="listbox"
                    aria-expanded={popoverOpen}
                    aria-label={placeholder}
                    title={compactTrigger?.title || (current ? pickerModelOptionLabel(config, current, showConfiguredModelName) : placeholder)}
                    onKeyDown={handleTriggerKeyDown}
                >
                    <span className="canvas-model-picker-label flex min-w-0 items-center gap-2">
                        <span className="canvas-model-picker-trigger-icon">
                            <ModelIcon config={config} model={current} />
                        </span>
                        <span className="canvas-model-picker-trigger-text min-w-0 flex-1 truncate">
                            {currentLabelParts ? (
                                <>
                                    <span className="canvas-model-picker-trigger-primary">{selectedVideoDraft ? videoDraftOptionLabel(currentLabelParts.primary) : currentLabelParts.primary}</span>
                                    {triggerSecondary ? <span className="canvas-model-picker-trigger-secondary">{triggerSecondary}</span> : null}
                                </>
                            ) : (
                                placeholder
                            )}
                        </span>
                        {isCurrentCustomChannel ? <span className="canvas-model-picker-scope-badge">个人</span> : null}
                    </span>
                    <ChevronDown className={cn("canvas-model-picker-chevron", popoverOpen && "is-open")} aria-hidden="true" />
                </button>
            </Popover>
        </div>
    );
}

function focusPickerOption(target: HTMLButtonElement | null | undefined) {
    if (!target) return;
    target.focus({ preventScroll: true });
    // Only reveal the focused row inside its pane; scrolling portal ancestors moves the page.
    const pane = target.closest<HTMLElement>(".canvas-model-picker-model-pane, .canvas-model-picker-single-list, .canvas-model-picker-brands, .canvas-model-picker-menu");
    if (!pane) return;
    const row = target.getBoundingClientRect();
    const top = pane.getBoundingClientRect().top + pane.clientTop;
    const bottom = top + pane.clientHeight;
    const delta = row.top < top ? row.top - top : row.bottom > bottom ? row.bottom - bottom : 0;
    if (delta) pane.scrollTop += delta;
}

function filterPickerGroups(config: AiConfig, groups: ModelPickerGroup[], query: string, showConfiguredModelName: boolean): ModelPickerGroup[] {
    const matched: ModelPickerGroup[] = [];
    for (const group of groups) {
        if (group.label.toLowerCase().includes(query)) {
            matched.push(group);
            continue;
        }
        const models = group.models.filter((item) => {
            if (item.label.toLowerCase().includes(query)) return true;
            return item.models.some((value) => {
                if (modelOptionName(value).toLowerCase().includes(query)) return true;
                if (pickerModelDisplayName(config, value, showConfiguredModelName).toLowerCase().includes(query)) return true;
                const cost = resolveModelChannel(config, value).modelCosts?.find((entry) => entry.model === modelOptionName(value));
                if (cost?.description?.toLowerCase().includes(query)) return true;
                return Boolean(cost?.tags?.some((tag) => tag.text.toLowerCase().includes(query)));
            });
        });
        if (models.length) matched.push({ ...group, models });
    }
    return matched;
}

function emptyModelLabel(config: AiConfig, capability?: ModelCapability) {
    const label = capability === "image" ? "生图" : capability === "video" ? "视频" : capability === "text" ? "文本" : capability === "audio" ? "音频" : "";
    if (capability && config.models.length) return `暂无支持当前输入的${label}模型`;
    return config.models.length ? `暂无匹配的${label}模型` : "当前没有可用模型，请联系管理员或检查模型配置";
}

export function ModelLabel({
    config,
    model,
    capability,
    creationVariant = true,
    showConfiguredModelName = false,
    label,
    channelHint,
    showIcon = true,
    iconSize = 16,
    draftBadge = false,
    disabledReason,
    showDescription = true,
}: {
    config: AiConfig;
    model: string;
    capability?: ModelCapability;
    theme?: CanvasTheme;
    creationVariant?: boolean;
    showConfiguredModelName?: boolean;
    label?: string;
    channelHint?: string;
    showIcon?: boolean;
    iconSize?: number;
    draftBadge?: boolean;
    disabledReason?: string;
    showDescription?: boolean;
}) {
    const meta = modelMenuMeta(model, capability);
    const channel = resolveModelChannel(config, model);
    const logicalCost = channel.modelCosts?.find((item) => item.model === modelOptionName(model));
    const logicalSpec = logicalCost?.logicalCapabilitySpec;
    const videoProfile = capability === "video" ? modelCapabilityConfigFor(config, model).video : undefined;
    const videoSummary = videoProfile ? [videoProfile.durationSupported === false ? "" : formatDurationSummary(videoProfile), videoProfile.resolutions.map((item) => item.toUpperCase()).join("/")].filter(Boolean).join(" · ") : "";
    // 文本模型同样标出能识别几张图、几个视频；未开启识图 / 视频识别时上限为 0，不出标签。
    const textReferences = capability === "text" ? modelCapabilityConfigFor(config, model).text?.references : undefined;
    const capabilityTag = referenceCapabilityTag(videoProfile?.references ?? textReferences);
    const modelTags = capabilityTag ? [capabilityTag, ...(logicalCost?.tags || [])] : logicalCost?.tags;
    const capabilitySummary = disabledReason || logicalCost?.description?.trim() || (isDirectSystemModel(config, model) ? "" : logicalSpec ? logicalCapabilitySummary(logicalSpec) : videoProfile ? videoSummary : meta.description);
    const hasSecondary = Boolean((showDescription && capabilitySummary) || modelTags?.length);
    const titleText = label || pickerModelDisplayName(config, model, showConfiguredModelName);
    return (
        <span className={cn("canvas-model-picker-option-body", hasSecondary && "is-multiline")}>
            {showIcon ? (
                <span className="canvas-model-picker-option-logo" aria-hidden="true">
                    <ModelIcon config={config} model={model} size={iconSize} />
                </span>
            ) : null}
            <span className="canvas-model-picker-option-copy">
                <span className="canvas-model-picker-option-heading">
                    <span className="canvas-model-picker-option-title">
                        <span className="canvas-model-picker-option-name" title={titleText}>
                            {titleText}
                        </span>
                        {channelHint ? <span className="canvas-model-picker-option-hint">{channelHint}</span> : null}
                        {draftBadge ? (
                            <span className="canvas-model-picker-draft-badge">
                                <Sparkles className="size-3" aria-hidden="true" />
                                样片模式
                            </span>
                        ) : null}
                        {channel.scope !== "system" ? <span className="canvas-model-picker-scope-badge">个人</span> : null}
                    </span>
                    <ModelAvailabilityBadge availability={modelAvailability(config, model)} available={logicalCost?.available ?? true} showAvailability={channel.scope === "system"} />
                </span>
                {showDescription && capabilitySummary ? <span className={cn("canvas-model-picker-description", disabledReason && "is-error")}>{capabilitySummary}</span> : null}
                <ModelTags tags={modelTags} />
            </span>
            {!creationVariant && meta.time ? <span className="canvas-model-picker-option-time">{meta.time}</span> : null}
        </span>
    );
}

function logicalCapabilitySummary(spec: NonNullable<NonNullable<AiConfig["channels"][number]["modelCosts"]>[number]["logicalCapabilitySpec"]>) {
    const operationLabels: Record<string, string> = {
        text_to_video: "文生视频",
        image_to_video: "图生视频",
        reference_to_video: "全模态参考",
        audio_to_video: "音频生视频",
        extend: "视频续写",
        inpaint: "局部修改",
        replace_element: "元素替换",
        camera_motion: "运镜调整",
        style_transfer: "风格迁移",
    };
    const inputLabels: Record<string, { label: string; unit: string }> = {
        image: { label: spec.capability === "text" ? "图片理解" : "参考图片", unit: "张" },
        video: { label: spec.capability === "text" ? "视频理解" : "参考视频", unit: "个" },
        audio: { label: "参考音频", unit: "个" },
        mask: { label: "蒙版", unit: "张" },
    };
    const optionLabels: Record<string, string> = {
        size: "画面比例",
        aspectRatio: "画面比例",
        quality: "生成质量",
        count: "输出数量",
        videoSeconds: "视频时长",
        duration: "视频时长",
        vquality: "输出分辨率",
        resolution: "输出分辨率",
        audioVoice: "音色",
        audioFormat: "音频格式",
        audioSpeed: "语速",
    };
    const values: string[] = [];
    values.push(...(spec.operations || []).map((operation) => operationLabels[operation] || operation));
    for (const [name, constraint] of Object.entries(spec.inputs || {})) {
        if (constraint.max <= 0) continue;
        const definition = inputLabels[name];
        if (!definition) continue;
        values.push(spec.capability === "text" ? `支持${definition.label}` : `${definition.label}最多 ${constraint.max}${definition.unit}`);
    }
    for (const [name, constraint] of Object.entries(spec.options || {})) {
        const label = optionLabels[name];
        if (!label) continue;
        if (constraint.values?.length) values.push(`${label} ${constraint.values.map(publicScalarLabel).join("/")}`);
        else if (constraint.min !== undefined && constraint.max !== undefined) values.push(`${label} ${constraint.min}-${constraint.max}`);
    }
    return values.slice(0, 2).join(" · ") || "智能匹配当前输入";
}

function publicScalarLabel(value: unknown) {
    if (value === true) return "支持";
    if (value === false) return "关闭";
    return String(value);
}

function formatDurationSummary(profile: NonNullable<ReturnType<typeof modelCapabilityConfigFor>["video"]>) {
    const values = videoDurationOptions(profile);
    if (profile.duration.selection === "enum") return values.map((item) => `${item}s`).join("/");
    return `${profile.duration.min || values[0]}-${profile.duration.max || values[values.length - 1]}s`;
}

function pickerModelDisplayName(config: AiConfig, model: string, showConfiguredModelName: boolean) {
    const name = showConfiguredModelName ? configuredModelDisplayName(config, model) : modelDisplayName(config, model);
    return isDirectSystemModel(config, model) ? `${name} · ${modelChannelLabel(config, model)}` : name;
}

function pickerModelOptionLabel(config: AiConfig, model: string, showConfiguredModelName: boolean) {
    const displayName = showConfiguredModelName ? configuredModelDisplayName(config, model) : modelDisplayName(config, model);
    const channel = resolveModelChannel(config, model);
    return channel.scope === "system" ? pickerModelDisplayName(config, model, showConfiguredModelName) : `${displayName}（${channel.name}）`;
}

// 触发器文案两段拆分；仅读取当前模型自身元数据以保持关闭态懒加载。
// 省略与模型名重复的渠道名及默认「官方渠道」，减少长模型名截断（悬停 title 仍保留完整渠道名）。
function triggerLabelParts(config: AiConfig, model: string, creationVariant: boolean, showConfiguredModelName: boolean): { primary: string; secondary: string } {
    const displayName = showConfiguredModelName ? configuredModelDisplayName(config, model) : modelDisplayName(config, model);
    let secondary = "";
    if (isDirectSystemModel(config, model)) {
        const channelLabel = modelChannelLabel(config, model);
        if (channelLabel && channelLabel !== DEFAULT_CHANNEL_LABEL && channelLabel !== displayName) secondary = channelLabel;
    } else if (!creationVariant) {
        const channel = resolveModelChannel(config, model);
        if (channel.scope !== "system") secondary = `（${channel.name}）`;
    }
    return { primary: displayName, secondary };
}

function compactModelTrigger(config: AiConfig, model: string, showConfiguredModelName: boolean, isVideo: boolean) {
    const { primary, secondary } = triggerLabelParts(config, model, true, showConfiguredModelName);
    const title = !secondary && isDirectSystemModel(config, model) ? pickerModelDisplayName(config, model, showConfiguredModelName) : pickerModelOptionLabel(config, model, showConfiguredModelName);
    const name = primary === "系统模型" && secondary ? secondary : primary;
    // 仅格式化没有另取展示名的公开型号，保留自定义名称及平台未公开的型号。
    if (!isVideo || name !== modelOptionName(model) || !/^(?:doubao[-_])?(?:seedance|veo|sora|kling|wan)[-_]/i.test(name)) return { primary: name, secondary: "", title };
    const shortName = name
        .replace(/^doubao[-_]/i, "")
        .replace(/[-_]\d{6,8}$/, "")
        .replace(/(\d)[-_](\d)(?=[-_]|$)/, "$1.$2")
        .split(/[-_]+/)
        .map((part) => (/^[it]2v$/i.test(part) ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)))
        .join(" ");
    return { primary: shortName, secondary: "", title };
}

function modelAvailability(config: AiConfig, model: string): PublicChannelModelAvailability | undefined {
    if (!model) return undefined;
    const channel = resolveModelChannel(config, model);
    return channel.modelCosts?.find((item) => item.model === modelOptionName(model))?.availability;
}

export function groupAvailability(config: AiConfig, group: ModelPickerGroup): PublicChannelModelAvailability | undefined {
    const seenMembers = new Set<string>();
    const mergedRuns: PublicChannelModelAvailabilityRun[] = [];
    let firstAvailability: PublicChannelModelAvailability | undefined;
    let hasAnyAvailability = false;

    for (const mg of group.models) {
        for (const m of mg.models) {
            if (!m) continue;
            const channel = resolveModelChannel(config, m);
            const optName = modelOptionName(m);
            const cost = channel.modelCosts?.find((item) => item.model === optName);
            const identity = cost?.channelModelId ? `id:${cost.channelModelId}` : JSON.stringify([channel.id, optName]);
            if (seenMembers.has(identity)) continue;
            seenMembers.add(identity);

            const avail = cost?.availability;
            if (!avail) continue;
            hasAnyAvailability = true;
            if (!firstAvailability) firstAvailability = avail;
            if (Array.isArray(avail.recentRuns) && avail.recentRuns.length > 0) {
                for (const run of avail.recentRuns) {
                    if (run && typeof run.success === "boolean" && typeof run.seq === "number" && Number.isFinite(run.seq)) {
                        mergedRuns.push({ success: run.success, seq: run.seq });
                    }
                }
            }
        }
    }

    if (!hasAnyAvailability || !firstAvailability) return undefined;

    mergedRuns.sort((a, b) => a.seq - b.seq);
    const latestRuns = mergedRuns.length > 10 ? mergedRuns.slice(-10) : mergedRuns;
    const recentResults = latestRuns.map((item) => item.success);

    return {
        ...firstAvailability,
        recentRuns: latestRuns,
        recentResults,
        rate24h: null,
        dataState: latestRuns.length >= 10 ? "ready" : latestRuns.length ? "insufficient" : "no_data",
    };
}

export function ModelRecentHealthTrack({ availability, inPopover = false }: { availability?: PublicChannelModelAvailability; inPopover?: boolean }) {
    const recentResults = availability?.recentResults ?? [];
    const successCount = recentResults.filter(Boolean).length;
    const failCount = recentResults.filter((item) => item === false).length;
    const hasRuns = recentResults.length > 0;
    const title = hasRuns ? `最近 ${recentResults.length} 次调用：${successCount} 成功，${failCount} 失败` : "近期暂无调用记录";

    return (
        <span className={cn("model-picker-availability-track", inPopover && "in-popover")} title={title} aria-label={title}>
            {Array.from({ length: 10 }).map((_, idx) => {
                const hasRun = idx < recentResults.length;
                const isSuccess = hasRun ? recentResults[idx] : null;
                const stateClass = isSuccess === true ? "is-success" : isSuccess === false ? "is-failed" : "is-empty";
                return (
                    <span key={idx} className={cn("model-picker-availability-pill", inPopover && "in-popover", stateClass)} title={inPopover ? (hasRun ? `第 ${idx + 1} 次：${isSuccess ? "成功" : "失败"}` : `槽位 ${idx + 1}：未发生调用`) : undefined} />
                );
            })}
        </span>
    );
}

function ModelAvailabilityBadge({ availability, available, showAvailability }: { availability?: PublicChannelModelAvailability; available: boolean; showAvailability: boolean }) {
    const [open, setOpen] = useState(false);
    const popoverRef = usePopoverAnchorAlign(open);
    const recentResults = availability?.recentResults ?? [];
    const successCount = recentResults.filter(Boolean).length;
    const failCount = recentResults.filter((item) => item === false).length;
    const hasRuns = recentResults.length > 0;
    const rate24h = availability?.dataState === "ready" && availability.rate24h !== null && availability.rate24h !== undefined ? availability.rate24h : null;
    const rate = rate24h ?? (hasRuns ? successCount / recentResults.length : null);
    if (!showAvailability || !availability || rate === null) return null;

    const percent = Math.round(rate * 100);
    const toneClass = rate >= 0.9 ? "is-healthy" : rate >= 0.6 ? "is-degraded" : "is-unhealthy";
    const rate24hLabel = rate24h !== null ? `${Math.round(rate24h * 100)}%` : availability.dataState === "insufficient" ? "数据不足" : "暂无数据";
    const trend = availability.trend7d || [];
    const trendSamples = trend.reduce((total, item) => total + item.sampleCount, 0);
    const summary = hasRuns ? `成功率 ${percent}%；最近 ${recentResults.length} 次调用：${successCount} 成功、${failCount} 失败；当前${available ? "可用" : "不可用"}` : `近 24 小时成功率 ${percent}%；当前${available ? "可用" : "不可用"}`;

    const content = (
        <div className="model-picker-availability-popover">
            <div className="model-picker-availability-popover-head">
                <strong>最近 10 次调用</strong>
                <span className={failCount > 0 ? "has-failures" : ""}>{hasRuns ? `${successCount} 成功 / ${failCount} 失败` : "暂无调用记录"}</span>
            </div>
            <div className="model-picker-availability-popover-meta">{hasRuns ? `共记录最近 ${recentResults.length} 次执行（绿=成功 红=失败 灰=无记录）` : "该模型近期尚无调用记录，默认展示10个空槽"}</div>
            <div style={{ margin: "6px 0 8px" }}>
                <ModelRecentHealthTrack availability={availability} inPopover />
            </div>
            <div className="model-picker-availability-popover-head" style={{ marginTop: 8 }}>
                <strong>近24小时成功率</strong>
                <span>{rate24hLabel}</span>
            </div>
            <div className="model-picker-availability-popover-meta">
                {availability.sampleCount24h} 次 create 尝试 · 7天样本 {trendSamples} 条
            </div>
            <div className="model-picker-availability-trend" aria-label="近7天成功率趋势">
                {trend.map((item) => {
                    const dayLabel = item.rate === null ? "暂无数据" : `${Math.round(item.rate * 100)}%`;
                    return (
                        <span key={item.day} className={`model-picker-availability-segment is-${item.dataState}`} title={`${item.day}：${dayLabel}，${item.sampleCount} 条`} style={item.rate === null ? undefined : { opacity: 0.35 + item.rate * 0.65 }} />
                    );
                })}
            </div>
            <div className="model-picker-availability-popover-foot">绿点=成功 · 红点=失败 · 灰点=空槽</div>
        </div>
    );

    return (
        <Popover ref={popoverRef} open={open} onOpenChange={setOpen} content={content} trigger={["hover", "focus"]} placement="topRight" arrow={false}>
            <span
                className={cn("model-picker-availability", toneClass)}
                role="img"
                tabIndex={0}
                aria-label={summary}
                title={summary}
                onClick={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
            >
                <span className="model-picker-availability-dot" aria-hidden="true" />
                <span className="model-picker-availability-label">{percent}%</span>
            </span>
        </Popover>
    );
}

function modelMenuMeta(model: string, capability?: ModelCapability): { description: string; time?: string } {
    const name = modelOptionName(model).toLowerCase();
    if (capability === "image") {
        if (name.includes("nano banana") || name.includes("nanobanana") || name.includes("imagen")) return { description: "Gemini 高质量图片生成，适合角色和商业成片" };
        if (name.includes("nano") || name.includes("pro")) return { description: "高质量图片生成，适合角色和商业成片" };
        if (name.includes("seedream")) return { description: "快速出图，适合批量探索风格" };
        if (name.includes("gpt") || name.includes("image")) return { description: "通用图片模型，提示词理解稳定" };
        return { description: "图片生成模型" };
    }
    if (capability === "video") {
        if (name.includes("veo") || name.includes("omni flash") || name.includes("omni-flash")) return { description: "Gemini 镜头生成与图生视频，适合成片流程", time: "3m" };
        if (name.includes("seedance") || name.includes("sora")) return { description: "镜头生成与图生视频，适合成片流程", time: "3m" };
        return { description: "视频生成模型", time: "3m" };
    }
    if (capability === "audio") return { description: "语音、音效或音乐生成", time: "20s" };
    if (name.includes("claude")) return { description: "长文本、推理与创意写作", time: "10s" };
    if (name.includes("gemini")) return { description: "多模态理解与快速文本生成", time: "10s" };
    if (name.includes("deepseek")) return { description: "推理、代码和结构化文本", time: "10s" };
    return { description: capability === "text" ? "文本生成模型" : "当前模型", time: "10s" };
}

export function ModelIcon({ config, model, icon, size = 14 }: { config?: AiConfig; model?: string; icon?: string; size?: number }) {
    return <ModelLogo icon={icon || (config && model ? modelIcon(config, model) : "")} size={size} />;
}
