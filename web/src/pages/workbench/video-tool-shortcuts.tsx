import { CaptionsOff, Eraser, ScanLine } from "lucide-react";
import { useState, useEffect } from "react";
import { Link } from "react-router";
import { loadVideoTools, videoTools, type VideoToolSettings } from "@/services/api/video-tools";
import { useUserStore } from "@/stores/use-user-store";

export function VideoToolShortcuts() {
    const enabled = useUserStore((s) => s.features.videoWorkbenchEnabled);
    const [settings, setSettings] = useState<Partial<VideoToolSettings>>({});
    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController();
        void loadVideoTools(controller.signal)
            .then(setSettings)
            .catch(() => {});
        return () => controller.abort();
    }, [enabled]);
    if (!enabled || !videoTools.some((t) => settings[t.operation]?.home)) return null;
    return (
        <nav aria-label="视频处理工具" className="mx-auto mt-4 grid w-[min(1180px,100%)] grid-cols-1 gap-3 sm:grid-cols-3">
            {videoTools.map(({ operation, title, description, path }, i) => {
                const Icon = [CaptionsOff, Eraser, ScanLine][i];
                return settings[operation]?.home ? (
                    <Link key={operation} to={path} className="group flex items-center gap-3 rounded-2xl border border-border bg-card p-3 text-left transition-colors hover:border-primary/50 hover:bg-muted/50 sm:p-4">
                        <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-muted text-foreground group-hover:text-primary">
                            <Icon size={21} />
                        </span>
                        <span>
                            <strong className="block text-base font-semibold text-foreground">{title}</strong>
                            <span className="text-sm text-muted-foreground">{description}</span>
                        </span>
                    </Link>
                ) : null;
            })}
        </nav>
    );
}
