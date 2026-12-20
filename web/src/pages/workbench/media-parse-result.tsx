import { App, Button, Image } from "antd";
import { Copy, Download, Music, Play } from "lucide-react";
import { useState } from "react";
import { toSRT } from "@/lib/media-parse";
import type { ParsedMedia, ParsedWork } from "@/services/api/media-parse";
import { saveAs } from "file-saver";

const labels = { image: "图片", audio: "音频", cover: "封面", video: "视频" };
function Direct({ url, label }: { url: string; label: string }) {
    return (
        <a className="mp-download" href={url} download target="_blank" rel="noopener noreferrer">
            <Download size={15} />
            {label}
        </a>
    );
}
function CopyText({ value, label }: { value: string; label: string }) {
    const { message } = App.useApp();
    async function copy() {
        try {
            await navigator.clipboard.writeText(value);
            message.success("已复制" + label);
        } catch {
            message.error("浏览器未允许复制，请长按或选中文字复制。");
        }
    }
    return (
        <Button size="small" icon={<Copy size={14} />} onClick={() => void copy()}>
            复制{label}
        </Button>
    );
}

function Asset({ item, index, preview }: { item: ParsedMedia; index: number; preview: boolean }) {
    const [failed, setFailed] = useState(false);
    const photo = item.kind === "image" || item.kind === "cover";
    const trial = item.kind === "audio" && preview;
    const title = trial ? "试听片段" : item.liveUrl ? "实况照片" : labels[item.kind];
    return (
        <article className={"mp-asset mp-" + item.kind}>
            <div className="mp-line">
                <strong>
                    {title} {index + 1}
                </strong>
                {item.kind === "audio" && <Music size={17} />}
            </div>
            {failed ? (
                <p className="mp-help">无法预览，{trial ? "请在原平台试听。" : "请尝试直接下载。"}</p>
            ) : photo ? (
                <Image alt={title} src={item.url} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
            ) : item.kind === "video" ? (
                <video controls playsInline preload="none" src={item.url} onError={() => setFailed(true)} />
            ) : (
                <audio controls preload="none" src={item.url} onError={() => setFailed(true)} />
            )}
            {item.liveUrl && (
                <details>
                    <summary>
                        <Play size={14} />
                        查看动态片段
                    </summary>
                    <video controls playsInline preload="none" src={item.liveUrl} />
                    <Direct label="下载动态片段" url={item.liveUrl} />
                </details>
            )}
            {trial ? (
                <p className="mp-help">来源平台仅提供片段，无法下载完整音频。</p>
            ) : (
                <div className="mp-actions">
                    <Direct url={item.url} label={"下载" + labels[item.kind]} />
                    <CopyText value={item.url} label="链接" />
                </div>
            )}
        </article>
    );
}

// Browser-only archive. Never proxy external downloads or buffer an unbounded gallery.
async function saveAlbum(images: ParsedMedia[], name: string) {
    const { zipSync } = await import("fflate");
    const entries: Record<string, Uint8Array> = {};
    let remaining = 64 * 1024 * 1024;
    for (const [i, image] of images.entries()) {
        const response = await fetch(image.url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000) });
        const mime = response.headers.get("content-type")?.split(";")[0]?.toLowerCase() || "";
        const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif", "image/gif": "gif" } as Record<string, string>)[mime];
        if (!response.ok || !response.body || !ext || Number(response.headers.get("content-length")) > remaining) {
            await response.body?.cancel();
            throw new Error();
        }
        const reader = response.body.getReader();
        const blocks: Uint8Array[] = [];
        let size = 0;
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            remaining -= value.byteLength;
            if (remaining < 0) {
                await reader.cancel();
                throw new Error();
            }
            size += value.byteLength;
            blocks.push(value);
        }
        if (!size) throw new Error();
        const data = new Uint8Array(size);
        let offset = 0;
        for (const block of blocks) {
            data.set(block, offset);
            offset += block.byteLength;
        }
        entries[String(i + 1).padStart(3, "0") + "." + ext] = data;
    }
    saveAs(new Blob([new Uint8Array(zipSync(entries, { level: 0 }))], { type: "application/zip" }), name + ".zip");
}

export function MediaParseResult({ work }: { work: ParsedWork }) {
    const [zipping, setZipping] = useState(false);
    const [zipFailed, setZipFailed] = useState(false);
    const images = work.items.filter((i) => i.kind === "image");
    const name = (work.title || work.platform).slice(0, 48).replace(/[\\/:*?"<>|]/g, "_");
    const text = work.description || work.title;
    const subtitles = work.subtitles ?? [];
    const caption = subtitles.map((s) => s.text).join("\n");
    async function pack() {
        setZipping(true);
        setZipFailed(false);
        try {
            await saveAlbum(images, name);
        } catch {
            setZipFailed(true);
        } finally {
            setZipping(false);
        }
    }
    function saveText(content: string, extension: string) {
        saveAs(new Blob([content], { type: "text/plain;charset=utf-8" }), name + "." + extension);
    }
    return (
        <section className="mp-box mp-result">
            <div className="mp-line">
                <span className="mp-help">
                    {work.platform}
                    {work.author ? " · " + work.author : ""}
                    {work.authorId ? " · " + work.authorId : ""}
                </span>
                {images.length > 1 && (
                    <Button loading={zipping} icon={<Download size={15} />} onClick={() => void pack()}>
                        打包下载 {images.length} 张图片
                    </Button>
                )}
            </div>
            <h2>{work.title || "解析结果"}</h2>
            <p className="mp-help">链接可能过期，请及时下载。如果点击后打开预览页，可长按或右键保存。</p>
            {zipFailed && (
                <p role="alert" className="mp-warning">
                    来源平台限制读取或图片总量超过 64 MB，无法打包，请逐张下载。
                </p>
            )}
            <div className="mp-gallery">
                {work.items.map((item, index) => (
                    <Asset key={item.url} item={item} index={index} preview={work.preview} />
                ))}
            </div>
            {text && (
                <details className="mp-words" open={text.length < 180}>
                    <summary>作品文案</summary>
                    <p>{text}</p>
                    <div className="mp-actions">
                        <CopyText value={text} label="文案" />
                        <Button size="small" onClick={() => saveText(text, "txt")}>
                            下载 TXT
                        </Button>
                    </div>
                </details>
            )}
            {caption && (
                <details className="mp-words">
                    <summary>字幕 · {subtitles.length} 条</summary>
                    <div className="mp-actions">
                        <CopyText value={caption} label="字幕" />
                        <Button size="small" onClick={() => saveText(toSRT(subtitles), "srt")}>
                            下载 SRT
                        </Button>
                    </div>
                    {subtitles.map((sub, i) => (
                        <p key={i}>
                            <span className="mp-help">
                                {sub.start.toFixed(2)} – {sub.end.toFixed(2)} 秒　
                            </span>
                            {sub.text}
                        </p>
                    ))}
                </details>
            )}
        </section>
    );
}
