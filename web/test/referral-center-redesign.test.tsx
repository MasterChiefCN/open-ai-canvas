import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

import "@/i18n";
import {
    buildReferralExportFilename,
    computeConversionRate,
    drawReferralExportCanvas,
    formatConversionRate,
    getReferralExportDimensions,
    REFERRAL_POSTER_HEIGHT,
    REFERRAL_POSTER_WIDTH,
    REFERRAL_QR_EXPORT_SIZE,
    type ReferralPosterTheme,
} from "@/pages/referral/referral-poster";
import { ReferralRecords } from "@/pages/referral/referral-records";
import { ReferralStatsRow } from "@/pages/referral/referral-stats";
import { useLocaleStore } from "@/stores/use-locale-store";

function createMockCanvas() {
    const drawnImages: unknown[] = [];
    const texts: string[] = [];
    const ctx = {
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 1,
        font: "",
        textAlign: "left",
        textBaseline: "top",
        imageSmoothingEnabled: true,
        fillRect: () => {},
        stroke: () => {},
        fill: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        arcTo: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} }),
        measureText: (value: string) => ({ width: value.length * 12 }),
        fillText: (value: string) => texts.push(value),
        drawImage: (source: unknown) => drawnImages.push(source),
    };
    const canvas = {
        width: 0,
        height: 0,
        getContext: () => ctx,
    } as unknown as HTMLCanvasElement;
    return { canvas, drawnImages, texts };
}

afterEach(() => {
    useLocaleStore.getState().setLocale("zh-CN");
});

describe("referral poster & helpers", () => {
    test("computes and formats conversion rate safely", () => {
        expect(computeConversionRate(0, 0)).toBe(0);
        expect(computeConversionRate(3, 0)).toBe(0);
        expect(computeConversionRate(18, 48)).toBe(37.5);
        expect(computeConversionRate(60, 48)).toBe(100);
        expect(formatConversionRate(18, 48, "zh-CN")).toBe("37.5%");
        expect(formatConversionRate(1, 2, "en-US")).toBe("50%");
    });

    test("sanitizes export filenames and resolves dimensions", () => {
        expect(buildReferralExportFilename("referral-qr", " yc8k-9m2p ")).toBe("referral-qr-YC8K-9M2P.png");
        expect(buildReferralExportFilename("poster / share", "abc!@#12")).toBe("poster-share-ABC12.png");
        expect(getReferralExportDimensions("qr")).toEqual({ width: REFERRAL_QR_EXPORT_SIZE, height: REFERRAL_QR_EXPORT_SIZE });
        expect(getReferralExportDimensions("poster")).toEqual({ width: REFERRAL_POSTER_WIDTH, height: REFERRAL_POSTER_HEIGHT });
    });

    test("renders pure QR and 3 poster themes using only the QR canvas (no embedded brand icon)", () => {
        const qrSource = { width: 384, height: 384 } as HTMLCanvasElement;
        const qrTarget = createMockCanvas();
        const qrDim = drawReferralExportCanvas(qrTarget.canvas, qrSource, {
            mode: "qr",
            theme: "light",
            brandName: "影策",
            studioLabel: "YINGCE STUDIO",
            headline: "让一个故事，\n从文字走向银幕。",
            subtitle: "AI 影视工作台",
            codeBadge: "邀请码 YC8K9M2P",
            footerHint: "扫码注册",
        });
        expect(qrDim).toEqual({ width: 640, height: 640 });
        expect(qrTarget.drawnImages).toEqual([qrSource]);

        const themes: ReferralPosterTheme[] = ["light", "dark", "aurora"];
        for (const theme of themes) {
            const target = createMockCanvas();
            const dim = drawReferralExportCanvas(target.canvas, qrSource, {
                mode: "poster",
                theme,
                brandName: "影策",
                studioLabel: "YINGCE STUDIO",
                headline: "让一个故事，\n从文字走向银幕。",
                subtitle: "AI 影视工作台",
                codeBadge: "邀请码 YC8K9M2P",
                footerHint: "扫码注册",
            });
            expect(dim).toEqual({ width: 750, height: 1040 });
            expect(target.drawnImages).toEqual([qrSource]);
            expect(target.texts).toContain("影策");
            expect(target.texts).toContain("邀请码 YC8K9M2P");
        }
    });
});

describe("referral center UI", () => {
    test("renders 4 KPI cards with conversion rate, commissionCount, and conditional wallet shortcut", () => {
        const stats = { inviteeCount: 48, paidInviteeCount: 18, commissionCount: 31, orderAmountFen: 326000, commissionMicrocredits: 3_260_000_000 };
        const htmlWithWallet = renderToStaticMarkup(<ReferralStatsRow stats={stats} locale="zh-CN" creditsEnabled onOpenWallet={() => {}} />);
        expect(htmlWithWallet).toContain("37.5%");
        expect(htmlWithWallet).toContain("共 31 笔返佣订单");
        expect(htmlWithWallet).toContain("+3,260");
        expect(htmlWithWallet).toContain("流水");

        const htmlWithoutWallet = renderToStaticMarkup(<ReferralStatsRow stats={stats} locale="zh-CN" creditsEnabled={false} onOpenWallet={() => {}} />);
        expect(htmlWithoutWallet).not.toContain("referral-stat-link");
    });

    test("renders distinct paid/unpaid badges for same-masked invitees and supports empty state & English locale", () => {
        const invitees = [
            { name: "张**", paid: true, commissionCount: 2, createdAt: "2026-12-19T00:00:00Z" },
            { name: "张**", paid: false, commissionCount: 0, createdAt: "2026-12-18T00:00:00Z" },
        ];
        const html = renderToStaticMarkup(
            <ReferralRecords
                tab="invitees"
                onTabChange={() => {}}
                inviteeTotalBadge={2}
                commissionTotalBadge={2}
                loading={false}
                fetchingPlaceholder={false}
                errorMessage={null}
                onRetry={() => {}}
                invitees={invitees}
                commissions={[]}
                page={1}
                pageSize={20}
                total={2}
                onPageChange={() => {}}
                locale="zh-CN"
                hasLink
                onCopyLink={() => {}}
                onOpenPoster={() => {}}
            />,
        );
        expect(html).toContain("已充值 · 2 笔");
        expect(html).toContain("待充值");

        useLocaleStore.getState().setLocale("en-US");
        const enHtml = renderToStaticMarkup(
            <ReferralRecords
                tab="invitees"
                onTabChange={() => {}}
                inviteeTotalBadge={2}
                commissionTotalBadge={2}
                loading={false}
                fetchingPlaceholder={false}
                errorMessage={null}
                onRetry={() => {}}
                invitees={invitees}
                commissions={[]}
                page={1}
                pageSize={20}
                total={2}
                onPageChange={() => {}}
                locale="en-US"
                hasLink
                onCopyLink={() => {}}
                onOpenPoster={() => {}}
            />,
        );
        expect(enHtml).toContain("Paid · 2 orders");
        expect(enHtml).toContain("Not yet paid");

        const emptyHtml = renderToStaticMarkup(
            <ReferralRecords
                tab="invitees"
                onTabChange={() => {}}
                loading={false}
                fetchingPlaceholder={false}
                errorMessage={null}
                onRetry={() => {}}
                invitees={[]}
                commissions={[]}
                page={1}
                pageSize={20}
                total={0}
                onPageChange={() => {}}
                locale="en-US"
                hasLink
                onCopyLink={() => {}}
                onOpenPoster={() => {}}
            />,
        );
        expect(emptyHtml).toContain('data-slot="empty-state"');
        expect(emptyHtml).toContain("Copy referral link");
        expect(emptyHtml).toContain("Create invite poster");
    });

    test("scopes luminous tokens away from skins and omits embedded brand icon & icon toggle", () => {
        const dir = resolve(import.meta.dir, "../src/pages/referral");
        const css = readFileSync(resolve(dir, "referral-page.css"), "utf8");
        const hero = readFileSync(resolve(dir, "referral-hero.tsx"), "utf8");
        const modal = readFileSync(resolve(dir, "referral-qr-modal.tsx"), "utf8");
        const page = readFileSync(resolve(dir, "index.tsx"), "utf8");
        const poster = readFileSync(resolve(dir, "referral-poster.ts"), "utf8");

        expect(css).toContain(":root.dark .referral-page");
        expect(css).toContain(":root[data-skin].dark .referral-page");
        expect(modal).toContain("<AppModal flush");
        expect(modal).toContain('rootClassName="referral-qr-modal"');

        // 明确不嵌入品牌图标，也不提供嵌入品牌图标选项。
        expect(hero).not.toMatch(/<QRCode[^>]*\bicon=/);
        expect(page).not.toMatch(/<QRCode[^>]*\bicon=/);
        expect(modal).not.toContain("logoUrl");
        expect(modal).not.toContain("darkLogoUrl");
        expect(poster).not.toContain("logoUrl");
        expect(poster).not.toContain("crossOrigin");
    });
});
