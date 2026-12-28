import { create } from "zustand";

import { DEFAULT_DRAWING_ENGINE, type CanvasDrawingEngineSetting } from "@/lib/canvas/canvas-drawing-engine";
import type { PublicUserGroup } from "@/services/api/user-groups";

export type LocalUser = {
    id: string;
    username: string;
    email?: string;
    phone?: string;
    emailVerifiedAt?: string;
    phoneVerifiedAt?: string;
    displayName: string;
    avatarUrl?: string;
    avatarMode?: "custom" | "default" | "";
    avatarPreset?: string;
    identityProvider?: string;
    identityId?: string;
    identityUsername?: string;
    role: "admin" | "user";
    status: "active" | "disabled";
    userGroup?: string;
    lastLoginAt?: string;
    createdAt?: string;
    updatedAt?: string;
};

export type RuntimeLimits = {
    activeTaskLimit: number;
    resourceUploadMB: number;
    recycleBinRetentionDays?: number;
};

export type HomeHallMode = "inspirations" | "discover" | "both";

export type FeatureAvailability = {
    welcomeEnabled: boolean;
    shortDramaEnabled: boolean;
    taskCenterEnabled: boolean;
    creditsEnabled: boolean;
    teamsEnabled: boolean;
    customChannelsEnabled: boolean;
    frontendModelsEnabled: boolean;
    pluginCenterEnabled: boolean;
    systemPluginsVisibleToUsers: boolean;
    inspirationSourcesVisible: boolean;
    imageWorkbenchEnabled: boolean;
    videoWorkbenchEnabled: boolean;
    ecommerceEnabled: boolean;
    ecommerceVideoEnabled: boolean;
    localBridgeEnabled: boolean;
    homeHallMode: HomeHallMode;
    homeAccountChangelogVisible: boolean;
    tutorialEnabled: boolean;
    tutorialUrl: string;
    configured?: boolean;
    updatedBy?: string;
    updatedAt?: string;
};

export const defaultFeatureAvailability: FeatureAvailability = {
    welcomeEnabled: true,
    shortDramaEnabled: true,
    taskCenterEnabled: true,
    creditsEnabled: true,
    teamsEnabled: false,
    customChannelsEnabled: true,
    frontendModelsEnabled: false,
    pluginCenterEnabled: true,
    systemPluginsVisibleToUsers: true,
    inspirationSourcesVisible: true,
    imageWorkbenchEnabled: false,
    videoWorkbenchEnabled: false,
    ecommerceEnabled: false,
    ecommerceVideoEnabled: false,
    localBridgeEnabled: false,
    homeHallMode: "inspirations",
    homeAccountChangelogVisible: true,
    tutorialEnabled: false,
    tutorialUrl: "",
};

// 游客尚未取得站点配置时，只显示固定入口，避免短剧、插件和创作历史先出现再消失。
const guestFeatureDefaults: FeatureAvailability = {
    ...defaultFeatureAvailability,
    shortDramaEnabled: false,
    pluginCenterEnabled: false,
    taskCenterEnabled: false,
    inspirationSourcesVisible: false,
};

export type PublicHomeFeatures = Pick<
    FeatureAvailability,
    "homeHallMode" | "inspirationSourcesVisible" | "imageWorkbenchEnabled" | "videoWorkbenchEnabled" | "shortDramaEnabled" | "pluginCenterEnabled" | "taskCenterEnabled" | "teamsEnabled" | "ecommerceEnabled" | "creditsEnabled"
>;

type UserStore = {
    hydrated: boolean;
    user: LocalUser | null;
    runtimeLimits: RuntimeLimits;
    drawingEngine: CanvasDrawingEngineSetting;
    features: FeatureAvailability;
    referralAvailable: boolean;
    /** 当前账号分组的展示信息（徽章、折扣）；由会话接口下发。 */
    userGroup: PublicUserGroup | null;
    setUser: (user: LocalUser | null) => void;
    setRuntimeLimits: (limits?: RuntimeLimits) => void;
    setDrawingEngine: (setting?: CanvasDrawingEngineSetting) => void;
    setFeatures: (features?: FeatureAvailability | PublicHomeFeatures) => void;
    setReferralAvailable: (available?: boolean) => void;
    setUserGroup: (group?: PublicUserGroup | null) => void;
    setHydrated: (hydrated: boolean) => void;
    clearSession: () => void;
};

export const useUserStore = create<UserStore>()((set) => ({
    hydrated: false,
    user: null,
    runtimeLimits: { activeTaskLimit: 5, resourceUploadMB: 50, recycleBinRetentionDays: 30 },
    drawingEngine: { defaultEngine: DEFAULT_DRAWING_ENGINE },
    features: guestFeatureDefaults,
    referralAvailable: false,
    userGroup: null,
    setUser: (user) => set({ user }),
    setRuntimeLimits: (runtimeLimits) => set({ runtimeLimits: runtimeLimits || { activeTaskLimit: 5, resourceUploadMB: 50, recycleBinRetentionDays: 30 } }),
    setDrawingEngine: (drawingEngine) => set({ drawingEngine: drawingEngine || { defaultEngine: DEFAULT_DRAWING_ENGINE } }),
    setFeatures: (features) => set((state) => ({ features: { ...(state.user ? defaultFeatureAvailability : guestFeatureDefaults), ...features } })),
    setReferralAvailable: (available) => set({ referralAvailable: Boolean(available) }),
    setUserGroup: (userGroup) => set({ userGroup: userGroup || null }),
    setHydrated: (hydrated) => set({ hydrated }),
    clearSession: () =>
        set({
            user: null,
            runtimeLimits: { activeTaskLimit: 5, resourceUploadMB: 50, recycleBinRetentionDays: 30 },
            drawingEngine: { defaultEngine: DEFAULT_DRAWING_ENGINE },
            features: guestFeatureDefaults,
            referralAvailable: false,
            userGroup: null,
        }),
}));
