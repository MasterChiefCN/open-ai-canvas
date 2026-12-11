import { apiBaseURL, http } from "./request";

export interface PlatformSupportSetting {
    enabled: boolean;
    qrCodeDataUrl: string;
}

const adminPath = "/admin/settings/features/platform-support";
const publicPath = "/public/platform-support";

export const adminPlatformSupportQueryKey = ["admin", "platform-support"] as const;
export const publicPlatformSupportQueryKey = ["public", "platform-support"] as const;
export const platformSupportQRCodeUrl = `${apiBaseURL.replace(/\/+$/, "")}${publicPath}/qr-code`;

export function getAdminPlatformSupport(signal?: AbortSignal) {
    return http.get<PlatformSupportSetting>(adminPath, { signal });
}

export function updateAdminPlatformSupport(setting: PlatformSupportSetting) {
    return http.put<PlatformSupportSetting>(adminPath, setting);
}

export function getPublicPlatformSupport(signal?: AbortSignal) {
    return http.get<{ enabled: boolean }>(publicPath, { session: "public", signal });
}
