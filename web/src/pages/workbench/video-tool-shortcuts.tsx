import { CaptionsOff, ChevronRight, Eraser, Sparkles } from "lucide-react";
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
    const visibleTools = videoTools.filter(({ operation }) => shortcuts?.includes(operation));
    if (!enabled || !visibleTools.length) return null;

    return (
        <nav aria-label="视频处理工具" className="vp-shortcuts-nav">
            {visibleTools.map(({ operation, title, description, path }) => {
                const Icon = TOOL_ICONS[operation];
                return (
                    <WorkspaceEntryLink key={operation} to={path} className="vp-shortcut-pill">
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
        </nav>
    );
}
