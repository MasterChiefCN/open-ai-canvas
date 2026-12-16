import { useQuery } from "@tanstack/react-query";
import { Alert, App, Spin, Switch } from "antd";
import { useState } from "react";
import { getMembership, setMembershipSales } from "@/services/api/membership";

export function MembershipCardsPanel() {
    const { message } = App.useApp();
    const [busy, setBusy] = useState(false);
    const status = useQuery({ queryKey: ["admin-membership-sales"], queryFn: getMembership });
    async function toggle(value: boolean) {
        setBusy(true);
        try {
            await setMembershipSales(value);
            await status.refetch({ throwOnError: true });
        } catch (err) {
            message.error(err instanceof Error ? err.message : "设置销售开关失败");
        } finally {
            setBusy(false);
        }
    }
    if (status.error) return <Alert type="error" message={status.error.message} />;
    if (!status.data) return <Spin />;
    return (
        <div className="flex flex-wrap items-center gap-3 py-3 text-sm">
            <Switch checked={status.data.salesEnabled} loading={busy} onChange={toggle} aria-label="开放会员销售" />
            <strong>开放会员销售</strong>
            <span className="text-foreground/65">关闭后停止新购和续费。已创建的订单及已购会员仍按原计划逐月发放。</span>
        </div>
    );
}
