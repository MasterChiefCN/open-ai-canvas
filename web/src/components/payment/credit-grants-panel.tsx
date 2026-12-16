import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Input, Pagination, Spin } from "antd";
import { useTranslation } from "react-i18next";
import { formatCredits } from "@/constant/credits";
import { beijingTime } from "@/lib/credit-expiry";
import { listCreditGrants, changeCreditExpiry, redeemCapabilityLabel, type CreditGrant } from "@/services/api/wallet";

export function CreditGrantsPanel({ adminUserId, ownerId }: { adminUserId?: string; ownerId?: string }) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const client = useQueryClient();
    const [page, setPage] = useState(1);
    const [edit, setEdit] = useState<CreditGrant>();
    const [end, setEnd] = useState("");
    const [reason, setReason] = useState("");
    const [saving, setSaving] = useState(false);
    const { data, error, isLoading } = useQuery({ queryKey: ["credit-grants", adminUserId ? "admin" : "self", adminUserId || ownerId, page], queryFn: () => listCreditGrants(page, adminUserId), refetchOnMount: "always", refetchInterval: 30000 });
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
    if (isLoading) return <Spin />;
    if (error || !data) return <span role="alert">{error?.message}</span>;
    return (
        <section className="grid gap-3 py-2 text-sm">
            <div>
                <h3 className="font-semibold">{t("membership.grants")}</h3>
                <p className="text-foreground/65">{t("membership.guide")}</p>
            </div>
            {data.next && (
                <div className="rounded-lg border p-3">
                    <strong>
                        {t("membership.next")} · {beijingTime(data.next.startsAt)}
                    </strong>
                    <div>
                        {data.next.productName} · +{formatCredits(data.next.amountMicrocredits, 6)}
                    </div>
                </div>
            )}
            {data.grants.length === 0 && <p>{t("membership.emptyGrants")}</p>}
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
                                </div>
                                {left <= 3 * 86400000 && <span className="text-xs text-amber-600">{t(left <= 0 ? "membership.expired" : "membership.soon")}</span>}
                            </div>
                            <div className="text-right tabular-nums">
                                {t("membership.remaining", { n: formatCredits(g.availableMicrocredits, 6) })}
                                {g.reservedMicrocredits > 0 && <div>{t("membership.held", { n: formatCredits(g.reservedMicrocredits, 6) })}</div>}
                            </div>
                            {adminUserId && left > 0 && (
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
                            )}
                        </div>
                        {adminUserId && edit?.id === g.id && (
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
                        )}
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
