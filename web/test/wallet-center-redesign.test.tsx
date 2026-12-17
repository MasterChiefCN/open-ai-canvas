import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

import { WalletTopupPanel } from "@/components/layout/workspace-wallet-topup";
import { MembershipSchedule } from "@/components/payment/membership";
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
    test("collapses more than 4 stacked membership periods with a proportional bar", () => {
        const periods = Array.from({ length: 5 }, (_, index) => ({
            productName: "进阶版",
            membershipGroup: "vip",
            membershipGroupName: "VIP",
            startsAt: new Date(now + (index * 30 - 1) * day).toISOString(),
            endsAt: new Date(now + (index + 1) * 30 * day).toISOString(),
        }));
        const html = renderToStaticMarkup(<MembershipSchedule state={{ salesEnabled: true, baseGroup: "default", baseGroupName: "默认分组", periods }} selected={makeProduct({ membershipMonths: 3 })} />);
        expect(html).toContain("wc-tl-bar");
        expect(html).toContain("+ 展开中间 3 段");
        expect(html).toContain("共 5 段");
        expect(html).toContain("全部会员时段结束后恢复分组 默认分组。");
        expect(html).not.toContain("VIP202");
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
