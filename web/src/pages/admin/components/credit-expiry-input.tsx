import { useState } from "react";
import { Form, Input, InputNumber } from "antd";
import { Select } from "@/components/ui/base/select";
import { beijingTime, exampleDeadline, expiryLabel } from "@/lib/credit-expiry";

export const sources: Record<string, string> = { signup: "注册赠送", checkin: "每日签到", membership: "会员月度额度", credits: "额外加量包", activity: "活动赠送", referral: "邀请奖励", redeem: "兑换码积分", admin: "管理员发放" };

export function ExpiryInput({ source, value = "", onChange, inherit = false, defaultRule, previous }: { previous?: string; source: string; value?: string; onChange?: (s: string) => void; inherit?: boolean; defaultRule?: string }) {
    const [mode, n] = value.split(":");
    const [at] = useState(Date.now);
    const rule = value || defaultRule || "";
    const end = exampleDeadline(at, rule);
    const plans =
        source === "membership"
            ? [
                  ["period", "本期结束"],
                  ["cap", "指定天数，最晚本期末"],
                  ["days", "指定天数，可跨账期"],
              ]
            : [
                  ["day", "当天 24 时"],
                  ["days", "按天"],
                  ["hours", "按小时"],
              ];
    if (inherit) {
        plans.unshift(["inherit", defaultRule ? "跟随默认 · " + expiryLabel(defaultRule) : "跟随来源默认值"]);
        if (source !== "membership") plans.push(["until", "固定截止时间（北京）"]);
    }
    const timed = ["days", "hours", "cap"].includes(mode);
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Select
                className="min-w-44 flex-1"
                aria-label={sources[source] + "有效期"}
                value={mode || "inherit"}
                options={plans.map(([value, label]) => ({ value, label }))}
                onChange={(v) => {
                    const next = String(v);
                    if (next === "inherit") onChange?.("");
                    else if (next === "until") onChange?.("until:" + new Date(Date.now() + 7 * 86400000).toISOString());
                    else if (next === "period" || next === "day") onChange?.(next);
                    else onChange?.(next + ":" + (timed && n ? n : next === "hours" ? 24 : 7));
                }}
            />
            {timed && (
                <>
                    <InputNumber aria-label="有效时长" min={1} max={3650} precision={0} value={n ? Number(n) : null} onChange={(x) => onChange?.(mode + ":" + (x ?? ""))} />
                    {mode === "hours" ? "小时" : "天"}
                </>
            )}
            {mode === "until" && (
                <Input type="datetime-local" step={1} aria-label="北京时间" value={beijingTime(value.slice(6)).replace(" ", "T")} onChange={(e) => onChange?.("until:" + (e.target.value ? new Date(e.target.value + "+08:00").toISOString() : ""))} />
            )}
            {Number.isFinite(end) && (
                <div className="w-full text-xs text-foreground/65">
                    {previous && previous !== value && (
                        <div>
                            原规则 {expiryLabel(previous)} → {expiryLabel(value)}
                        </div>
                    )}
                    示例 · {beijingTime(new Date(at).toISOString())} 北京时间发放，{beijingTime(new Date(end).toISOString())} 到期
                    {end <= at && <strong className="text-red-500"> · 已过截止时间</strong>}
                    {source === "membership" && rule.startsWith("days:") && <div className="text-amber-600">允许跨账期使用，到期前可能与下期额度同时可用。</div>}
                </div>
            )}
        </div>
    );
}

export function GrantFields({ source = "admin", defaults }: { source?: string; defaults?: Record<string, string> }) {
    return (
        <>
            <Form.Item name="source" label="发放来源" initialValue="admin">
                <Select options={["admin", "activity"].map((value) => ({ value, label: sources[value] }))} />
            </Form.Item>
            <Form.Item name="creditExpiry" label="本批积分有效期">
                <ExpiryInput source={source} inherit defaultRule={defaults?.[source]} />
            </Form.Item>
        </>
    );
}
