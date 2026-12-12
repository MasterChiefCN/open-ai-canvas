import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Skeleton } from "antd";
import { Headset, Upload } from "lucide-react";
import { Switch } from "@/pages/admin/ui/controls";
import { cn } from "@/lib/utils";
import { adminPlatformSupportQueryKey, getAdminPlatformSupport, publicPlatformSupportQueryKey, updateAdminPlatformSupport, type PlatformSupportSetting } from "@/services/api/platform-support";

const supportedImageTypes = ["image/png", "image/jpeg", "image/webp"];
const maxQRCodeBytes = 1024 * 1024;

export function PlatformSupportSettingsRow() {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const input = useRef<HTMLInputElement>(null);
    const [draft, setDraft] = useState<PlatformSupportSetting | null>(null);
    const [reading, setReading] = useState(false);
    const saved = useQuery({ queryKey: adminPlatformSupportQueryKey, queryFn: ({ signal }) => getAdminPlatformSupport(signal) });
    const save = useMutation({
        mutationFn: updateAdminPlatformSupport,
        onSuccess: async (value) => {
            await queryClient.cancelQueries({ queryKey: adminPlatformSupportQueryKey });
            queryClient.setQueryData(adminPlatformSupportQueryKey, value);
            await queryClient.cancelQueries({ queryKey: publicPlatformSupportQueryKey });
            queryClient.setQueryData(publicPlatformSupportQueryKey, { enabled: value.enabled });
            setDraft(null);
            message.success(value.enabled ? "平台客服已保存" : "平台客服已关闭");
        },
        onError: (error) => {
            message.error(error instanceof Error ? error.message : "保存平台客服设置失败");
        },
    });
    const value = draft ?? saved.data;
    const setting = value && { ...value, qrCodeDataUrl: value.enabled ? value.qrCodeDataUrl : (saved.data?.qrCodeDataUrl ?? "") };
    const changed = setting?.enabled !== saved.data?.enabled || setting?.qrCodeDataUrl !== saved.data?.qrCodeDataUrl;
    const canSave = setting && changed && !reading && !save.isPending && (!setting.enabled || !!setting.qrCodeDataUrl);

    const selectQRCode = (file: File, current: PlatformSupportSetting) => {
        if (!supportedImageTypes.includes(file.type) || file.size === 0 || file.size > maxQRCodeBytes) {
            message.error("请选择 1 MB 以内的 PNG、JPG 或 WebP 图片");
            return;
        }
        setReading(true);
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === "string") setDraft({ ...current, qrCodeDataUrl: reader.result });
        };
        reader.onerror = () => message.error("无法读取二维码图片，请重新选择");
        reader.onloadend = () => setReading(false);
        reader.readAsDataURL(file);
    };

    return (
        <form
            className={cn("afp-row", !saved.data?.enabled && "is-off")}
            aria-label="平台客服设置"
            onSubmit={(event) => {
                event.preventDefault();
                if (canSave) save.mutate(setting);
            }}
        >
            <div className="afp-row-main">
                <span className="afp-row-icon">
                    <Headset className="size-4" aria-hidden="true" />
                </span>
                <div className="afp-row-copy">
                    <div className="afp-row-title">
                        <strong>平台客服</strong>
                        <span className="afp-location">工作区 · 右上角</span>
                    </div>
                    <p>开启并保存后，用户可以在工作区顶栏查看客服二维码。手机端请打开右上角的更多菜单。</p>
                    {saved.isPending ? <Skeleton.Input active size="small" /> : null}
                    {saved.isError ? <p role="alert">无法读取平台客服设置，请刷新状态后重试。</p> : null}
                    {value?.enabled ? (
                        <div className="afp-support-field">
                            {value.qrCodeDataUrl ? <img className="afp-support-preview" src={value.qrCodeDataUrl} alt="客服二维码预览" /> : null}
                            <div className="afp-support-upload">
                                <input
                                    ref={input}
                                    type="file"
                                    accept={supportedImageTypes.join(",")}
                                    hidden
                                    onChange={(event) => {
                                        const file = event.currentTarget.files?.[0];
                                        event.currentTarget.value = "";
                                        if (file) selectQRCode(file, value);
                                    }}
                                />
                                <Button size="small" icon={<Upload className="size-4" />} disabled={save.isPending} loading={reading} onClick={() => input.current?.click()}>
                                    {value.qrCodeDataUrl ? "更换二维码" : "上传二维码"}
                                </Button>
                                <p>PNG、JPG 或 WebP，最大 1 MB、2048 × 2048 像素。</p>
                            </div>
                        </div>
                    ) : null}
                </div>
            </div>
            {value ? (
                <div className="afp-row-control">
                    <Switch checked={value.enabled} disabled={reading || save.isPending} onChange={(enabled) => setDraft({ ...value, enabled })} aria-label="启用平台客服" />
                    <Button htmlType="submit" size="small" loading={save.isPending} disabled={!canSave}>
                        保存客服
                    </Button>
                </div>
            ) : null}
        </form>
    );
}
