import { Button } from "antd";
import { useEffect, useState } from "react";
import { videoDurationAllowed, videoProfileForOperation, type VideoCapabilityConfig } from "@/lib/model-capabilities";
import { resolveWorkbenchResourceURL } from "@/services/api/workbench";
import type { DirectorTransfer } from "../director/director-draft";

export function DirectorImport({
    draft,
    profile,
    maxChars,
    occupied,
    onApply,
    onDismiss,
}: {
    draft: DirectorTransfer;
    profile?: VideoCapabilityConfig;
    maxChars: number;
    occupied: boolean;
    onApply: (images: Array<{ name: string; resourceId: string; previewUrl: string; kind: "image" }>) => void;
    onDismiss: () => void;
}) {
    const [urls, setUrls] = useState<string[]>();
    useEffect(() => {
        let live = true;
        void Promise.all(draft.images.map(async (image) => (await resolveWorkbenchResourceURL(image.resourceId, "thumbnail")) || "")).then((values) => {
            if (live) setUrls(values);
        });
        return () => {
            live = false;
        };
    }, [draft]);
    const operation = draft.images.length ? "image_to_video" : "text_to_video";
    const limits = profile && videoProfileForOperation(profile, operation);
    const issue = occupied
        ? "请先清空当前描述和素材，并切换至自由创作"
        : !limits
          ? "请选择视频模型"
          : draft.prompt.length > maxChars
            ? "脚本超出 " + maxChars + " 字，请返回智能编导精简"
            : !limits.operations.includes(operation) || draft.images.length > limits.references.maxImages
              ? "请选择支持当前素材数量的模型"
              : !limits.ratios.includes(draft.ratio)
                ? "当前模型不支持该画幅"
                : limits.durationSupported !== false && !videoDurationAllowed(limits, draft.seconds)
                  ? "当前模型不支持该时长"
                  : !urls
                    ? "正在读取图片…"
                    : urls.some((url) => !url)
                      ? "图片读取失败，请返回智能编导重新选择"
                      : "";
    return (
        <div className="wb-handoff-status">
            <span role="status">
                智能编导 · {draft.images.length} 图 · {draft.seconds} 秒 · {draft.ratio}
                {issue && (
                    <>
                        <br />
                        {issue}
                    </>
                )}
            </span>
            <Button
                size="small"
                type="primary"
                disabled={!!issue}
                onClick={() => {
                    if (!urls || issue) return;
                    onApply(draft.images.map(({ resourceId }, index) => ({ resourceId, kind: "image", name: "图片" + (index + 1), previewUrl: urls[index]! })));
                }}
            >
                带入脚本
            </Button>
            <Button size="small" type="text" onClick={onDismiss}>
                忽略
            </Button>
        </div>
    );
}
