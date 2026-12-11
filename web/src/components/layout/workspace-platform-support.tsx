import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Popover } from "antd";
import { Headset } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getPublicPlatformSupport, platformSupportQRCodeUrl, publicPlatformSupportQueryKey } from "@/services/api/platform-support";
import "./workspace-platform-support.css";

export function WorkspacePlatformSupport({ compact }: { compact: boolean }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const { data, isError } = useQuery({ queryKey: publicPlatformSupportQueryKey, queryFn: ({ signal }) => getPublicPlatformSupport(signal), staleTime: 0 });

    if (!data?.enabled || isError) return null;

    const title = t("shell.contactSupport");
    return (
        <Popover
            open={open}
            onOpenChange={setOpen}
            trigger={compact ? "click" : ["hover", "click"]}
            placement="bottomRight"
            arrow={false}
            destroyOnHidden
            rootClassName="workspace-platform-support-popover"
            content={
                <div className="workspace-platform-support-card">
                    <strong>{title}</strong>
                    <img className="workspace-platform-support-qr" src={platformSupportQRCodeUrl} alt={t("shell.supportQrCode")} />
                </div>
            }
        >
            <button
                type="button"
                className="app-workspace-topbar-icon-button"
                aria-label={title}
                aria-expanded={open}
                onKeyDown={(event) => {
                    if (event.key !== "Escape" || !open) return;
                    event.stopPropagation();
                    setOpen(false);
                }}
            >
                <Headset aria-hidden="true" />
            </button>
        </Popover>
    );
}
