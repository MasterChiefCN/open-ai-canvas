import { afterAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import type { AuthPanelProps } from "@/components/auth/auth-panel";

const dom = new Window({ url: "http://localhost/" });
for (const [key, value] of Object.entries({
    window: dom,
    __APP_VERSION__: "test",
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    CustomEvent: dom.CustomEvent,
    ResizeObserver: dom.ResizeObserver,
    MutationObserver: dom.MutationObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
}))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
afterAll(() => dom.happyDOM.abort());

// 只挂载参与入口显示的组件，隔离全局通知、引导和账户后台任务。
mock.module("@/components/layout/app-top-nav", () => ({ AppWorkspaceShell: ({ children }: { children: React.ReactNode }) => children }));
mock.module("@/components/layout/workspace-sidebar-history", () => ({ WorkspaceSidebarHistory: () => null }));
mock.module("@/components/layout/workspace-sidebar-checkin", () => ({ WorkspaceSidebarCheckin: () => null }));
mock.module("@/components/layout/workspace-sidebar-storage-meter", () => ({ WorkspaceSidebarStorageMeter: () => null }));
mock.module("@/components/layout/workspace-platform-support", () => ({ WorkspacePlatformSupport: () => null }));
mock.module("@/components/layout/system-announcement-center", () => ({ SystemAnnouncementCenter: () => null }));
mock.module("@/lib/workspace-route-modules", () => ({ preloadWorkspaceRoute: () => {} }));
mock.module("@/components/auth/auth-panel", () => ({
    AuthPanel: ({ next, variant, onAuthenticated }: AuthPanelProps) => (
        <button
            data-login={variant}
            onClick={() => {
                useUserStore.getState().setUser({ id: "member", username: "member", displayName: "会员", role: "user", status: "active" });
                onAuthenticated();
            }}
        >
            {next}
        </button>
    ),
}));
mock.module("@/components/ui/product/app-modal", () => ({ AppModal: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? children : null) }));
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, Routes, Route, useNavigate } = await import("react-router");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { App } = await import("antd");
const { default: UserLayout } = await import("@/layouts/user-layout");
const { WorkspaceSidebarNav } = await import("@/components/layout/workspace-sidebar-nav");
const { WorkspaceTopBar } = await import("@/components/layout/workspace-top-bar");
const { CreationStudioNav } = await import("@/pages/create/creation-workspace-empty");
const { VideoToolShortcuts } = await import("@/pages/workbench/video-tool-shortcuts");
const { RequireAuth } = await import("@/components/auth/require-auth");
const { AuthRoutePanel } = await import("@/pages/auth/auth-route-panel");
const { default: AuthDialog } = await import("@/components/auth/auth-dialog");
const { useUserStore } = await import("@/stores/use-user-store");
const { useAuthDialogStore } = await import("@/stores/use-auth-dialog-store");
const { useAuthSettingsStore } = await import("@/stores/use-auth-settings-store");
const { apiClient } = await import("@/services/api/request");
const noop = () => {};

function LoginDialog() {
    return <AuthDialog navigate={useNavigate()} />;
}

test.each(["modal", "page"] as const)("站点开关、默认分组快捷工具、%s 登录回跳和身份切换", async (loginMode) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const requests: string[] = [];
    const flags = {
        imageWorkbenchEnabled: true,
        videoWorkbenchEnabled: true,
        pluginCenterEnabled: false,
        shortDramaEnabled: false,
        taskCenterEnabled: false,
        creditsEnabled: true,
        ecommerceEnabled: false,
        teamsEnabled: false,
        homeHallMode: "both",
        inspirationSourcesVisible: false,
    };
    const responses: Record<string, unknown> = {
        "/public/home-hall": flags,
        "/public/tutorial": { url: "https://example.com" },
        "/auth/settings": { loginMode: "modal", registrationEnabled: true },
        "/public/video-tool-shortcuts": ["subtitle_erase", "enhance"],
        "/public/media-parse": { enabled: true, home: true },
        "/workbench/video-tools": { watermark_remove: { home: true }, enhance: { home: false } },
    };
    const original = apiClient.defaults.adapter;
    apiClient.defaults.adapter = async (request) => {
        requests.push(request.url!);
        return { config: request, status: 200, statusText: "OK", headers: {}, data: { code: 0, data: responses[request.url!] } };
    };
    const links = (selector: string) => Array.from(host.querySelectorAll(selector), (link) => link.getAttribute("href"));
    const waitForShortcuts = async (count: number) => {
        for (let i = 0; i < 100 && host.querySelectorAll(".vp-shortcut-pill").length < count; i++) {
            await act(async () => {
                await Bun.sleep(10);
            });
        }
    };
    useAuthSettingsStore.setState({ settings: null, status: "idle" });
    useUserStore.setState({ user: null, hydrated: true });
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <App>
                            <Routes>
                                <Route
                                    path="/"
                                    element={
                                        <UserLayout>
                                            <WorkspaceTopBar sidebarOpen onToggleSidebar={noop} />
                                            <WorkspaceSidebarNav collapsed={false} onNavigate={noop} onOpenSearch={noop} onExpand={noop} onCollapse={noop} />
                                            <CreationStudioNav />
                                            <VideoToolShortcuts />
                                        </UserLayout>
                                    }
                                />
                                <Route path="/login" element={<AuthRoutePanel view="login" />} />
                                <Route
                                    path="/toolbox/video"
                                    element={
                                        <RequireAuth>
                                            <div>视频工作台已打开</div>
                                        </RequireAuth>
                                    }
                                />
                                <Route
                                    path="*"
                                    element={
                                        <RequireAuth>
                                            <div>受保护页面</div>
                                        </RequireAuth>
                                    }
                                />
                            </Routes>
                            <LoginDialog />
                        </App>
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await waitForShortcuts(3);
        expect(links(".app-workspace-nav-link")).toEqual(["/", "/toolbox/image", "/toolbox/video", "/toolbox/media-parse", "/director", "/canvas", "/assets", "/skills", "https://example.com"]);
        expect(links(".creation-studio-card")).toEqual(["/canvas", "/toolbox/image", "/toolbox/video"]);
        expect(links(".vp-shortcut-pill")).toEqual(["/toolbox/media-parse", "/toolbox/video-subtitle-erase", "/toolbox/video-quality-enhance"]);
        expect(host.querySelector(".app-workspace-topbar-wallet")).toBeNull();
        expect(host.querySelector(".app-workspace-topbar")?.textContent).toContain("登录 / 注册");
        expect(requests).not.toContain("/features");
        expect(requests).not.toContain("/workbench/video-tools");
        expect(useUserStore.getState().features.homeHallMode).toBe("both");
        const home = host.querySelector(".creation-studio-card");
        for (const selector of ['.creation-studio-card[data-studio="image"]', '.app-workspace-nav-link[data-nav-id="skills"]', ".vp-shortcut-pill"]) {
            const entry = host.querySelector<HTMLAnchorElement>(selector)!;
            await act(async () => entry.click());
            expect(useAuthDialogStore.getState()).toMatchObject({ open: true, next: entry.getAttribute("href") });
            expect(host.querySelector(".creation-studio-card")).toBe(home);
            await act(async () => useAuthDialogStore.getState().closeDialog());
        }
        const settings = useAuthSettingsStore.getState().settings!;
        await act(async () => useAuthSettingsStore.setState({ settings: { ...settings, registrationEnabled: false } }));
        expect(host.querySelector(".app-workspace-topbar a[href='/login']")?.textContent).toBe("登录");
        flags.imageWorkbenchEnabled = false;
        flags.shortDramaEnabled = true;
        await act(async () => {
            dom.document.dispatchEvent(new dom.Event("visibilitychange"));
        });
        expect(links(".creation-studio-card")).toEqual(["/canvas", "/toolbox/video"]);
        expect(links(".app-workspace-nav-link")).toContain("/projects");
        expect(links(".app-workspace-nav-link")).not.toContain("/toolbox/image");
        expect(host.textContent).not.toContain("受保护页面");
        await act(async () => useAuthSettingsStore.setState({ settings: { ...settings, loginMode } }));
        await act(async () => host.querySelector<HTMLAnchorElement>('.creation-studio-card[data-studio="video"]')!.click());
        const login = host.querySelector<HTMLButtonElement>(loginMode === "page" ? '[data-login="page"]' : '[data-login="dialog"]')!;
        expect(login.textContent).toBe("/toolbox/video");
        await act(async () => login.click());
        expect(host.textContent).toContain("视频工作台已打开");
        await act(async () => {
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <VideoToolShortcuts />
                    </MemoryRouter>
                </QueryClientProvider>,
            );
        });
        await waitForShortcuts(2);
        expect(links(".vp-shortcut-pill")).toEqual(["/toolbox/media-parse", "/toolbox/video-watermark-remove"]);
        await act(async () => useUserStore.getState().clearSession());
        expect(links(".vp-shortcut-pill")).toEqual(["/toolbox/media-parse"]);
        expect(useUserStore.getState().features.shortDramaEnabled).toBe(false);
    } finally {
        await act(async () => root.unmount());
        apiClient.defaults.adapter = original;
        client.clear();
        host.remove();
    }
});
