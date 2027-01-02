import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Input, Pagination, Skeleton, Spin } from "antd";
import { CalendarClock, Clock } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { remainingMembershipDays } from "@/components/payment/membership";
import { formatCredits } from "@/constant/credits";
import { beijingTime } from "@/lib/credit-expiry";
import { cn } from "@/lib/utils";
import type { MembershipPeriod } from "@/services/api/membership";
import { redeemCapabilityLabel } from "@/services/api/admin-finance";
import { changeCreditExpiry, listCreditGrants, type CreditGrant, type MembershipInstallment } from "@/services/api/wallet";

export function CreditGrantsPanel({ adminUserId, ownerId, expiring72Microcredits = 0, membershipPeriods }: { adminUserId?: string; ownerId?: string; expiring72Microcredits?: number; membershipPeriods?: MembershipPeriod[] }) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const client = useQueryClient();
    const [page, setPage] = useState(1);
    const [edit, setEdit] = useState<CreditGrant>();
    const [end, setEnd] = useState("");
    const [reason, setReason] = useState("");
    const [saving, setSaving] = useState(false);
    const { data, error, isLoading } = useQuery({
        queryKey: ["credit-grants", adminUserId ? "admin" : "self", adminUserId || ownerId, page],
        queryFn: () => listCreditGrants(page, adminUserId),
        refetchOnMount: "always",
        refetchInterval: 30000,
    });

    const installmentLabel = (p: MembershipInstallment) => {
        const source = p.redeemCodeId ? t("membership.redeemed") : t("membership.paid");
        const id = p.redeemCodeId || p.paymentOrderId;
        return `${source} · ${id.slice(-6)} · ${t("membership.installment", { n: p.sequence })}`;
    };
    const save = async () => {
        if (!edit || !adminUserId) return;
        const date = new Date(end + "+08:00");
        if (!(date.getTime() > Date.now()) || !reason.trim()) {
            message.warning("请选择未来的到期时间并填写原因");
            return;
        }
        setSaving(true);
        try {
            await changeCreditExpiry(adminUserId, edit, date.toISOString(), reason.trim());
            setEdit(undefined);
            message.success("已更新该批积分的到期时间");
            window.dispatchEvent(new CustomEvent("wallet:updated"));
        } catch (e) {
            message.error(e instanceof Error ? e.message : "保存失败，请刷新重试");
        } finally {
            setSaving(false);
            void client.invalidateQueries({ queryKey: ["credit-grants"] });
        }
    };

    const upcoming = data?.upcoming ?? [];
    if (isLoading) return adminUserId ? <Spin /> : <Skeleton active paragraph={{ rows: 6 }} />;
    if (error || !data) return <span role="alert">{error?.message}</span>;

    if (adminUserId) {
        return (
            <section className="grid gap-3 py-2 text-sm">
                <div>
                    <h3 className="font-semibold">{t("membership.grants")}</h3>
                    <p className="text-foreground/65">{t("membership.guide")}</p>
                </div>
                {upcoming.map((p) => (
                    <div key={p.id} className="rounded-lg border p-3">
                        <strong>
                            {t("membership.next")} · {beijingTime(p.startsAt)}
                        </strong>
                        <div>
                            {p.productName} · +{formatCredits(p.amountMicrocredits, 6)} · {installmentLabel(p)}
                        </div>
                    </div>
                ))}
                {data.grants.length === 0 ? <p>{t("membership.emptyGrants")}</p> : null}
                {data.grants.map((g) => {
                    const left = Date.parse(g.expiresAt) - Date.now();
                    return (
                        <div key={g.id} className="grid gap-2 border-b pb-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <strong>
                                        {g.label}
                                        {g.capability ? " · " + redeemCapabilityLabel(g.capability) : ""}
                                    </strong>
                                    <div className="text-xs text-foreground/65">
                                        {beijingTime(g.startsAt)} – {beijingTime(g.expiresAt)}
                                        <div>
                                            #{g.id.slice(-6)}
                                            {g.installment && " · " + installmentLabel(g.installment)}
                                        </div>
                                    </div>
                                    {left <= 3 * 86400000 ? <span className="text-xs text-amber-600">{t(left <= 0 ? "membership.expired" : "membership.soon")}</span> : null}
                                </div>
                                <div className="text-right tabular-nums">
                                    {t("membership.remaining", { n: formatCredits(g.availableMicrocredits, 6) })}
                                    {g.reservedMicrocredits > 0 ? <div>{t("membership.held", { n: formatCredits(g.reservedMicrocredits, 6) })}</div> : null}
                                </div>
                                {left > 0 ? (
                                    <Button
                                        size="small"
                                        disabled={saving}
                                        onClick={() => {
                                            setEdit(g);
                                            setEnd(beijingTime(g.expiresAt).replace(" ", "T"));
                                            setReason("");
                                        }}
                                    >
                                        调整到期时间
                                    </Button>
                                ) : null}
                            </div>
                            {edit?.id === g.id ? (
                                <>
                                    <p>原始期限至 {beijingTime(g.originalExpiresAt)}，本次只修改这一批积分。</p>
                                    <Input aria-label="新到期时间（北京时间）" type="datetime-local" step={1} value={end} onChange={(e) => setEnd(e.target.value)} />
                                    <Input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="必填，填写调整原因" />
                                    <div className="flex justify-end gap-2">
                                        <Button disabled={saving} onClick={() => setEdit(undefined)}>
                                            取消
                                        </Button>
                                        <Button type="primary" loading={saving} onClick={() => void save()}>
                                            确认改期
                                        </Button>
                                    </div>
                                </>
                            ) : null}
                        </div>
                    );
                })}
                {data.total > 6 || page > 1 ? (
                    <Pagination
                        size="small"
                        current={page}
                        total={data.total}
                        pageSize={6}
                        showSizeChanger={false}
                        onChange={(n) => {
                            setPage(n);
                            setEdit(undefined);
                        }}
                    />
                ) : null}
            </section>
        );
    }

    const now = Date.now();
    const activePeriods = (membershipPeriods || []).filter((p) => Date.parse(p.endsAt) > now);
    const totalMembershipDays = remainingMembershipDays(activePeriods, now);
    const showKpis = Boolean(upcoming.length || expiring72Microcredits > 0 || activePeriods.length > 0);

    return (
        <section className="wc-grants-wrap">
            {showKpis ? (
                <div className="wc-grants-kpis">
                    {upcoming.length > 0 ? (
                        <div className="wc-kpi-card">
                            <div className="wc-kpi-label">{t("membership.next")}</div>
                            {upcoming.map((p) => (
                                <div key={p.id}>
                                    <div className="wc-kpi-value is-accent">+{formatCredits(p.amountMicrocredits, 6)}</div>
                                    <div className="wc-kpi-sub">
                                        {p.productName} · {beijingTime(p.startsAt)}
                                    </div>
                                    <div className="wc-kpi-sub">{installmentLabel(p)}</div>
                                </div>
                            ))}
                        </div>
                    ) : null}
                    <div className="wc-kpi-card">
                        <div className="wc-kpi-label">{t("account.wallet.expiringSoonLabel")}</div>
                        <div className={cn("wc-kpi-value", expiring72Microcredits > 0 && "is-credits")}>{formatCredits(expiring72Microcredits, 6)}</div>
                        <div className="wc-kpi-sub">{t("membership.guide")}</div>
                    </div>
                    {activePeriods.length > 0 ? (
                        <div className="wc-kpi-card">
                            <div className="wc-kpi-label">{t("account.wallet.activePeriodsLabel")}</div>
                            <div className="wc-kpi-value">{t("account.wallet.activePeriodsValue", { count: activePeriods.length, days: totalMembershipDays })}</div>
                            {activePeriods.map((p) => (
                                <div key={p.source + p.id} className="wc-kpi-sub">
                                    {p.productName} · {p.membershipGroupName || p.membershipGroup} · {beijingTime(p.endsAt)}
                                </div>
                            ))}
                        </div>
                    ) : null}
                </div>
            ) : null}

            <div className="wc-grants-list">
                <div className="wc-group-head">
                    <div className="wc-group-head-left">
                        <span className="wc-kind-icon" aria-hidden="true">
                            <CalendarClock />
                        </span>
                        <h3>{t("account.wallet.grantsListTitle")}</h3>
                    </div>
                </div>

                {data.grants.length === 0 ? (
                    <div className="wc-empty">
                        <Clock aria-hidden="true" />
                        <strong>{t("membership.emptyGrants")}</strong>
                        <span>{t("membership.guide")}</span>
                    </div>
                ) : (
                    data.grants.map((g) => {
                        const left = Date.parse(g.expiresAt) - now;
                        const expired = left <= 0;
                        const soon = !expired && left <= 3 * 86_400_000;
                        const daysLeft = expired ? 0 : Math.max(1, Math.ceil(left / 86_400_000));
                        const ratio = g.amountMicrocredits > 0 ? (g.availableMicrocredits / g.amountMicrocredits) * 100 : 0;
                        const fillPercent = g.availableMicrocredits > 0 ? Math.max(3, Math.min(100, ratio)) : 0;

                        return (
                            <article key={g.id} className={cn("wc-grant-card", soon && "is-soon")}>
                                <div className="wc-grant-head">
                                    <div>
                                        <div className="wc-grant-title">
                                            <strong>{g.label}</strong>
                                            {expired ? (
                                                <span className="wc-pill is-danger">{t("membership.expired")}</span>
                                            ) : soon ? (
                                                <span className="wc-pill is-credits">
                                                    {t("membership.soon")} · {t("account.wallet.daysRemaining", { days: daysLeft })}
                                                </span>
                                            ) : (
                                                <span className="wc-pill">{t("account.wallet.daysRemaining", { days: daysLeft })}</span>
                                            )}
                                            {g.capability ? <span className="wc-pill is-accent">{redeemCapabilityLabel(g.capability)}</span> : null}
                                        </div>
                                        <div className="wc-grant-dates">
                                            {beijingTime(g.startsAt)} – {beijingTime(g.expiresAt)}
                                            <div>
                                                #{g.id.slice(-6)}
                                                {g.installment && " · " + installmentLabel(g.installment)}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="wc-grant-amount">
                                        <strong>{t("membership.remaining", { n: formatCredits(g.availableMicrocredits, 6) })}</strong>
                                        {g.amountMicrocredits > 0 ? <small>{t("account.wallet.totalOf", { amount: formatCredits(g.amountMicrocredits, 6) })}</small> : null}
                                        {g.reservedMicrocredits > 0 ? <small>{t("membership.held", { n: formatCredits(g.reservedMicrocredits, 6) })}</small> : null}
                                    </div>
                                </div>
                                <div className="wc-grant-track" aria-hidden="true">
                                    <div className="wc-grant-fill" style={{ width: `${fillPercent}%` }} />
                                </div>
                            </article>
                        );
                    })
                )}
            </div>

            {data.total > 6 || page > 1 ? (
                <div className="flex justify-end">
                    <Pagination
                        size="small"
                        current={page}
                        total={data.total}
                        pageSize={6}
                        showSizeChanger={false}
                        onChange={(n) => {
                            setPage(n);
                            setEdit(undefined);
                        }}
                    />
                </div>
            ) : null}
        </section>
    );
}
