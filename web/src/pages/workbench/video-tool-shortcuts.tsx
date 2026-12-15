import { CaptionsOff, ChevronRight, Eraser, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { loadVideoTools, videoTools, type VideoToolSettings } from "@/services/api/video-tools";
import { useUserStore } from "@/stores/use-user-store";
import "./video-tool-shortcuts.css";

const TOOL_ICONS = {
    subtitle_erase: CaptionsOff,
    watermark_remove: Eraser,
    enhance: Sparkles,
} as const;

export function VideoToolShortcuts() {
    const enabled = useUserStore((state) => state.features.videoWorkbenchEnabled);
    const [settings, setSettings] = useState<Partial<VideoToolSettings>>({});

    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController();
        void loadVideoTools(controller.signal)
            .then(setSettings)
            .catch(() => {});
        return () => controller.abort();
    }, [enabled]);

    if (!enabled || !videoTools.some((tool) => settings[tool.operation]?.home)) return null;

    return (
        <nav aria-label="视频处理工具" className="vp-shortcuts-nav">
            {videoTools.map(({ operation, title, description, path }) => {
                if (!settings[operation]?.home) return null;
                const Icon = TOOL_ICONS[operation];
                return (
                    <Link key={operation} to={path} className="vp-shortcut-pill">
                        <span className="vp-shortcut-icon" data-tone={operation} aria-hidden="true">
                            <Icon />
                        </span>
                        <span className="vp-shortcut-copy">
                            <strong>{title}</strong>
                            <span>{description}</span>
                        </span>
                        <ChevronRight className="vp-shortcut-arrow" aria-hidden="true" />
                    </Link>
                );
            })}
        </nav>
    );
}
