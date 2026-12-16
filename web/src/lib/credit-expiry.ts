import { translate } from "@/i18n";

export function beijingTime(iso: string) {
    const t = Date.parse(iso);
    return Number.isFinite(t) ? new Date(t + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ") : "";
}

// Use the same anniversary and half-open period as the payment worker.
export function creditMonth(start: number, offset: number) {
    const begin = new Date(start + 28800000);
    const month = begin.getUTCMonth() + offset;
    const last = new Date(Date.UTC(begin.getUTCFullYear(), month + 1, 0)).getUTCDate();
    return begin.setUTCMonth(month, Math.min(last, begin.getUTCDate())) - 28800000;
}

export function exampleDeadline(start: number, rule: string) {
    const [mode, n] = rule.split(":");
    const period = creditMonth(start, 1);
    const days = start + Number(n) * 86400000;
    switch (mode) {
        case "day":
            return Math.floor((start + 28800000) / 86400000 + 1) * 86400000 - 28800000;
        case "days":
            return days;
        case "hours":
            return start + Number(n) * 3600000;
        case "period":
            return period;
        case "cap":
            return Math.min(period, days);
        case "until":
            return Date.parse(rule.slice(6));
        default:
            return NaN;
    }
}
export function expiryLabel(rule?: string) {
    if (!rule) return "";
    const [mode, n] = rule.split(":");
    switch (mode) {
        case "period":
            return translate("membership.period");
        case "day":
            return translate("membership.day");
        case "days":
            return translate("membership.days", { n });
        case "hours":
            return translate("membership.hours", { n });
        case "cap":
            return translate("membership.cap", { n });
        case "until":
            return translate("membership.until", { date: beijingTime(rule.slice(6)) + " UTC+8" });
        default:
            return rule;
    }
}
