import { ArrowUpRight, UserCheck, Users, Wallet } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslation } from "react-i18next";

import { WALLET_EASE } from "@/components/layout/workspace-wallet-motion";
import { formatReferralCredits, formatReferralYuan, type ReferralStats } from "@/services/api/referral";

import { computeConversionRate, formatConversionRate } from "./referral-poster";

type ReferralStatsRowProps = {
    stats: ReferralStats;
    locale: string;
    creditsEnabled: boolean;
    onOpenWallet: () => void;
};

export function ReferralStatsRow({ stats, locale, creditsEnabled, onOpenWallet }: ReferralStatsRowProps) {
    const { t } = useTranslation();
    const reduced = useReducedMotion();
    const conversionPct = computeConversionRate(stats.paidInviteeCount, stats.inviteeCount);
    const conversionLabel = formatConversionRate(stats.paidInviteeCount, stats.inviteeCount, locale);

    const cardMotion = (index: number) =>
        reduced
            ? {}
            : {
                  initial: { opacity: 0, y: 10 },
                  animate: { opacity: 1, y: 0 },
                  transition: { duration: 0.24, delay: index * 0.04, ease: WALLET_EASE },
              };

    const earnedText = formatReferralCredits(stats.commissionMicrocredits, locale);

    return (
        <section className="referral-stats-grid" aria-label={t("referral.stats.region")}>
            <motion.div className="referral-stat-card" {...cardMotion(0)}>
                <div className="referral-stat-head">
                    <span>{t("referral.stats.invitees")}</span>
                    <Users className="referral-stat-icon size-4" aria-hidden />
                </div>
                <div className="referral-stat-value">
                    {stats.inviteeCount.toLocaleString(locale)}
                    <span className="referral-stat-unit">{t("referral.stats.unitPeople")}</span>
                </div>
                <div className="referral-stat-sub">{t("referral.stats.inviteesHint")}</div>
            </motion.div>

            <motion.div className="referral-stat-card" {...cardMotion(1)}>
                <div className="referral-stat-head">
                    <span>{t("referral.stats.paidInvitees")}</span>
                    <UserCheck className="referral-stat-icon size-4" aria-hidden />
                </div>
                <div className="referral-stat-value">
                    {stats.paidInviteeCount.toLocaleString(locale)}
                    <span className="referral-stat-unit">{t("referral.stats.unitPeople")}</span>
                </div>
                <div className="referral-progress-wrap">
                    <div className="referral-progress-meta">
                        <span>{t("referral.stats.conversionRate")}</span>
                        <strong>{conversionLabel}</strong>
                    </div>
                    <div className="referral-progress-track" aria-hidden>
                        <div className="referral-progress-fill" style={{ width: `${conversionPct}%` }} />
                    </div>
                </div>
            </motion.div>

            <motion.div className="referral-stat-card" {...cardMotion(2)}>
                <div className="referral-stat-head">
                    <span>{t("referral.stats.orderAmount")}</span>
                    <Wallet className="referral-stat-icon size-4" aria-hidden />
                </div>
                <div className="referral-stat-value" title={formatReferralYuan(stats.orderAmountFen, locale)}>
                    {formatReferralYuan(stats.orderAmountFen, locale)}
                </div>
                <div className="referral-stat-sub">{t("referral.stats.orderCount", { count: stats.commissionCount.toLocaleString(locale) })}</div>
            </motion.div>

            <motion.div className="referral-stat-card is-highlight" {...cardMotion(3)}>
                <div className="referral-stat-head">
                    <span>{t("referral.stats.commissionCredits")}</span>
                    {creditsEnabled ? (
                        <button type="button" className="referral-stat-link" onClick={onOpenWallet}>
                            <span>{t("referral.actions.viewLedger")}</span>
                            <ArrowUpRight className="size-3.5" aria-hidden />
                        </button>
                    ) : null}
                </div>
                <div className="referral-stat-value" title={`${stats.commissionMicrocredits > 0 ? "+" : ""}${earnedText}`}>
                    {stats.commissionMicrocredits > 0 ? "+" : ""}
                    {earnedText}
                    <span className="referral-stat-unit">{t("referral.stats.unitCredits")}</span>
                </div>
                <div className="referral-stat-sub">{t("referral.stats.commissionHint")}</div>
            </motion.div>
        </section>
    );
}
