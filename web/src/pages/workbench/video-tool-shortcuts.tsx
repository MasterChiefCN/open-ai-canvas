import { useRef, type FocusEvent, type PointerEvent } from "react";
import { CaptionsOff, ChevronRight, Eraser, Sparkles, Link2 } from "lucide-react";
import { mediaParseQuery } from "@/services/api/media-parse";
import { useQuery } from "@tanstack/react-query";
import { WorkspaceEntryLink } from "@/components/auth/auth-login-link";
import { loadGuestVideoToolShortcuts, loadVideoTools, videoTools } from "@/services/api/video-tools";
import { useUserStore } from "@/stores/use-user-store";
import "./video-tool-shortcuts.css";

const TOOL_ICONS = {
    subtitle_erase: CaptionsOff,
    watermark_remove: Eraser,
    enhance: Sparkles,
} as const;

export function VideoToolShortcuts() {
    const gridRef = useRef<HTMLDivElement>(null);
    const sliderRef = useRef<HTMLSpanElement>(null);
    const { data: parser } = useQuery(mediaParseQuery);
    const showParser = parser?.enabled && parser.home;
    const enabled = useUserStore((state) => state.features.videoWorkbenchEnabled);
    const userId = useUserStore((state) => state.user?.id);
    const { data: shortcuts } = useQuery({
        queryKey: ["workbench", "video-tool-shortcuts", userId ?? null],
        enabled,
        staleTime: 0,
        refetchOnWindowFocus: true,
        queryFn: async ({ signal }) => {
            if (!userId) return loadGuestVideoToolShortcuts(signal);
            const settings = await loadVideoTools(signal);
            return videoTools.filter(({ operation }) => settings[operation]?.home).map(({ operation }) => operation);
        },
    });
    const visibleTools = enabled ? videoTools.filter(({ operation }) => shortcuts?.includes(operation)) : [];
    if (!showParser && !visibleTools.length) return null;

    const totalCount = visibleTools.length + Number(Boolean(showParser));

    const moveSliderTo = (target: HTMLElement) => {
        const grid = gridRef.current;
        const slider = sliderRef.current;
        if (!grid || !slider) return;
        const gridRect = grid.getBoundingClientRect();
        const itemRect = target.getBoundingClientRect();
        if (itemRect.width <= 0 || itemRect.height <= 0) return;
        slider.style.width = `${itemRect.width}px`;
        slider.style.height = `${itemRect.height}px`;
        slider.style.transform = `translate(${itemRect.left - gridRect.left}px, ${itemRect.top - gridRect.top}px)`;
        slider.dataset.visible = "true";
    };

    const hideSlider = () => {
        if (sliderRef.current) sliderRef.current.dataset.visible = "false";
    };

    const handleItemEnter = (event: PointerEvent<HTMLAnchorElement>) => moveSliderTo(event.currentTarget);
    const handleItemFocus = (event: FocusEvent<HTMLAnchorElement>) => moveSliderTo(event.currentTarget);

    return (
        <nav aria-label="创作工具" className="vp-shortcuts-nav" data-count={totalCount}>
            <div ref={gridRef} className="vp-shortcuts-grid" onPointerLeave={hideSlider} onBlur={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && hideSlider()}>
                <span ref={sliderRef} className="vp-shortcuts-slider" data-visible="false" aria-hidden="true" />
                {showParser && (
                    <WorkspaceEntryLink to="/toolbox/media-parse" className="vp-shortcut-pill" onPointerEnter={handleItemEnter} onFocus={handleItemFocus}>
                        <span className="vp-shortcut-icon" data-tone="media-parse" aria-hidden="true">
                            <Link2 />
                        </span>
                        <span className="vp-shortcut-copy">
                            <strong>素材解析</strong>
                            <span>粘贴链接，提取素材</span>
                        </span>
                        <ChevronRight className="vp-shortcut-arrow" aria-hidden="true" />
                    </WorkspaceEntryLink>
                )}
                {visibleTools.map(({ operation, title, description, path }) => {
                    const Icon = TOOL_ICONS[operation];
                    return (
                        <WorkspaceEntryLink key={operation} to={path} className="vp-shortcut-pill" onPointerEnter={handleItemEnter} onFocus={handleItemFocus}>
                            <span className="vp-shortcut-icon" data-tone={operation} aria-hidden="true">
                                <Icon />
                            </span>
                            <span className="vp-shortcut-copy">
                                <strong>{title}</strong>
                                <span>{description}</span>
                            </span>
                            <ChevronRight className="vp-shortcut-arrow" aria-hidden="true" />
                        </WorkspaceEntryLink>
                    );
                })}
            </div>
        </nav>
    );
}
