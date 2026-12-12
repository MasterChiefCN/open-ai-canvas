import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { publicPlatformSupportQueryKey } from "../src/services/api/platform-support";

test("工作区各页的客服入口只受平台开关控制", async () => {
    const version = Object.getOwnPropertyDescriptor(globalThis, "__APP_VERSION__");
    const client = new QueryClient();
    try {
        Object.defineProperty(globalThis, "__APP_VERSION__", { value: "test", configurable: true });
        const { WorkspaceTopBar } = await import("../src/components/layout/workspace-top-bar");
        for (const enabled of [true, false]) {
            client.setQueryData(publicPlatformSupportQueryKey, { enabled });
            for (const path of ["/", "/assets", "/toolbox/image", "/toolbox/video"]) {
                const html = renderToStaticMarkup(
                    <QueryClientProvider client={client}>
                        <MemoryRouter initialEntries={[path]}>
                            <WorkspaceTopBar sidebarOpen={false} onToggleSidebar={() => {}} />
                        </MemoryRouter>
                    </QueryClientProvider>,
                );
                expect(html.includes('aria-label="联系客服"'), path).toBe(enabled);
            }
        }
    } finally {
        client.clear();
        if (version) Object.defineProperty(globalThis, "__APP_VERSION__", version);
        else Reflect.deleteProperty(globalThis, "__APP_VERSION__");
    }
});
