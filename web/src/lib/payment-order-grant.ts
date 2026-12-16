import { expiryLabel } from "@/lib/credit-expiry";
import { formatCredits } from "@/constant/credits";
import { formatStorageCapacity, formatStorageDuration } from "@/lib/account-storage-usage";
import type { PaymentOrder } from "@/services/api/payments";
import { translate } from "@/i18n";

/** 订单发放的权益描述：积分数量或扩容容量与有效期。 */
export function paymentOrderGrantLabel(order: Pick<PaymentOrder, "productKind" | "creditsMicrocredits" | "storageBytes" | "storageDurationDays" | "membershipDays" | "membershipGroup" | "membershipGroupName" | "membershipMonths" | "creditExpiry">) {
    const group = order.membershipGroupName || order.membershipGroup;
    if (order.productKind === "membership" && order.membershipMonths)
        return [translate("membership.months", { n: order.membershipMonths }), translate("membership.access", { group }), translate("membership.monthly", { credits: formatCredits(order.creditsMicrocredits, 6) }), expiryLabel(order.creditExpiry)].join(
            " · ",
        );
    if (order.productKind === "membership") return translate("membership.offer", { days: order.membershipDays, group, credits: formatCredits(order.creditsMicrocredits, 6) });
    if (order.productKind === "storage") return `${formatStorageCapacity(order.storageBytes || 0)} 存储空间 · ${formatStorageDuration(order.storageDurationDays || 0)}`;
    return [translate("account.wallet.topup.creditsValue", { amount: formatCredits(order.creditsMicrocredits, 6) }), expiryLabel(order.creditExpiry)].filter(Boolean).join(" · ");
}
