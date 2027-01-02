import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";

const dom = new Window({ url: "https://canvas.example/" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    HTMLElement: dom.HTMLElement,
    SVGElement: dom.SVGElement,
    Element: dom.Element,
    ShadowRoot: dom.ShadowRoot,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { App } = await import("antd");
const { MemoryRouter } = await import("react-router");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { WorkspaceWalletModal } = await import("../../src/components/layout/workspace-wallet-modal");
const { apiClient } = await import("../../src/services/api/request");
const { MembershipCardsPanel } = await import("../../src/pages/admin/payments/membership-cards-panel");

afterAll(() => dom.happyDOM.abort());

const createdAt = "2026-11-17T10:47:32+08:00";
const product = {
    id: "membership-month",
    name: "月卡",
    kind: "membership",
    membershipDays: 30,
    membershipMonths: 1,
    membershipGroup: "vip",
    membershipGroupName: "VIP",
    effectiveExpiry: "period",
    termsVersion: "terms-month-v1",
    amountFen: 1990,
    currency: "CNY",
    creditsMicrocredits: 500_000_000,
    enabled: true,
    canPurchase: true,
    storageBytes: 0,
    storageDurationDays: 0,
    saleStrategy: "unlimited",
    sortOrder: 30,
    createdBy: "admin",
    updatedBy: "admin",
    createdAt,
    updatedAt: createdAt,
} as const;

test("membership admin can switch off sales independently", async () => {
    let sales = true;
    const writes: { url: string | undefined; body: unknown }[] = [];
    apiClient.defaults.adapter = async (request) => {
        let payload: unknown;
        if (request.method === "put") {
            const body = JSON.parse(request.data);
            writes.push({ url: request.url, body });
            if (request.url?.endsWith("/sales")) sales = body.enabled;
            payload = { ok: true };
        } else if (request.url === "/payments/membership") payload = { salesEnabled: sales, baseGroup: "default", periods: [] };
        else throw new Error("unexpected admin request " + request.url);
        return { status: 200, statusText: "OK", config: request, headers: {}, data: { code: 0, data: payload } };
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={queryClient}>
                    <App>
                        <MembershipCardsPanel />
                    </App>
                </QueryClientProvider>,
            ),
        );
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        const toggle = host.querySelector<HTMLButtonElement>('button[role="switch"]')!;
        expect(toggle).toBeDefined();
        expect(toggle.getAttribute("aria-checked")).toBe("true");
        await act(async () => toggle.click());
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(writes.at(-1)).toMatchObject({ url: "/admin/payments/membership/sales", body: { enabled: false } });
        expect(toggle.getAttribute("aria-checked")).toBe("false");
    } finally {
        await act(async () => root.unmount());
        queryClient.clear();
        host.remove();
    }
});

async function renderWallet() {
    const orders: Record<string, unknown>[] = [];
    apiClient.defaults.adapter = async (request) => {
        const response = (data: unknown) => ({ status: 200, statusText: "OK", headers: {}, config: request, data: { code: 0, data } });
        switch (request.url) {
            case "/payments/products":
                return response({
                    products: [
                        product,
                        { ...product, id: "credits", kind: "credits", name: "积分补充", membershipMonths: 0, effectiveExpiry: "days:30", termsVersion: "terms-credits-v1" },
                        { ...product, id: "membership-quarter", name: "季卡", membershipMonths: 3, amountFen: 4990, creditsMicrocredits: 600_000_000, effectiveExpiry: "days:15", termsVersion: "terms-quarter-v1" },
                    ],
                });
            case "/payments/membership": {
                const effectiveEndsAt = new Date(Date.now() + 86_400_000).toISOString();
                return response({
                    salesEnabled: true,
                    baseGroup: "partner",
                    baseGroupName: "合作伙伴",
                    effectiveGroup: "basic",
                    effectiveEndsAt,
                    periods: [
                        { id: "pass1", source: "payment", productId: "membership-month", productName: "月卡", membershipGroup: "basic", membershipGroupName: "基础会员", startsAt: new Date(Date.now() - 86_400_000).toISOString(), endsAt: effectiveEndsAt },
                    ],
                });
            }
            case "/payments/orders":
                orders.push(JSON.parse(request.data));
                return response({
                    order: {
                        id: "order-month",
                        productName: "月卡",
                        productKind: "membership",
                        membershipGroup: "vip",
                        membershipGroupName: "VIP",
                        membershipDays: 30,
                        membershipMonths: 1,
                        creditExpiry: "period",
                        creditsMicrocredits: 500_000_000,
                        status: "pending",
                        checkout: { mode: "" },
                        amountFen: product.amountFen,
                        currency: "CNY",
                        expiresAt: new Date(Date.now() + 60_000).toISOString(),
                    },
                });
            case "/wallet":
                return response({ account: { availableMicrocredits: 0, reservedMicrocredits: 0 }, items: [], total: 0, policy: {} });
            case "/payments/providers":
                return response({ providers: [{ id: "provider", name: "测试渠道", enabled: true, pluginEnabled: true, configured: true, settlementCurrency: "CNY" }] });
            case "/payments/settings":
                return response({ settings: { defaultCurrency: "CNY", usdCnyRate: "" } });
            case "/resources/storage-grants":
                return response({ grants: [] });
            case "/resources/storage-usage":
                return response({ usage: { usedBytes: 0, totalBytes: 1024 ** 3, baseBytes: 1024 ** 3, purchasedBytes: 0, overLimit: false, readOnly: false } });
            default:
                throw new Error(`Unexpected request ${request.url}`);
        }
    };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
        root.render(
            <MemoryRouter>
                <QueryClientProvider client={queryClient}>
                    <App>
                        <WorkspaceWalletModal open initialTab="topup" onClose={() => {}} />
                    </App>
                </QueryClientProvider>
            </MemoryRouter>,
        );
    });
    return {
        orders,
        close: async () => {
            await act(async () => root.unmount());
            queryClient.clear();
            host.remove();
        },
    };
}

async function clickButton(label: string) {
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.replace(/\s/g, "") === label || item.getAttribute("aria-label") === label);
    expect(button).toBeDefined();
    expect(button!.disabled).toBe(false);
    await act(async () => button!.click());
}

test("wallet shows the immediate grant and sends the displayed membership offer to checkout", async () => {
    const modal = await renderWallet();
    try {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect([...document.querySelectorAll("[data-topup-kind] h3")].map((heading) => heading.textContent)).toEqual(["会员卡", "加油包套餐", "存储空间套餐"]);
        const month = document.querySelector<HTMLButtonElement>('[data-plan="1"]')!;
        const quarter = document.querySelector<HTMLButtonElement>('[data-plan="3"]')!;
        expect(document.querySelector(".wallet-membership-card")).toBe(month);
        expect(month.textContent).toContain("VIP 权益");
        expect(month.textContent).not.toContain("vip");
        expect(month.textContent).not.toContain("组权益");
        expect(month.textContent).toContain("每月 500 积分");
        expect(month.textContent).toContain("¥19.90");
        expect(month.textContent).toContain("本期结束清零");
        expect(quarter.textContent).toContain("3 个月");
        expect(quarter.textContent).toContain("每月 600 积分");
        expect(quarter.textContent).toContain("有效期 15 天");
        await act(async () => quarter.click());
        expect(quarter.getAttribute("aria-pressed")).toBe("true");
        await act(async () => month.click());
        expect(month.getAttribute("aria-pressed")).toBe("true");
        expect(document.body.textContent).toContain("基础会员");
        expect(document.body.textContent).toContain("已持有 1 份");
        expect(document.body.textContent).toContain("1 个月 · VIP 权益 · 每月 500 积分 · 本期结束清零");
        expect(document.body.textContent).toContain("立即到账 500 积分");
        expect(document.body.textContent).not.toContain("时段衔接");
        await clickButton("立即支付");
        expect(modal.orders).toHaveLength(1);
        expect(modal.orders[0]).toMatchObject({ productId: "membership-month", providerId: "provider", membershipVersion: "terms-month-v1" });
    } finally {
        await modal.close();
    }
});
