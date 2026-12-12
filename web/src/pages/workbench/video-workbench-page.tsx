import { App, Spin } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { localForageStorageForScope } from "@/lib/localforage-storage";
import { resolveWorkbenchResourceURL } from "@/services/api/workbench";
import { useUserStore } from "@/stores/use-user-store";
import { WorkbenchPage } from "./image-workbench-page";
import type { WorkbenchReference } from "./workbench-composer";

const draftKey = "workbench-video-draft-v1";

export type VideoDraft = {
    prompt: string;
    references: WorkbenchReference[];
    ratio: string;
    seconds: string;
    videoQuality: string;
};

// 保留引用标识和顺序，临时预览链接只在当前会话有效。
type SavedVideoDraft = Omit<VideoDraft, "references"> & {
    references: Pick<WorkbenchReference, "id" | "name" | "kind" | "resourceId" | "slotKey">[];
};

async function readDraft(raw: string): Promise<VideoDraft> {
    const saved: SavedVideoDraft = JSON.parse(raw);
    if (typeof saved.prompt !== "string" || !Array.isArray(saved.references) || ![saved.ratio, saved.seconds, saved.videoQuality].every((v) => typeof v === "string")) throw new Error("草稿格式错误");
    const references = await Promise.all(
        saved.references.map(async ({ id, name, kind, resourceId, slotKey }): Promise<WorkbenchReference> => {
            if (!resourceId || !id || !name || !["image", "video", "audio"].includes(kind)) throw new Error("素材信息不完整");
            const previewUrl = await resolveWorkbenchResourceURL(resourceId, kind === "image" ? "thumbnail" : "original").catch(() => null);
            return { id, name, kind, resourceId, slotKey, previewUrl: previewUrl || "", uploading: false, progress: 100, ...(!previewUrl ? { error: "素材已失效或暂时无法读取" } : {}) };
        }),
    );
    return { prompt: saved.prompt, ratio: saved.ratio, seconds: saved.seconds, videoQuality: saved.videoQuality, references };
}

function VideoWorkspace({ userId }: { userId: string }) {
    const { message } = App.useApp();
    const storage = useMemo(() => localForageStorageForScope(userId), [userId]);
    const [params] = useSearchParams();
    const [externalEntry] = useState(() => Boolean(params.get("ref") || params.get("tool") || params.get("context")));
    const [key] = useState(() => (externalEntry || params.get("draft") === "external" ? draftKey + "-external" : draftKey));
    const [initial, setInitial] = useState<VideoDraft | null | undefined>(externalEntry ? null : undefined);
    useEffect(() => {
        if (externalEntry) return;
        let live = true;
        void Promise.resolve(storage.getItem(key))
            .then((raw) => (raw ? readDraft(raw) : null))
            .then((draft) => {
                if (live) setInitial(draft);
            })
            .catch(() => {
                if (!live) return;
                setInitial(null);
                message.warning("本机视频草稿读取失败，可从智能编导或任务记录恢复。");
            });
        return () => {
            live = false;
        };
    }, [storage, externalEntry, message, key]);
    const save = useCallback(
        (draft: VideoDraft) => {
            const { prompt, ratio, seconds, videoQuality, references } = draft;
            if (references.some((item) => !item.resourceId || item.uploading)) return;
            const saved: SavedVideoDraft = { prompt, ratio, seconds, videoQuality, references: references.map(({ id, name, kind, resourceId, slotKey }) => ({ id, name, kind, resourceId, slotKey })) };
            const write = references.length || prompt.trim() ? storage.setItem(key, JSON.stringify(saved)) : storage.removeItem(key);
            void Promise.resolve(write).catch(() => message.warning({ key: draftKey, content: "本机草稿保存失败，请及时复制脚本。" }));
        },
        [storage, message, key],
    );
    if (initial === undefined) return <Spin tip="正在恢复视频草稿…" size="large" fullscreen />;
    return <WorkbenchPage kind="video" initialDraft={initial || undefined} onVideoDraftChange={save} />;
}

export default function VideoWorkbenchPage() {
    const userId = useUserStore((state) => state.user?.id);
    return userId ? <VideoWorkspace key={userId} userId={userId} /> : null;
}
