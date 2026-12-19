import { Button } from "antd";
import { ChevronDown, Copy, Image as ImageIcon, Sparkles, Users } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { PaginationBar } from "@/components/layout/workspace-page";
import { WorkspaceErrorState } from "@/components/layout/workspace-state";
import { StatusBadge } from "@/components/ui/base/badges/status-badge";
import { SegmentedControl } from "@/components/ui/base/segmented-control";
import { EmptyState } from "@/components/ui/product/empty-state/empty-state";
import { formatAbsoluteDateTime, formatRelativeTime } from "@/lib/relative-time";
import { formatReferralCredits, formatReferralRate, formatReferralYuan, type ReferralCommission, type ReferralInvitee } from "@/services/api/referral";

export type ReferralRecordTab = "invitees" | "commissions";

type ReferralRecordsProps = {
    tab: ReferralRecordTab;
    onTabChange: (tab: ReferralRecordTab) => void;
    inviteeTotalBadge?: number;
    commissionTotalBadge?: number;
    loading: boolean;
    fetchingPlaceholder: boolean;
    errorMessage: string | null;
    onRetry: () => void;
    invitees: ReferralInvitee[];
    commissions: ReferralCommission[];
    page: number;
    pageSize: number;
    total: number;
    onPageChange: (page: number) => void;
    locale: string;
    hasLink: boolean;
    onCopyLink: () => void;
    onOpenPoster: () => void;
};

function firstGlyph(name: string) {
    return Array.from(name.trim())[0] || "?";
}

export function ReferralRecords({
    tab,
    onTabChange,
    inviteeTotalBadge,
    commissionTotalBadge,
    loading,
    fetchingPlaceholder,
    errorMessage,
    onRetry,
    invitees,
    commissions,
    page,
    pageSize,
    total,
    onPageChange,
    locale,
    hasLink,
    onCopyLink,
    onOpenPoster,
}: ReferralRecordsProps) {
    const { t } = useTranslation();

    const formatCount = (count: number | undefined) => (typeof count === "number" ? <span className="referral-tab-count">{count.toLocaleString(locale)}</span> : null);

    return (
        <section className="referral-records-card" aria-label={t("referral.records.region")}>
            <div className="referral-records-toolbar">
                <SegmentedControl<ReferralRecordTab>
                    ariaLabel={t("referral.records.tabAria")}
                    size="sm"
                    value={tab}
                    options={[
                        {
                            value: "invitees",
                            label: (
                                <span className="referral-tab-label">
                                    <span>{t("referral.records.tabInvitees")}</span>
                                    {formatCount(inviteeTotalBadge)}
                                </span>
                            ),
                        },
                        {
                            value: "commissions",
                            label: (
                                <span className="referral-tab-label">
                                    <span>{t("referral.records.tabCommissions")}</span>
                                    {formatCount(commissionTotalBadge)}
                                </span>
                            ),
                        },
                    ]}
                    onChange={onTabChange}
                />
                <span className="referral-records-hint">{t("referral.records.scopeHint")}</span>
            </div>

            <div className="referral-records-body" data-fetching={fetchingPlaceholder ? "true" : undefined}>
                {loading ? (
                    <div className="referral-skel-rows" aria-busy="true">
                        {Array.from({ length: 4 }, (_, index) => (
                            <div key={index} className="referral-skel h-12 w-full" />
                        ))}
                    </div>
                ) : errorMessage ? (
                    <WorkspaceErrorState compact title={t("referral.records.loadErrorTitle")} description={errorMessage} actionLabel={t("referral.actions.retry")} onRetry={onRetry} />
                ) : tab === "invitees" ? (
                    invitees.length > 0 ? (
                        <div>
                            {invitees.map((item, index) => {
                                const absolute = formatAbsoluteDateTime(item.createdAt);
                                const relative = formatRelativeTime(item.createdAt);
                                return (
                                    <div key={`${item.createdAt}-${item.name}-${index}`} className="referral-row referral-invitee-row">
                                        <div className="referral-person">
                                            <span className="referral-avatar" aria-hidden>
                                                {firstGlyph(item.name)}
                                            </span>
                                            <div className="referral-person-copy">
                                                <div className="referral-person-name">{item.name}</div>
                                                <div className="referral-person-sub" title={absolute}>
                                                    {t("referral.records.registeredAt", { relative, absolute })}
                                                </div>
                                            </div>
                                        </div>
                                        <StatusBadge
                                            tone={item.paid ? "success" : "neutral"}
                                            variant={item.paid ? "filled" : "outline"}
                                            label={item.paid ? t("referral.records.statusPaid", { count: item.commissionCount.toLocaleString(locale) }) : t("referral.records.statusUnpaid")}
                                        />
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <EmptyState
                            icon={Users}
                            title={t("referral.records.emptyInviteesTitle")}
                            description={t("referral.records.emptyInviteesDesc")}
                            action={
                                hasLink ? (
                                    <div className="referral-empty-actions">
                                        <Button type="primary" icon={<Copy className="size-3.5" aria-hidden />} onClick={onCopyLink}>
                                            {t("referral.actions.copyLinkLong")}
                                        </Button>
                                        <Button icon={<ImageIcon className="size-3.5" aria-hidden />} onClick={onOpenPoster}>
                                            {t("referral.actions.createPoster")}
                                        </Button>
                                    </div>
                                ) : undefined
                            }
                        />
                    )
                ) : commissions.length > 0 ? (
                    <div>
                        <div className="referral-comm-head" aria-hidden>
                            <div>{t("referral.records.columns.invitee")}</div>
                            <div className="text-right">{t("referral.records.columns.orderAmount")}</div>
                            <div className="text-right">{t("referral.records.columns.orderCredits")}</div>
                            <div className="text-center">{t("referral.records.columns.rate")}</div>
                            <div>{t("referral.records.columns.createdAt")}</div>
                            <div className="text-right">{t("referral.records.columns.commission")}</div>
                        </div>
                        {commissions.map((item) => {
                            const amount = formatReferralYuan(item.orderAmountFen, locale);
                            const orderCredits = formatReferralCredits(item.orderCreditsMicrocredits, locale);
                            const rate = formatReferralRate(item.rateBasisPoints, locale);
                            const earned = formatReferralCredits(item.commissionMicrocredits, locale);
                            const absolute = formatAbsoluteDateTime(item.createdAt);
                            return (
                                <div key={item.id} className="referral-row referral-comm-row">
                                    <div className="referral-person">
                                        <span className="referral-avatar is-sm" aria-hidden>
                                            {firstGlyph(item.inviteeName)}
                                        </span>
                                        <div className="referral-person-copy">
                                            <div className="referral-person-name">{item.inviteeName}</div>
                                            <div className="referral-person-sub referral-comm-mobile" title={absolute}>
                                                {t("referral.records.mobileOrderSummary", { amount, rate, time: absolute })}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="referral-comm-desktop referral-comm-num">{amount}</div>
                                    <div className="referral-comm-desktop referral-comm-num">{orderCredits}</div>
                                    <div className="referral-comm-desktop text-center">
                                        <span className="referral-comm-rate">{rate}</span>
                                    </div>
                                    <div className="referral-comm-desktop referral-comm-time" title={absolute}>
                                        {absolute}
                                    </div>
                                    <div className="referral-comm-earned">
                                        +{earned}
                                        <span>{t("referral.stats.unitCredits")}</span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <EmptyState
                        icon={Sparkles}
                        title={t("referral.records.emptyCommissionsTitle")}
                        description={t("referral.records.emptyCommissionsDesc")}
                        action={
                            hasLink ? (
                                <Button icon={<ImageIcon className="size-3.5" aria-hidden />} onClick={onOpenPoster}>
                                    {t("referral.actions.sharePoster")}
                                </Button>
                            ) : undefined
                        }
                    />
                )}
            </div>

            {total > pageSize ? <PaginationBar className="referral-pagination" current={page} pageSize={pageSize} total={total} pageSizeOptions={[pageSize]} itemLabel={t("referral.records.itemLabel")} onChange={onPageChange} /> : null}
        </section>
    );
}

export function ReferralRules() {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);

    return (
        <section className="referral-rules-card">
            <button type="button" className="referral-rules-trigger" aria-expanded={open} aria-controls="referral-rules-panel" onClick={() => setOpen((prev) => !prev)}>
                <span>{t("referral.rules.title")}</span>
                <ChevronDown className={`referral-rules-chevron size-4 ${open ? "is-open" : ""}`} aria-hidden />
            </button>
            {open ? (
                <div id="referral-rules-panel" className="referral-rules-body">
                    <p>
                        <strong>{t("referral.rules.bindingLabel")}</strong>
                        {t("referral.rules.bindingBody")}
                    </p>
                    <p>
                        <strong>{t("referral.rules.scopeLabel")}</strong>
                        {t("referral.rules.scopeBody")}
                    </p>
                    <p>
                        <strong>{t("referral.rules.settlementLabel")}</strong>
                        {t("referral.rules.settlementBody")}
                    </p>
                    <p>
                        <strong>{t("referral.rules.privacyLabel")}</strong>
                        {t("referral.rules.privacyBody")}
                    </p>
                </div>
            ) : null}
        </section>
    );
}
