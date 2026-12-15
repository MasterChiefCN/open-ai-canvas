import { useRef, useState, type PointerEvent } from "react";
import { Pause, Play } from "lucide-react";
import type { Region } from "@/services/api/video-tools";

const clamp = (x: number, max = 1) => Math.min(max, Math.max(0, x));
type Handle = "draw" | "move" | "nw" | "ne" | "sw" | "se";
type Drag = { x: number; y: number; index: number; action: Handle; before: Region[]; pointer: number };
const minimum = 0.005;
export function VideoRegionEditor({
    url,
    regions,
    limit,
    active,
    onActive,
    onChange,
    onSize,
}: {
    url: string;
    regions: Region[];
    limit: number;
    active: number;
    onActive: (index: number) => void;
    onChange: (values: Region[]) => void;
    onSize: (w: number, h: number, duration: number) => void;
}) {
    const [size, setSize] = useState([16, 9]);
    const [playing, setPlaying] = useState(false);
    const [time, setTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [error, setError] = useState(false);
    const video = useRef<HTMLVideoElement>(null);
    const drag = useRef<Drag | null>(null);
    const layer = useRef<HTMLDivElement>(null);
    function point(e: PointerEvent) {
        const bounds = layer.current!.getBoundingClientRect();
        return { x: clamp((e.clientX - bounds.left) / bounds.width), y: clamp((e.clientY - bounds.top) / bounds.height) };
    }
    function start(e: PointerEvent, action: Handle, index: number) {
        if (!e.isPrimary || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        video.current?.pause();
        layer.current!.setPointerCapture(e.pointerId);
        drag.current = { ...point(e), action, index, before: regions, pointer: e.pointerId };
        onActive(index);
    }
    function move(e: PointerEvent) {
        const d = drag.current;
        if (!d || d.pointer !== e.pointerId) return;
        const { x, y } = point(e);
        const b = d.before[d.index];
        let next: Region;
        if (d.action === "draw") {
            next = { top_left_x: Math.min(x, d.x), top_left_y: Math.min(y, d.y), bottom_right_x: Math.max(x, d.x), bottom_right_y: Math.max(y, d.y) };
            if (next.bottom_right_x - next.top_left_x < minimum || next.bottom_right_y - next.top_left_y < minimum) return;
        } else if (d.action === "move") {
            const w = b.bottom_right_x - b.top_left_x,
                h = b.bottom_right_y - b.top_left_y;
            const left = clamp(b.top_left_x + x - d.x, 1 - w),
                top = clamp(b.top_left_y + y - d.y, 1 - h);
            next = { top_left_x: left, top_left_y: top, bottom_right_x: Math.min(1, left + w), bottom_right_y: Math.min(1, top + h) };
        } else {
            next = { ...b };
            if (d.action.includes("w")) next.top_left_x = Math.min(x, b.bottom_right_x - minimum);
            else next.bottom_right_x = Math.max(x, b.top_left_x + minimum);
            if (d.action.includes("n")) next.top_left_y = Math.min(y, b.bottom_right_y - minimum);
            else next.bottom_right_y = Math.max(y, b.top_left_y + minimum);
        }
        const values = [...d.before];
        values[d.index] = next;
        onChange(values);
    }
    if (error)
        return (
            <div role="alert" className="p-6 text-sm">
                浏览器无法解码该视频，请更换可预览的 H.264 MP4 文件。
            </div>
        );
    return (
        <>
            <div className="grid min-h-52 place-items-center overflow-hidden rounded-xl bg-black">
                <div className="relative" style={{ aspectRatio: String(size[0]) + "/" + size[1], width: "min(100%, " + (48 * size[0]) / size[1] + "vh)" }}>
                    <video
                        className="block size-full"
                        playsInline
                        ref={video}
                        src={url}
                        preload="metadata"
                        onError={() => setError(true)}
                        onLoadedMetadata={(e) => {
                            const el = e.currentTarget;
                            setSize([el.videoWidth, el.videoHeight]);
                            setDuration(el.duration);
                            onSize(el.videoWidth, el.videoHeight, el.duration);
                        }}
                        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                        onPlay={() => setPlaying(true)}
                        onPause={() => setPlaying(false)}
                    />
                    {limit > 0 && (
                        <div
                            ref={layer}
                            className="absolute inset-0 touch-none select-none cursor-crosshair"
                            onPointerDown={(e) => start(e, "draw", limit === 1 ? 0 : regions.length < limit ? regions.length : Math.min(active, limit - 1))}
                            onPointerMove={move}
                            onPointerUp={() => {
                                drag.current = null;
                            }}
                            onPointerCancel={() => {
                                if (drag.current) onChange(drag.current.before);
                                drag.current = null;
                            }}
                            onLostPointerCapture={() => {
                                drag.current = null;
                            }}
                        >
                            {regions.map((r, index) => (
                                <div
                                    key={index}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={"选区 " + (index + 1)}
                                    onFocus={() => onActive(index)}
                                    onPointerDown={(e) => start(e, "move", index)}
                                    className={"absolute cursor-move border-2 " + (active === index ? "z-10 border-amber-300 bg-amber-300/15" : "border-white bg-white/10")}
                                    style={{ left: r.top_left_x * 100 + "%", top: r.top_left_y * 100 + "%", width: (r.bottom_right_x - r.top_left_x) * 100 + "%", height: (r.bottom_right_y - r.top_left_y) * 100 + "%" }}
                                >
                                    <span className="pointer-events-none absolute left-0 top-0 rounded-sm bg-black/75 px-1 text-xs text-white">{index + 1}</span>
                                    {active === index &&
                                        (["nw", "ne", "sw", "se"] as const).map((handle) => (
                                            <span
                                                key={handle}
                                                className="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center"
                                                style={{ left: handle.includes("w") ? 0 : "100%", top: handle.includes("n") ? 0 : "100%", cursor: handle + "-resize" }}
                                                onPointerDown={(e) => start(e, handle, index)}
                                            >
                                                <span className="size-2.5 rounded-full bg-white shadow" />
                                            </span>
                                        ))}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
            <div className="mt-3 flex items-center gap-3">
                <button
                    type="button"
                    aria-label={playing ? "暂停" : "播放"}
                    onClick={() => {
                        const el = video.current;
                        if (el) void (playing ? el.pause() : el.play());
                    }}
                >
                    {playing ? <Pause size={17} /> : <Play size={17} />}
                </button>
                <input
                    type="range"
                    aria-label="视频时间轴"
                    className="min-w-0 flex-1 accent-primary"
                    min={0}
                    max={duration || 1}
                    step={0.01}
                    value={time}
                    onChange={(e) => {
                        if (video.current) video.current.currentTime = Number(e.target.value);
                        setTime(Number(e.target.value));
                    }}
                />
                <span className="text-xs tabular-nums text-muted-foreground">
                    {time.toFixed(2)} / {duration.toFixed(2)} s
                </span>
            </div>
        </>
    );
}
