import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { App, Button, QRCode } from "antd";
import { Coins, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";

import { PageHeader, WorkspacePage } from "@/components/layout/workspace-page";
import { WorkspaceErrorState } from "@/components/layout/workspace-state";
import { StatusBadge } from "@/components/ui/base/badges/status-badge";
import { currentLocale } from "@/i18n";
import { openWorkspaceWallet } from "@/lib/workspace-wallet";
import { localizedApiErrorMessage } from "@/services/api/error-codes";
import { getReferralOverview, listReferralCommissions, listReferralInvitees, referralLink } from "@/services/api/referral";
import { ApiError } from "@/services/api/request";
import { useAppearanceStore } from "@/stores/use-appearance-store";
import { useUserStore } from "@/stores/use-user-store";

import { ReferralHero, type ReferralCopiedKey } from "./referral-hero";
import { buildReferralExportFilename, copyTextWithFallback, downloadCanvasPng, drawReferralExportCanvas, type ReferralExportMode } from "./referral-poster";
import { ReferralQrModal } from "./referral-qr-modal";
import { ReferralRecords, ReferralRules, type ReferralRecordTab } from "./referral-records";
import { ReferralStatsRow } from "./referral-stats";
import "./referral-page.css";

const PAGE_SIZE = 20;
const EXPORT_QR_SOURCE_SIZE = 384;
const COPY_FEEDBACK_MS = 1800;

function formatError(error: unknown, fallback: string) {
    if (error instanceof ApiError) return localizedApiErrorMessage(error.reason, error.message);
    return error instanceof Error && error.message ? error.message : fallback;
}

export default function ReferralPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const locale = currentLocale();
    const brandName = useAppearanceStore((state) => state.appearance.brandName);
    const referralAvailable = useUserStore((state) => state.referralAvailable);
    const hydrated = useUserStore((state) => state.hydrated);
    const creditsEnabled = useUserStore((state) => state.features.creditsEnabled);

    const [tab, setTab] = useState<ReferralRecordTab>("invitees");
    const [inviteePage, setInviteePage] = useState(1);
    const [commissionPage, setCommissionPage] = useState(1);
    const [copiedKey, setCopiedKey] = useState<ReferralCopiedKey>(null);
    const [modalOpen, setModalOpen] = useState(false);
    const [modalMode, setModalMode] = useState<ReferralExportMode>("poster");
    const copiedTimerRef = useRef<number | null>(null);
    const qrSourceRef = useRef<HTMLDivElement | null>(null);

    const overview = useQuery({
        queryKey: ["referral", "overview"],
        queryFn: getReferralOverview,
        enabled: referralAvailable,
    });
    const invitees = useQuery({
        queryKey: ["referral", "invitees", inviteePage],
        queryFn: () => listReferralInvitees({ page: inviteePage, pageSize: PAGE_SIZE }),
        enabled: referralAvailable && tab === "invitees",
        placeholderData: keepPreviousData,
    });
    const commissions = useQuery({
        queryKey: ["referral", "commissions", commissionPage],
        queryFn: () => listReferralCommissions({ page: commissionPage, pageSize: PAGE_SIZE }),
        enabled: referralAvailable && tab === "commissions",
        placeholderData: keepPreviousData,
    });

    useEffect(() => {
        return () => {
            if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
        };
    }, []);

    const getQrCanvas = useCallback(() => qrSourceRef.current?.querySelector<HTMLCanvasElement>("canvas") ?? null, []);

    const notify = useCallback(
        (kind: "success" | "warning" | "error", text: string) => {
            if (kind === "success") message.success(text);
            else if (kind === "warning") message.warning(text);
            else message.error(text);
        },
        [message],
    );

    // 入口不可见时直接访问 URL 也不展示页面；后端同样会拒绝。
    if (hydrated && !referralAvailable) return <Navigate to="/" replace />;
    const forbidden = overview.error instanceof ApiError && overview.error.status === 403;
    if (forbidden) return <Navigate to="/" replace />;

    const data = overview.data;
    const link = data ? referralLink(data.code) : "";
    const shareText = data ? t("referral.share.template", { brand: brandName, code: data.code, link }) : "";

    const handleCopy = async (value: string, key: Exclude<ReferralCopiedKey, null>, successText: string) => {
        const ok = await copyTextWithFallback(value);
        if (!ok) {
            message.error(t("referral.feedback.copyFailed"));
            return;
        }
        setCopiedKey(key);
        if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = window.setTimeout(() => setCopiedKey(null), COPY_FEEDBACK_MS);
        message.success(successText);
    };

    const handleDownloadQr = async () => {
        if (!data) return;
        const source = getQrCanvas();
        if (!source) {
            message.error(t("referral.feedback.exportFailed"));
            return;
        }
        const target = document.createElement("canvas");
        const drawn = drawReferralExportCanvas(target, source, {
            mode: "qr",
            theme: "light",
            brandName,
            studioLabel: "",
            headline: "",
            subtitle: "",
            codeBadge: "",
            footerHint: "",
        });
        if (!drawn) {
            message.error(t("referral.feedback.exportFailed"));
            return;
        }
        const filename = buildReferralExportFilename(t("referral.poster.qrFilePrefix"), data.code);
        const ok = await downloadCanvasPng(target, filename);
        if (ok) message.success(t("referral.feedback.exportedFile", { filename }));
        else message.error(t("referral.feedback.exportFailed"));
    };

    const openModal = (mode: ReferralExportMode) => {
        if (!data) return;
        setModalMode(mode);
        setModalOpen(true);
    };

    const activeQuery = tab === "invitees" ? invitees : commissions;
    const currentPage = tab === "invitees" ? inviteePage : commissionPage;
    const total = activeQuery.data?.total ?? 0;
    const refreshing = overview.isFetching || (activeQuery.isFetching && !activeQuery.isPending);

    const handleRefresh = () => {
        void overview.refetch();
        void activeQuery.refetch();
    };

    const openWallet = () => openWorkspaceWallet({ tab: "income" });

    return (
        <WorkspacePage className="referral-page" fluid>
            <div className="referral-backdrop">
                <div className="referral-shell">
                    <PageHeader
                        title={t("referral.title")}
                        description={t("referral.description")}
                        meta={data ? <StatusBadge className="referral-mode-badge" tone="success" variant="outline" label={data.mode === "assigned" ? t("referral.mode.assigned") : t("referral.mode.all")} /> : undefined}
                        actions={
                            <>
                                {creditsEnabled ? (
                                    <Button icon={<Coins className="size-3.5" aria-hidden />} onClick={openWallet}>
                                        {t("referral.actions.wallet")}
                                    </Button>
                                ) : null}
                                <Button icon={<RefreshCw className="size-3.5" aria-hidden />} loading={refreshing} onClick={handleRefresh}>
                                    {t("referral.actions.refresh")}
                                </Button>
                            </>
                        }
                    />

                    <div className="referral-content">
                        {overview.isPending ? (
                            <ReferralOverviewSkeleton />
                        ) : overview.error ? (
                            <div className="referral-error-card">
                                <WorkspaceErrorState
                                    compact
                                    title={t("referral.error.overviewTitle")}
                                    description={formatError(overview.error, t("referral.error.overviewFallback"))}
                                    actionLabel={t("referral.actions.retry")}
                                    onRetry={() => void overview.refetch()}
                                />
                            </div>
                        ) : data ? (
                            <>
                                <div ref={qrSourceRef} className="referral-qr-source" aria-hidden="true">
                                    <QRCode type="canvas" value={link} size={EXPORT_QR_SOURCE_SIZE} errorLevel="M" bordered={false} color="#111111" bgColor="#ffffff" />
                                </div>
                                <ReferralHero
                                    code={data.code}
                                    link={link}
                                    commissionRateBasisPoints={data.commissionRateBasisPoints}
                                    locale={locale}
                                    copiedKey={copiedKey}
                                    onCopyLink={() => void handleCopy(link, "link", t("referral.feedback.copiedLink"))}
                                    onCopyCode={() => void handleCopy(data.code, "code", t("referral.feedback.copiedCode"))}
                                    onCopyShareText={() => void handleCopy(shareText, "share", t("referral.feedback.copiedShareText"))}
                                    onDownloadQr={() => void handleDownloadQr()}
                                    onOpenQrModal={() => openModal("qr")}
                                    onOpenPosterModal={() => openModal("poster")}
                                />
                                <ReferralStatsRow stats={data.stats} locale={locale} creditsEnabled={creditsEnabled} onOpenWallet={openWallet} />
                            </>
                        ) : null}

                        {!overview.error ? (
                            <>
                                <ReferralRecords
                                    tab={tab}
                                    onTabChange={setTab}
                                    inviteeTotalBadge={data?.stats.inviteeCount}
                                    commissionTotalBadge={data?.stats.commissionCount}
                                    loading={activeQuery.isPending}
                                    fetchingPlaceholder={activeQuery.isPlaceholderData && activeQuery.isFetching}
                                    errorMessage={activeQuery.error ? formatError(activeQuery.error, t("referral.records.loadErrorFallback")) : null}
                                    onRetry={() => void activeQuery.refetch()}
                                    invitees={invitees.data?.invitees ?? []}
                                    commissions={commissions.data?.commissions ?? []}
                                    page={currentPage}
                                    pageSize={PAGE_SIZE}
                                    total={total}
                                    onPageChange={(next) => (tab === "invitees" ? setInviteePage(next) : setCommissionPage(next))}
                                    locale={locale}
                                    hasLink={Boolean(link)}
                                    onCopyLink={() => void handleCopy(link, "link", t("referral.feedback.copiedLink"))}
                                    onOpenPoster={() => openModal("poster")}
                                />
                                <ReferralRules />
                            </>
                        ) : null}
                    </div>
                </div>
            </div>

            {data ? (
                <ReferralQrModal
                    open={modalOpen}
                    mode={modalMode}
                    code={data.code}
                    link={link}
                    getQrCanvas={getQrCanvas}
                    onModeChange={setModalMode}
                    onClose={() => setModalOpen(false)}
                    onCopyShareText={() => void handleCopy(shareText, "share", t("referral.feedback.copiedShareText"))}
                    onNotify={notify}
                />
            ) : null}
        </WorkspacePage>
    );
}

function ReferralOverviewSkeleton() {
    return (
        <>
            <div className="referral-hero-grid" aria-busy="true">
                <div className="referral-hero-console">
                    <div className="referral-hero-main">
                        <div className="grid gap-2">
                            <div className="referral-skel h-4 w-24" />
                            <div className="referral-skel h-9 w-44" />
                        </div>
                        <div className="referral-skel h-10 w-full" />
                        <div className="flex flex-wrap gap-2">
                            <div className="referral-skel h-8 w-40" />
                            <div className="referral-skel h-8 w-28" />
                        </div>
                    </div>
                    <div className="referral-steps">
                        <div className="referral-skel h-10 w-full" />
                        <div className="referral-skel h-10 w-full" />
                        <div className="referral-skel h-10 w-full" />
                    </div>
                </div>
                <div className="referral-skel-pass">
                    <div className="referral-skel size-40 rounded-xl" />
                    <div className="referral-skel h-4 w-32" />
                    <div className="grid w-full grid-cols-2 gap-2">
                        <div className="referral-skel h-8" />
                        <div className="referral-skel h-8" />
                    </div>
                </div>
            </div>
            <div className="referral-stats-grid" aria-busy="true">
                {Array.from({ length: 4 }, (_, index) => (
                    <div key={index} className="referral-stat-card">
                        <div className="referral-skel h-3.5 w-20" />
                        <div className="referral-skel h-7 w-24" />
                        <div className="referral-skel h-3 w-28" />
                    </div>
                ))}
            </div>
        </>
    );
}
