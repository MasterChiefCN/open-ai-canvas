import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

import { WalletTopupPanel } from "@/components/layout/workspace-wallet-topup";
import { MembershipPurchasePreview, remainingMembershipDays } from "@/components/payment/membership";
import type { TopupProduct } from "@/services/api/payments";

const now = Date.now();
const day = 86_400_000;

function makeProduct(overrides: Partial<TopupProduct>): TopupProduct {
    return {
        id: "p-1",
        name: "进阶版",
        kind: "membership",
        description: "解锁 VIP 模型渠道",
        membershipDays: 30,
        membershipMonths: 1,
        membershipGroup: "vip",
        membershipGroupName: "VIP",
        effectiveExpiry: "period",
        termsVersion: "v1",
        amountFen: 5000,
        currency: "CNY",
        creditsMicrocredits: 1_650_000_000,
        enabled: true,
        canPurchase: true,
        storageBytes: 0,
        storageDurationDays: 0,
        saleStrategy: "unlimited",
        sortOrder: 1,
        createdBy: "admin",
        updatedBy: "admin",
        createdAt: new Date(now - day).toISOString(),
        updatedAt: new Date(now - day).toISOString(),
        ...overrides,
    };
}

describe("wallet center redesign", () => {
    test("overlapping memberships count only through the latest expiry and show the first grant", () => {
        const periods = [31, 21].map((days) => ({
            id: String(days),
            source: "payment" as const,
            productId: "p-1",
            productName: "进阶版",
            membershipGroup: "vip",
            startsAt: new Date(now - day).toISOString(),
            endsAt: new Date(now + days * day).toISOString(),
        }));
        expect(remainingMembershipDays(periods, now)).toBe(31);
        expect(remainingMembershipDays(periods, now + 21 * day)).toBe(10);
        expect(remainingMembershipDays(periods, now + 31 * day)).toBe(0);
        const html = renderToStaticMarkup(<MembershipPurchasePreview selected={makeProduct({ membershipMonths: 3, effectiveExpiry: "days:7" })} />);
        expect(html).toContain("本次购买预览");
        expect(html).toContain("立即到账 1,650 积分");
        expect(html).toContain("下次发放");
        expect(html).not.toContain("wc-tl-bar");
        expect(html).toContain("原有积分有效期不变");
    });

    test("renders single-item hero cards, omits per-credit unit price, and offers redeem CTA without providers", () => {
        const membership = makeProduct({ id: "m-pro" });
        const credits = makeProduct({ id: "c-3000", kind: "credits", name: "积分加油包", amountFen: 10000, creditsMicrocredits: 3_000_000_000, membershipMonths: 0, effectiveExpiry: "days:30" });
        const html = renderToStaticMarkup(
            <WalletTopupPanel
                loading={false}
                products={[membership, credits]}
                paymentOptions={[]}
                selectedProduct={membership}
                onSelectProduct={() => {}}
                selectedOptionKey=""
                onSelectOption={() => {}}
                creating={false}
                onPay={() => {}}
                onGoRedeem={() => {}}
                creditsEnabled
                storageGrants={[]}
                onCleanAssets={() => {}}
            />,
        );
        expect(html).toContain("wc-pack-hero");
        expect(html).toContain("使用兑换码激活");
        expect(html).toContain("暂未开通在线支付");
        expect(html).not.toContain("/分");
        expect(html).not.toContain("立即支付");
    });

    test("scopes independent aurora light and obsidian dark tokens away from skin packs", () => {
        const css = readFileSync(resolve(import.meta.dir, "../src/components/layout/workspace-wallet-topup.css"), "utf8");
        const modal = readFileSync(resolve(import.meta.dir, "../src/components/layout/workspace-wallet-modal.tsx"), "utf8");
        expect(modal).toContain('rootClassName="wallet-center-modal"');
        expect(modal).not.toContain('rootClassName="workspace-wallet-modal"');
        expect(css).toContain(".wallet-center-modal {");
        expect(css).toContain(":root.dark .wallet-center-modal");
        expect(css).toContain(".assets-storage-usage-action");
    });

    test("opens all categories from top bar, resets focus scroll, keeps orders refresh in top bar, and preserves active pill", () => {
        const topBar = readFileSync(resolve(import.meta.dir, "../src/components/layout/workspace-top-bar.tsx"), "utf8");
        const modal = readFileSync(resolve(import.meta.dir, "../src/components/layout/workspace-wallet-modal.tsx"), "utf8");
        const css = readFileSync(resolve(import.meta.dir, "../src/components/layout/workspace-wallet-topup.css"), "utf8");
        expect(topBar).toContain('openWorkspaceWallet({ tab: "topup" })');
        expect(topBar).not.toContain('category: "credits"');
        expect(modal).not.toContain('activeBillingSub !== "orders" ? (');
        expect(modal).toContain("queryClient.refetchQueries({ queryKey: paymentOrdersQueryKey })");
        expect(css).toContain(".wc-seg-btn > span:not(.wc-seg-pill)");
    });
});
