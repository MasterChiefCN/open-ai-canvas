import { Pause, Play } from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";
import type { Region } from "@/services/api/video-tools";
import { formatTimecode } from "./video-processing-helpers";

const clamp = (value: number, max = 1) => Math.min(max, Math.max(0, value));
type Handle = "draw" | "move" | "nw" | "ne" | "sw" | "se";
type Drag = { x: number; y: number; index: number; action: Handle; before: Region[]; moved: boolean; pointer: number };
const minimum = 0.005;

export function VideoRegionEditor({
    url,
    regions,
    limit,
    active,
    onActive,
    onChange,
    onCommit,
    onSize,
}: {
    url: string;
    regions: Region[];
    limit: number;
    active: number;
    onActive: (index: number) => void;
    onChange: (values: Region[]) => void;
    onCommit?: () => void;
    onSize: (w: number, h: number, duration: number) => void;
}) {
    const [size, setSize] = useState([16, 9]);
    const [playing, setPlaying] = useState(false);
    const [time, setTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [error, setError] = useState(false);
    const video = useRef<HTMLVideoElement>(null);
    const ambientVideo = useRef<HTMLVideoElement>(null);
    const drag = useRef<Drag | null>(null);
    const layer = useRef<HTMLDivElement>(null);

    function togglePlay() {
        const el = video.current;
        if (!el) return;
        if (playing) {
            el.pause();
        } else {
            void el.play().catch(() => {});
        }
    }

    function syncAmbientTime(nextTime: number) {
        if (ambientVideo.current && Math.abs(ambientVideo.current.currentTime - nextTime) > 0.25) {
            ambientVideo.current.currentTime = nextTime;
        }
    }

    function point(e: PointerEvent) {
        const bounds = layer.current!.getBoundingClientRect();
        return {
            x: clamp((e.clientX - bounds.left) / Math.max(1, bounds.width)),
            y: clamp((e.clientY - bounds.top) / Math.max(1, bounds.height)),
        };
    }

    function start(e: PointerEvent, action: Handle, index: number) {
        if (!e.isPrimary || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        video.current?.pause();
        layer.current!.setPointerCapture(e.pointerId);
        drag.current = { ...point(e), action, index, before: regions, moved: false, pointer: e.pointerId };
        onActive(index);
    }

    function move(e: PointerEvent) {
        const d = drag.current;
        if (!d || d.pointer !== e.pointerId) return;
        const { x, y } = point(e);
        const b = d.before[d.index];
        let next: Region;
        if (d.action === "draw") {
            next = {
                top_left_x: Math.min(x, d.x),
                top_left_y: Math.min(y, d.y),
                bottom_right_x: Math.max(x, d.x),
                bottom_right_y: Math.max(y, d.y),
            };
            if (next.bottom_right_x - next.top_left_x < minimum || next.bottom_right_y - next.top_left_y < minimum) return;
        } else if (d.action === "move") {
            if (!b) return;
            const w = b.bottom_right_x - b.top_left_x;
            const h = b.bottom_right_y - b.top_left_y;
            const left = clamp(b.top_left_x + x - d.x, 1 - w);
            const top = clamp(b.top_left_y + y - d.y, 1 - h);
            next = { top_left_x: left, top_left_y: top, bottom_right_x: Math.min(1, left + w), bottom_right_y: Math.min(1, top + h) };
        } else {
            if (!b) return;
            next = { ...b };
            if (d.action.includes("w")) next.top_left_x = Math.min(x, b.bottom_right_x - minimum);
            else next.bottom_right_x = Math.max(x, b.top_left_x + minimum);
            if (d.action.includes("n")) next.top_left_y = Math.min(y, b.bottom_right_y - minimum);
            else next.bottom_right_y = Math.max(y, b.top_left_y + minimum);
        }
        d.moved = true;
        const values = [...d.before];
        values[d.index] = next;
        onChange(values);
    }

    function finishDrag() {
        const d = drag.current;
        drag.current = null;
        if (d?.moved) onCommit?.();
    }

    if (error) {
        return (
            <div role="alert" className="vp-decode-error">
                浏览器无法解码该视频，请更换可预览的 H.264 MP4 文件。
            </div>
        );
    }

    const ratio = size[0] > 0 && size[1] > 0 ? size[0] / size[1] : 16 / 9;

    return (
        <div className="vp-ambient-stage">
            <video ref={ambientVideo} className="vp-ambient-bg" src={url} muted playsInline preload="metadata" aria-hidden="true" />
            <div className="vp-video-frame" style={{ aspectRatio: `${size[0]}/${size[1]}`, width: `min(100%, ${Math.round(350 * ratio)}px)` }}>
                <video
                    className="vp-video-element"
                    playsInline
                    ref={video}
                    src={url}
                    preload="metadata"
                    onClick={limit === 0 ? togglePlay : undefined}
                    onError={() => setError(true)}
                    onLoadedMetadata={(e) => {
                        const el = e.currentTarget;
                        const vw = el.videoWidth || 16;
                        const vh = el.videoHeight || 9;
                        setSize([vw, vh]);
                        setDuration(el.duration || 0);
                        onSize(el.videoWidth, el.videoHeight, el.duration || 0);
                    }}
                    onTimeUpdate={(e) => {
                        const currentTime = e.currentTarget.currentTime;
                        setTime(currentTime);
                        syncAmbientTime(currentTime);
                    }}
                    onSeeked={(e) => syncAmbientTime(e.currentTarget.currentTime)}
                    onPlay={() => {
                        setPlaying(true);
                        if (ambientVideo.current) {
                            ambientVideo.current.currentTime = video.current?.currentTime || 0;
                            void ambientVideo.current.play().catch(() => {});
                        }
                    }}
                    onPause={() => {
                        setPlaying(false);
                        ambientVideo.current?.pause();
                    }}
                />
                {limit > 0 && (
                    <div
                        ref={layer}
                        className="vp-region-layer"
                        onPointerDown={(e) => start(e, "draw", limit === 1 ? 0 : regions.length < limit ? regions.length : Math.min(active, limit - 1))}
                        onPointerMove={move}
                        onPointerUp={finishDrag}
                        onPointerCancel={() => {
                            if (drag.current) onChange(drag.current.before);
                            drag.current = null;
                        }}
                        onLostPointerCapture={finishDrag}
                    >
                        {regions.map((region, index) => {
                            const isActive = active === index;
                            return (
                                <div
                                    key={index}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`选区 ${index + 1}`}
                                    onFocus={() => onActive(index)}
                                    onPointerDown={(e) => start(e, "move", index)}
                                    className={`vp-region-box ${isActive ? "is-active" : ""}`}
                                    style={{
                                        left: `${region.top_left_x * 100}%`,
                                        top: `${region.top_left_y * 100}%`,
                                        width: `${(region.bottom_right_x - region.top_left_x) * 100}%`,
                                        height: `${(region.bottom_right_y - region.top_left_y) * 100}%`,
                                    }}
                                >
                                    {limit > 1 && <span className="vp-region-index">{index + 1}</span>}
                                    {isActive &&
                                        (["nw", "ne", "sw", "se"] as const).map((handle) => (
                                            <span
                                                key={handle}
                                                aria-label="调整选区"
                                                className="vp-region-handle"
                                                style={{
                                                    left: handle.includes("w") ? 0 : "100%",
                                                    top: handle.includes("n") ? 0 : "100%",
                                                    cursor: `${handle}-resize`,
                                                }}
                                                onPointerDown={(e) => start(e, handle, index)}
                                            >
                                                <span className="vp-region-handle-dot" />
                                            </span>
                                        ))}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {!playing && (
                <button
                    type="button"
                    aria-label="播放视频"
                    className="vp-center-play"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={togglePlay}
                >
                    <Play />
                </button>
            )}

            <div className="vp-player-bar" onPointerDown={(e) => e.stopPropagation()}>
                <button type="button" className="vp-player-toggle" aria-label={playing ? "暂停" : "播放"} onClick={togglePlay}>
                    {playing ? <Pause /> : <Play />}
                </button>
                <input
                    type="range"
                    aria-label="视频时间轴"
                    className="vp-player-range"
                    min={0}
                    max={duration || 1}
                    step={0.05}
                    value={time}
                    onChange={(e) => {
                        const nextTime = Number(e.target.value);
                        if (video.current) video.current.currentTime = nextTime;
                        syncAmbientTime(nextTime);
                        setTime(nextTime);
                    }}
                />
                <span className="vp-player-time">
                    {formatTimecode(time)} / {formatTimecode(duration)}
                </span>
            </div>
        </div>
    );
}
