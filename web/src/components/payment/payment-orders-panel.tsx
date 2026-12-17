import { useQuery } from "@tanstack/react-query";
import { App, Pagination, Skeleton } from "antd";
import copy from "copy-to-clipboard";
import { Check, CircleAlert, Copy, ReceiptText, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { currentLocale } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatPaymentAmount, listPaymentOrders, type PaymentOrder } from "@/services/api/payments";
import { useUserStore } from "@/stores/use-user-store";

export const paymentOrdersQueryKey = ["payment-orders"] as const;

function statusTone(status: PaymentOrder["status"]) {
    if (status === "credited") return "is-success";
    if (status === "pending" || status === "created" || status === "closing") return "is-credits";
    if (status === "create_failed") return "is-danger";
    return "";
}

export function PaymentOrdersPanel({ onOpen, embedded = false }: { onOpen: (id: string) => void; embedded?: boolean }) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const userId = useUserStore((state) => state.user?.id);
    const [page, setPage] = useState(1);
    const [copiedId, setCopiedId] = useState("");
    const timerRef = useRef<number | null>(null);
    const query = useQuery({
        queryKey: [...paymentOrdersQueryKey, userId, page],
        queryFn: ({ signal }) => listPaymentOrders(page, signal),
        enabled: Boolean(userId),
    });

    useEffect(() => {
        return () => {
            if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        };
    }, []);

    const handleCopy = (orderNo: string) => {
        copy(orderNo);
        setCopiedId(orderNo);
        message.success(t("account.wallet.orderNoCopied"));
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopiedId(""), 1600);
    };

    const total = query.data?.total || 0;

    return (
        <div className="wc-billing-panel workspace-wallet-content is-history">
            {!embedded ? (
                <div className="workspace-wallet-history-toolbar" style={{ padding: "14px 16px 0", marginBottom: 8 }}>
                    <div>
                        <h3>{t("account.payment.ordersTitle")}</h3>
                        <p>{t("account.payment.ordersHint")}</p>
                    </div>
                    <button type="button" className="wc-ghost-btn" disabled={query.isFetching} onClick={() => void query.refetch()}>
                        <RefreshCw className={cn(query.isFetching && "is-spin")} aria-hidden="true" />
                        {t("common.refresh")}
                    </button>
                </div>
            ) : null}

            <div className="workspace-wallet-history-scroll">
                {query.isError ? (
                    <div role="alert" className="wc-inline-error">
                        <CircleAlert aria-hidden="true" />
                        <div>
                            <strong>{t("account.wallet.historyLoadFailed")}</strong>
                            <span>{query.error.message}</span>
                        </div>
                        <button type="button" className="wc-ghost-btn" onClick={() => void query.refetch()}>
                            {t("common.retry")}
                        </button>
                    </div>
                ) : query.isPending ? (
                    <div className="wc-skeleton-pad">
                        <Skeleton active paragraph={{ rows: 5 }} />
                    </div>
                ) : query.data?.orders.length ? (
                    <ul className="wc-orders-list">
                        {query.data.orders.map((order) => {
                            const orderNo = order.merchantOrderNo;
                            const isCopied = copiedId === orderNo;
                            return (
                                <li key={order.id} className="wc-order-card">
                                    <div className="wc-order-main">
                                        <div className="wc-order-title">
                                            <strong>{order.productName}</strong>
                                            <span className={cn("wc-pill", statusTone(order.status))}>{t(`account.payment.status.${order.status}`)}</span>
                                        </div>
                                        <div className="wc-order-meta">
                                            {orderNo ? (
                                                <button type="button" className="wc-order-no" title={t("account.wallet.copyOrderNo")} onClick={() => handleCopy(orderNo)}>
                                                    <span>{orderNo}</span>
                                                    {isCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                                                </button>
                                            ) : null}
                                            {orderNo ? <span aria-hidden="true">·</span> : null}
                                            <time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleString(currentLocale(), { hour12: false })}</time>
                                        </div>
                                    </div>
                                    <div className="wc-order-side">
                                        <span className="wc-order-amount">{formatPaymentAmount(order.amountFen, order.currency)}</span>
                                        <button type="button" className={cn("wc-ghost-btn", order.status === "pending" && "is-accent")} onClick={() => onOpen(order.id)}>
                                            {t(order.status === "pending" ? "account.payment.continuePayment" : "account.payment.viewOrder")}
                                        </button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <div className="wc-empty">
                        <ReceiptText aria-hidden="true" />
                        <strong>{t("account.payment.ordersEmpty")}</strong>
                        <span>{t("account.payment.ordersHint")}</span>
                    </div>
                )}
            </div>

            <div className="workspace-wallet-pagination" style={{ justifyContent: embedded ? "space-between" : "flex-end" }}>
                {embedded ? (
                    <button type="button" className="wc-ghost-btn" disabled={query.isFetching} onClick={() => void query.refetch()}>
                        <RefreshCw className={cn(query.isFetching && "is-spin")} aria-hidden="true" />
                        {t("common.refresh")}
                    </button>
                ) : null}
                {total > 20 || page > 1 ? <Pagination size="small" current={page} total={total} pageSize={20} showSizeChanger={false} onChange={setPage} /> : <span />}
            </div>
        </div>
    );
}
