import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { formatCredits } from "@/constant/credits";
import { beijingTime, creditMonth, exampleDeadline } from "@/lib/credit-expiry";
import { refreshSystemChannels } from "@/lib/user-session";
import { getAuthSession, invalidateAuthSessionCache } from "@/services/api/auth";
import type { MembershipPeriod } from "@/services/api/membership";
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

export function remainingMembershipDays(periods: MembershipPeriod[] | undefined, now = Date.now()) {
    const until = (periods || []).reduce((last, period) => {
        const end = Date.parse(period.endsAt);
        return Date.parse(period.startsAt) <= now && end > last ? end : last;
    }, now);
    return Math.ceil((until - now) / 86_400_000);
}

export function MembershipPurchasePreview({ selected }: { selected?: TopupProduct }) {
    const { t } = useTranslation();
    const [start, setStart] = useState(Date.now);
    useEffect(() => {
        const timer = window.setInterval(() => setStart(Date.now()), 30000);
        return () => window.clearInterval(timer);
    }, []);
    if (selected?.kind !== "membership" || !selected.membershipMonths || !selected.canPurchase) return null;
    const deadline = exampleDeadline(start, selected.effectiveExpiry || "period");
    const date = (ms: number) => beijingTime(new Date(ms).toISOString()).slice(0, 16);
    return (
        <div className="wc-purchase-preview">
            <div className="wc-preview-head">
                <CalendarDays aria-hidden="true" />
                <strong>
                    {t("membership.preview")} · {selected.name}
                </strong>
                <span className="wc-pill is-accent">{t("membership.instant", { credits: formatCredits(selected.creditsMicrocredits, 6) })}</span>
            </div>
            <div className="wc-preview-dates">
                {Number.isFinite(deadline) && <span>{t("membership.firstExpiry", { date: date(deadline) })}</span>}
                {selected.membershipMonths > 1 && (
                    <span>
                        {t("membership.next")} · {date(creditMonth(start, 1))}
                    </span>
                )}
                <span>{t("membership.planEnd", { date: date(creditMonth(start, selected.membershipMonths)) })}</span>
            </div>
            <p>{t("membership.overlap")}</p>
        </div>
    );
}
