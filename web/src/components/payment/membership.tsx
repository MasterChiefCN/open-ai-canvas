import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { currentLocale } from "@/i18n";
import { creditMonth } from "@/lib/credit-expiry";
import { refreshSystemChannels } from "@/lib/user-session";
import { getAuthSession, invalidateAuthSessionCache } from "@/services/api/auth";
import type { MembershipPeriod, MembershipStatus } from "@/services/api/membership";
import type { TopupProduct } from "@/services/api/payments";
import { useUserStore } from "@/stores/use-user-store";

export async function refreshMembershipAccess() {
    const userId = useUserStore.getState().user?.id;
    invalidateAuthSessionCache();
    const session = await getAuthSession();
    if (!userId || session.user?.id !== userId || useUserStore.getState().user?.id !== userId) return;
    useUserStore.getState().setUserGroup(session.userGroup);
    await refreshSystemChannels();
}

export const membershipQueryKey = ["wallet-membership"] as const;

export function useMembershipBoundary() {
    const end = useUserStore((state) => state.userGroup?.membershipEndsAt);
    const queryClient = useQueryClient();
    useEffect(() => {
        if (!end) return;
        let timer: number;
        let refreshing = false;
        const check = () => {
            window.clearTimeout(timer);
            const left = Date.parse(end) - Date.now();
            if (left > 0) {
                timer = window.setTimeout(check, Math.min(left + 50, 2_147_000_000));
                return;
            }
            if (refreshing) return;
            refreshing = true;
            void Promise.all([refreshMembershipAccess(), queryClient.invalidateQueries({ queryKey: membershipQueryKey }), queryClient.invalidateQueries({ queryKey: ["drama-models"] })])
                .catch((err) => console.warn("刷新到期会员权益失败", err))
                .finally(() => {
                    refreshing = false;
                });
        };
        check();
        window.addEventListener("focus", check);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("focus", check);
        };
    }, [end, queryClient]);
}

function periodDurationMs(startMs: number, endMs: number) {
    return Math.max(86_400_000, endMs - startMs);
}

function formatCompactDate(value: number | string, includeYear: boolean) {
    const d = new Date(value);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return includeYear ? `${d.getFullYear()}/${mm}/${dd}` : `${mm}/${dd}`;
}

export function remainingMembershipDays(periods: MembershipPeriod[] | undefined, now = Date.now()) {
    if (!periods?.length) return 0;
    const totalMs = periods.reduce((sum, period) => {
        const end = Date.parse(period.endsAt);
        if (!Number.isFinite(end) || end <= now) return sum;
        const start = Math.max(now, Date.parse(period.startsAt) || now);
        return sum + Math.max(0, end - start);
    }, 0);
    return totalMs > 0 ? Math.max(1, Math.ceil(totalMs / 86_400_000)) : 0;
}

export function MembershipSchedule({ state, selected }: { state: MembershipStatus; selected?: TopupProduct }) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const now = Date.now();
    const periods = state.periods.filter((p) => Date.parse(p.endsAt) > now);
    const previewMonths = selected?.kind === "membership" ? selected.membershipMonths || 0 : 0;
    const hasPreview = previewMonths > 0;
    if (!periods.length && !hasPreview) return null;

    const start = Math.max(now, Date.parse(periods.at(-1)?.endsAt ?? "") || now);
    const end = hasPreview ? creditMonth(start, previewMonths) : start;
    const endBoundary = hasPreview ? end : Date.parse(periods.at(-1)?.endsAt ?? "") || now;
    const includeYear = endBoundary - now > 360 * 86_400_000;
    const totalDays = remainingMembershipDays(periods, now);

    const fullFormatter = new Intl.DateTimeFormat(currentLocale(), { dateStyle: "medium", timeStyle: "short" });
    const fullDate = (value: number | string) => fullFormatter.format(new Date(value));

    const canCollapse = periods.length > 4 && !expanded;
    const middlePeriods = canCollapse ? periods.slice(1, -1) : [];
    const middleDays = canCollapse ? Math.max(1, Math.ceil(middlePeriods.reduce((sum, p) => sum + Math.max(0, Date.parse(p.endsAt) - Date.parse(p.startsAt)), 0) / 86_400_000)) : 0;
    const visibleCount = (canCollapse ? 3 : periods.length) + (hasPreview ? 1 : 0);

    const renderPeriodChip = (p: MembershipPeriod) => {
        const isActive = Date.parse(p.startsAt) <= now && Date.parse(p.endsAt) > now;
        const label = `${p.productName} · ${p.membershipGroupName || p.membershipGroup}`;
        const status = t(isActive ? "account.wallet.activeMembership" : "account.wallet.queuedMembership");
        return (
            <div key={`${p.startsAt}-${p.endsAt}`} className={`wc-tl-chip${isActive ? " is-active" : ""}`} title={`${status} · ${label}（${fullDate(p.startsAt)} – ${fullDate(p.endsAt)}）`}>
                <strong>
                    {status} · {label}
                </strong>
                <span>
                    {formatCompactDate(p.startsAt, includeYear)} – {formatCompactDate(p.endsAt, includeYear)}
                </span>
            </div>
        );
    };

    return (
        <div className="wallet-membership-schedule">
            <div className="wc-tl-head">
                <div className="wc-tl-head-left">
                    <CalendarDays aria-hidden="true" />
                    <span>{t("account.wallet.scheduleTitle")}</span>
                    {periods.length > 1 ? <span className="wc-pill is-accent">{t("account.wallet.scheduleSummary", { count: periods.length, days: totalDays })}</span> : null}
                    {periods.length > 4 && expanded ? (
                        <button type="button" className="wc-tl-toggle-link" onClick={() => setExpanded(false)}>
                            {t("account.wallet.scheduleCollapse")}
                        </button>
                    ) : null}
                </div>
                {periods.length > 0 ? <span className="wc-tl-restore">{t("membership.restore", { group: state.baseGroupName || state.baseGroup })}</span> : null}
            </div>

            <div className="wc-tl-bar" aria-hidden="true">
                {periods.map((p) => {
                    const startMs = Date.parse(p.startsAt) || now;
                    const endMs = Date.parse(p.endsAt) || now;
                    const isActive = startMs <= now && endMs > now;
                    const weight = periodDurationMs(isActive ? now : startMs, endMs);
                    return (
                        <div
                            key={`bar-${p.startsAt}-${p.endsAt}`}
                            className={`wc-tl-bar-seg${isActive ? " is-active" : ""}`}
                            style={{ flex: `${weight} 1 0` }}
                            title={`${p.productName} · ${p.membershipGroupName || p.membershipGroup}（${fullDate(p.startsAt)} – ${fullDate(p.endsAt)}）`}
                        />
                    );
                })}
                {hasPreview ? <div className="wc-tl-bar-seg is-preview" style={{ flex: `${periodDurationMs(start, end)} 1 0` }} title={t("membership.preview", { start: fullDate(start), end: fullDate(end) })} /> : null}
            </div>

            <div className={`wc-tl-grid${visibleCount <= 3 ? " is-few" : ""}`}>
                {canCollapse ? (
                    <>
                        {renderPeriodChip(periods[0]!)}
                        <button type="button" className="wc-tl-chip is-collapsed" onClick={() => setExpanded(true)}>
                            <strong>{t("account.wallet.scheduleExpand", { count: middlePeriods.length })}</strong>
                            <span>{t("account.wallet.scheduleExpandHint", { days: middleDays })}</span>
                        </button>
                        {renderPeriodChip(periods[periods.length - 1]!)}
                    </>
                ) : (
                    periods.map(renderPeriodChip)
                )}
                {hasPreview ? (
                    <div className="wc-tl-chip is-preview" title={t("membership.preview", { start: fullDate(start), end: fullDate(end) })}>
                        <strong>
                            {selected?.name} · {t("membership.months", { n: previewMonths })}
                        </strong>
                        <span>
                            {formatCompactDate(start, includeYear)} – {formatCompactDate(end, includeYear)}
                        </span>
                    </div>
                ) : null}
            </div>

            {hasPreview ? <p className="wc-tl-note">{t("membership.preview", { start: fullDate(start), end: fullDate(end) })}</p> : null}
        </div>
    );
}
