import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Skeleton } from "antd";
import { CalendarPlus, Check, ChevronLeft, ChevronRight, CircleAlert, Coins, CreditCard, Crown, ExternalLink, History, Loader2, ReceiptText, RefreshCw, TicketCheck, X } from "lucide-react";
import { LayoutGroup, motion, MotionConfig } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";

import { WalletHistoryRow } from "@/components/layout/workspace-wallet-history-row";
import { AnimatedCreditNumber, HeroAssetPass, launchWalletConfetti, WALLET_EASE, WALLET_SPRING } from "@/components/layout/workspace-wallet-motion";
import { WalletTopupPanel, type TopupCategory } from "@/components/layout/workspace-wallet-topup";
import { CreditGrantsPanel } from "@/components/payment/credit-grants-panel";
import { membershipQueryKey, refreshMembershipAccess, remainingMembershipDays, useMembershipBoundary } from "@/components/payment/membership";
import { PaymentOrdersPanel, paymentOrdersQueryKey } from "@/components/payment/payment-orders-panel";
import { usePaymentOrderFlow } from "@/components/payment/use-payment-order-flow";
import { AppModal } from "@/components/ui/product/app-modal";
import { formatCredits } from "@/constant/credits";
import { useAccountFileStorageUsage } from "@/hooks/use-account-file-storage-usage";
import { currentLocale } from "@/i18n";
import { accountFileStorageUsageQueryKey, accountStorageMeter } from "@/lib/account-storage-usage";
import { beijingTime } from "@/lib/credit-expiry";
import { estimatePaymentCharge, paymentOptionsFromProviders, type PaymentOption } from "@/lib/payment-options";
import { cn } from "@/lib/utils";
import { openWorkspaceWallet, WORKSPACE_WALLET_OPEN_EVENT, type WorkspaceWalletOpenDetail } from "@/lib/workspace-wallet";
import { getMembership } from "@/services/api/membership";
import { getPaymentSettings, listPaymentProviders, listTopupProducts, type PaymentOrder, type TopupProduct, type TopupProductKind } from "@/services/api/payments";
import { listMyStorageGrants } from "@/services/api/storage-grants";
import { getWallet, redeemCredits, resolveGeneralCreditSources, totalAvailableMicrocredits, totalReservedMicrocredits, type RedeemedMembership, type WalletHistoryType, type WalletSummary } from "@/services/api/wallet";
import { useAppearanceStore } from "@/stores/use-appearance-store";
import { useUserStore } from "@/stores/use-user-store";

import "./workspace-wallet-topup.css";

type WalletModalTab = "grants" | "topup" | "redeem" | "income" | "history" | "orders";
type WalletSection = "store" | "redeem" | "grants" | "billing";
type BillingSubTab = "income" | "history" | "orders";

type RedeemSuccessState = { kind: "membership"; membership: RedeemedMembership } | { kind: "credits"; addedMicrocredits: number };

const storageGrantsQueryKey = ["account-storage-grants"] as const;
const RING_CIRCUMFERENCE = 2 * Math.PI * 16;

function normalizeRedeemCode(raw: string) {
    return raw.replace(/[^a-zA-Z0-9]/g, "").slice(0, 32);
}

function formatGroupedCode(raw: string) {
    return normalizeRedeemCode(raw).replace(/(.{4})(?=.)/g, "$1-");
}

function resolveInitialSection(tab: WalletModalTab | undefined, creditsEnabled: boolean): { section: WalletSection; billingSub: BillingSubTab } {
    if (!creditsEnabled) {
        return { section: tab === "orders" ? "billing" : "store", billingSub: "orders" };
    }
    switch (tab) {
        case "redeem":
            return { section: "redeem", billingSub: "income" };
        case "grants":
            return { section: "grants", billingSub: "income" };
        case "income":
            return { section: "billing", billingSub: "income" };
        case "history":
            return { section: "billing", billingSub: "history" };
        case "orders":
            return { section: "billing", billingSub: "orders" };
        default:
            return { section: "store", billingSub: "income" };
    }
}

export function WorkspaceWalletHost() {
    useMembershipBoundary();
    const creditsEnabled = useUserStore((state) => state.features.creditsEnabled);
    const loggedIn = useUserStore((state) => Boolean(state.user));
    const { pathname, search } = useLocation();
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const [openDetail, setOpenDetail] = useState<WorkspaceWalletOpenDetail>({});

    // 积分关闭时仍要能打开充值页购买存储空间，只是隐藏积分余额、兑换和积分记录。
    const applyOpen = (detail: WorkspaceWalletOpenDetail = {}) => {
        setOpenDetail(detail);
        setOpen(true);
    };

    useEffect(() => {
        const handleOpen = (raw: Event) => {
            applyOpen((raw as CustomEvent<WorkspaceWalletOpenDetail>).detail || {});
        };
        window.addEventListener(WORKSPACE_WALLET_OPEN_EVENT, handleOpen);
        return () => window.removeEventListener(WORKSPACE_WALLET_OPEN_EVENT, handleOpen);
    }, []);

    useEffect(() => {
        if (pathname !== "/wallet") return;
        const params = new URLSearchParams(search);
        openWorkspaceWallet({
            paymentOrderId: params.get("paymentOrder") || undefined,
            paymentInvalid: params.get("payment") === "invalid",
        });
        navigate("/", { replace: true });
    }, [navigate, pathname, search]);

    if (!loggedIn) return null;
    return (
        <WorkspaceWalletModal
            open={open}
            creditsEnabled={creditsEnabled}
            initialTab={openDetail.tab}
            initialCategory={openDetail.category}
            pendingPaymentOrderId={openDetail.paymentOrderId}
            paymentInvalid={openDetail.paymentInvalid}
            onClose={() => {
                setOpen(false);
                setOpenDetail({});
            }}
        />
    );
}

export function WorkspaceWalletModal({
    open,
    onClose,
    creditsEnabled = true,
    initialTab,
    initialCategory,
    pendingPaymentOrderId,
    paymentInvalid,
}: {
    open: boolean;
    onClose: () => void;
    creditsEnabled?: boolean;
    initialTab?: WalletModalTab;
    initialCategory?: TopupCategory;
    pendingPaymentOrderId?: string;
    paymentInvalid?: boolean;
}) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const redeemPurchaseUrl = useAppearanceStore((state) => state.appearance.redeemPurchaseUrl);
    const userGroup = useUserStore((state) => state.userGroup);
    const membershipEnd = userGroup?.membershipEndsAt;
    const userId = useUserStore((state) => state.user?.id);

    const [section, setSection] = useState<WalletSection>("store");
    const [billingSub, setBillingSub] = useState<BillingSubTab>("income");
    const [storeCategory, setStoreCategory] = useState<TopupCategory>("all");
    const [focusKind, setFocusKind] = useState<TopupProductKind | undefined>();
    const [focusToken, setFocusToken] = useState(0);
    const [walletResult, setWalletResult] = useState<{ type: WalletHistoryType; data: WalletSummary } | null>(null);
    const [walletLoading, setWalletLoading] = useState(false);
    const [walletError, setWalletError] = useState("");
    const [page, setPage] = useState(1);
    const [products, setProducts] = useState<TopupProduct[]>([]);
    const [paymentOptions, setPaymentOptions] = useState<PaymentOption[]>([]);
    const [usdCnyRate, setUsdCnyRate] = useState("");
    const [paymentsLoading, setPaymentsLoading] = useState(false);
    const [selectedProductId, setSelectedProductId] = useState("");
    const [selectedOptionKey, setSelectedOptionKey] = useState("");
    const [code, setCode] = useState("");
    const [redeeming, setRedeeming] = useState(false);
    const [redeemResult, setRedeemResult] = useState<RedeemSuccessState | null>(null);

    const requestSequence = useRef(0);
    const confettiRef = useRef<HTMLCanvasElement>(null);
    const confettiStopRef = useRef<(() => void) | null>(null);

    const storageQuery = useAccountFileStorageUsage(open);
    const ordersFetching = useIsFetching({ queryKey: paymentOrdersQueryKey }) > 0;
    const membership = useQuery({
        queryKey: [...membershipQueryKey, userId],
        queryFn: getMembership,
        enabled: open && creditsEnabled && (Boolean(membershipEnd) || products.some((p) => p.kind === "membership")),
    });
    // 即使积分已经用完，短卡到期时也要移除对应的持有标识。
    useEffect(() => {
        if (!open || !membership.data?.periods.length) return;
        const soonest = membership.data.periods.reduce((end, p) => Math.min(end, Date.parse(p.endsAt)), Infinity);
        if (!Number.isFinite(soonest)) return;
        const timer = window.setTimeout(
            () => {
                void queryClient.invalidateQueries({ queryKey: [...membershipQueryKey, userId] });
            },
            Math.min(2_000_000_000, Math.max(1000, soonest - Date.now() + 200)),
        );
        return () => window.clearTimeout(timer);
    }, [open, membership.dataUpdatedAt, userId, queryClient]);

    const previousGroup = useRef(userGroup?.code);
    useEffect(() => {
        const changed = previousGroup.current !== userGroup?.code;
        previousGroup.current = userGroup?.code;
        if (!open || !changed) return;
        let cancelled = false;
        void listTopupProducts()
            .then(({ products: next }) => {
                if (!cancelled) setProducts(next.filter((item) => item.enabled));
            })
            .catch((error) => {
                if (!cancelled) message.error(error instanceof Error ? error.message : t("account.wallet.configLoadFailed"));
            });
        return () => {
            cancelled = true;
        };
    }, [open, userGroup?.code, userId]);

    const grantsQuery = useQuery({ queryKey: storageGrantsQueryKey, queryFn: listMyStorageGrants, enabled: open });
    const storageMeter = accountStorageMeter(storageQuery.data);

    const selectedProduct = useMemo(() => products.find((item) => item.id === selectedProductId), [products, selectedProductId]);
    const selectedOption = useMemo(() => paymentOptions.find((item) => item.key === selectedOptionKey), [paymentOptions, selectedOptionKey]);
    const activeSection: WalletSection = creditsEnabled || section === "billing" ? section : "store";
    const activeBillingSub: BillingSubTab = creditsEnabled ? billingSub : "orders";
    const historyType: WalletHistoryType = activeBillingSub === "income" ? "income" : "expenses";
    const wallet = walletResult?.data;
    const historyWallet = walletResult?.type === historyType ? wallet : undefined;

    const reloadWallet = async (targetPage = page, targetType: WalletHistoryType = historyType) => {
        if (!creditsEnabled) return;
        const sequence = ++requestSequence.current;
        setWalletLoading(true);
        setWalletError("");
        try {
            const result = await getWallet(targetPage, 20, targetType);
            if (sequence === requestSequence.current) setWalletResult({ type: targetType, data: result });
        } catch (error) {
            if (sequence === requestSequence.current) setWalletError(error instanceof Error ? error.message : t("account.wallet.loadFailed"));
        } finally {
            if (sequence === requestSequence.current) setWalletLoading(false);
        }
    };

    // Refresh the open dialog at the server's next issuance or expiration boundary.
    useEffect(() => {
        const next = wallet?.policy?.nextChange;
        if (!open || !next || !creditsEnabled) return;
        const delay = Date.parse(next) - Date.now() + 500;
        if (!Number.isFinite(delay)) return;
        const timer = window.setTimeout(
            () => {
                void reloadWallet();
                void queryClient.invalidateQueries({ queryKey: ["credit-grants", "self", userId] });
            },
            Math.min(2_000_000_000, Math.max(5000, delay)),
        );
        return () => window.clearTimeout(timer);
    }, [open, creditsEnabled, wallet?.policy?.nextChange, page, historyType, queryClient, userId]);

    useEffect(() => {
        return () => {
            confettiStopRef.current?.();
        };
    }, []);

    useEffect(() => {
        if (!open) {
            confettiStopRef.current?.();
            return;
        }
        const resolved = resolveInitialSection(initialTab, creditsEnabled);
        setSection(resolved.section);
        setBillingSub(resolved.billingSub);
        setStoreCategory(initialCategory && initialCategory !== "all" ? initialCategory : "all");
        setFocusKind(undefined);
        setRedeemResult(null);
        setPage(1);
        void reloadWallet(1, initialTab === "income" ? "income" : "expenses");
        setPaymentsLoading(true);
        Promise.all([listTopupProducts(), listPaymentProviders(), getPaymentSettings()])
            .then(([productResult, providerResult, settingsResult]) => {
                const enabledProducts = productResult.products.filter((item) => item.enabled);
                const usableProviders = providerResult.providers.filter((item) => item.enabled && item.pluginEnabled && item.configured);
                const options = paymentOptionsFromProviders(usableProviders);
                setProducts(enabledProducts);
                setPaymentOptions(options);
                setUsdCnyRate(settingsResult.settings.usdCnyRate || "");
                const preferred = enabledProducts.filter((item) => !initialCategory || initialCategory === "all" || item.kind === initialCategory);
                setSelectedProductId((current) =>
                    current && enabledProducts.some((item) => item.id === current) && !initialCategory ? current : preferred.find((item) => item.canPurchase)?.id || enabledProducts.find((item) => item.canPurchase)?.id || "",
                );
                setSelectedOptionKey((current) => (current && options.some((item) => item.key === current) ? current : options[0]?.key || ""));
            })
            .catch((error) => message.error(error instanceof Error ? error.message : t("account.wallet.configLoadFailed")))
            .finally(() => setPaymentsLoading(false));
    }, [open]);

    useEffect(() => {
        if (!open || !paymentInvalid) return;
        message.error(t("account.wallet.paymentInvalid"));
    }, [open, paymentInvalid]);

    const announceWalletUpdated = async () => {
        setPage(1);
        await reloadWallet(1);
        window.dispatchEvent(new CustomEvent("wallet:updated"));
    };

    const announceGranted = async (order: PaymentOrder) => {
        if (order.productKind === "membership") {
            await Promise.all([
                listTopupProducts().then(({ products: next }) => setProducts(next.filter((item) => item.enabled))),
                announceWalletUpdated(),
                membership.refetch({ throwOnError: true }),
                queryClient.invalidateQueries({ queryKey: ["credit-grants", "self", userId] }),
                refreshMembershipAccess(),
                queryClient.invalidateQueries({ queryKey: ["drama-models"] }),
            ]);
            return;
        }
        if (order.productKind === "storage") {
            await Promise.all([queryClient.invalidateQueries({ queryKey: accountFileStorageUsageQueryKey }), queryClient.invalidateQueries({ queryKey: storageGrantsQueryKey })]);
            return;
        }
        await announceWalletUpdated();
    };

    const payment = usePaymentOrderFlow({ onGranted: announceGranted });

    useEffect(() => {
        if (payment.order) void queryClient.invalidateQueries({ queryKey: paymentOrdersQueryKey });
    }, [payment.order, queryClient]);

    useEffect(() => {
        payment.resetIdempotency();
    }, [selectedProductId, selectedOptionKey, selectedProduct?.termsVersion]);

    // 换了套餐后，当前支付入口可能因币种无法换算而不可用，改选第一个可用入口。
    useEffect(() => {
        if (!selectedProduct || !paymentOptions.length) return;
        const payable = (option: PaymentOption) => Boolean(estimatePaymentCharge(selectedProduct.amountFen, selectedProduct.currency, option.settlementCurrency, usdCnyRate));
        if (selectedOption && payable(selectedOption)) return;
        const next = paymentOptions.find(payable);
        if (next) setSelectedOptionKey(next.key);
    }, [selectedProduct, paymentOptions, selectedOption, usdCnyRate]);

    useEffect(() => {
        if (!open || !pendingPaymentOrderId) return;
        void payment.showOrder(pendingPaymentOrderId);
    }, [open, pendingPaymentOrderId]);

    const openBillingSub = (nextSub: BillingSubTab) => {
        setSection("billing");
        setBillingSub(nextSub);
        if (nextSub === "income" || nextSub === "history") {
            setPage(1);
            void reloadWallet(1, nextSub === "income" ? "income" : "expenses");
        }
    };

    const switchSection = (next: WalletSection) => {
        if (next === "billing") {
            const targetSub: BillingSubTab = creditsEnabled ? billingSub : "orders";
            openBillingSub(targetSub);
            return;
        }
        if (next === "redeem") {
            setRedeemResult(null);
        }
        setSection(next);
    };

    const redeem = async () => {
        const normalized = normalizeRedeemCode(code).toLowerCase();
        if (normalized.length !== 32) {
            message.error(t("account.wallet.redeemCodeInvalid"));
            return;
        }
        const beforeAvailable = totalAvailableMicrocredits(wallet?.account);
        setRedeeming(true);
        try {
            const result = await redeemCredits(normalized);
            setCode("");
            if (result.kind === "membership" && result.membership) {
                setRedeemResult({ kind: "membership", membership: result.membership });
                confettiStopRef.current?.();
                confettiStopRef.current = launchWalletConfetti(confettiRef.current, "membership");
                await Promise.all([
                    listTopupProducts().then(({ products: next }) => setProducts(next.filter((item) => item.enabled))),
                    announceWalletUpdated(),
                    membership.refetch(),
                    refreshMembershipAccess(),
                    queryClient.invalidateQueries({ queryKey: ["drama-models"] }),
                    queryClient.invalidateQueries({ queryKey: ["credit-grants", "self", userId] }),
                ]);
                message.success(
                    t("account.wallet.redeemMembershipSuccess", {
                        name: result.membership.productName,
                        months: result.membership.membershipMonths,
                        group: result.membership.membershipGroupName || result.membership.membershipGroup,
                    }),
                );
            } else {
                const afterAvailable = totalAvailableMicrocredits(result.account);
                setRedeemResult({ kind: "credits", addedMicrocredits: Math.max(0, afterAvailable - beforeAvailable) });
                confettiStopRef.current?.();
                confettiStopRef.current = launchWalletConfetti(confettiRef.current, "credits");
                await Promise.all([announceWalletUpdated(), queryClient.invalidateQueries({ queryKey: ["credit-grants", "self", userId] })]);
                message.success(t("account.wallet.redeemSuccess"));
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("account.wallet.redeemFailed"));
        } finally {
            setRedeeming(false);
        }
    };

    const startPayment = async () => {
        if (!selectedProduct || !selectedOption) {
            message.error(t("account.wallet.selectRequired"));
            return;
        }
        if (!selectedProduct.canPurchase) {
            message.error(t("account.wallet.productUnavailable"));
            return;
        }
        await payment.start(selectedProduct.id, selectedOption.providerId, selectedOption.method, selectedProduct.termsVersion);
    };

    const focusProducts = (kind: TopupProductKind) => {
        setSection("store");
        setStoreCategory(kind);
        setFocusKind(undefined);
        setFocusToken((value) => value + 1);
        if (selectedProduct?.kind === kind) return;
        const next = products.find((item) => item.kind === kind && item.canPurchase);
        if (next) setSelectedProductId(next.id);
    };

    const account = wallet?.account;
    const available = totalAvailableMicrocredits(account);
    const reserved = totalReservedMicrocredits(account);
    const generalSources = resolveGeneralCreditSources(account);
    const hasRestrictedCredits = Boolean(account && ((account.imageAvailableMicrocredits || 0) > 0 || (account.videoAvailableMicrocredits || 0) > 0));
    const hasRestrictedReserved = Boolean(account && ((account.imageReservedMicrocredits || 0) > 0 || (account.videoReservedMicrocredits || 0) > 0));
    const walletInitialLoading = walletLoading && !account && !walletError;
    const walletInitialError = Boolean(walletError) && !account;
    const walletStale = Boolean(walletError) && Boolean(account);
    const totalPages = Math.max(1, Math.ceil((historyWallet?.total || 0) / 20));

    const now = Date.now();
    const activePeriod = membership.data?.periods.find((p) => p.membershipGroup === membership.data?.effectiveGroup && p.endsAt === membership.data.effectiveEndsAt && Date.parse(p.endsAt) > now);
    const latestEnd = (membership.data?.periods || []).reduce((end, period) => Math.max(end, Date.parse(period.endsAt)), now);
    const totalMembershipDays = remainingMembershipDays(membership.data?.periods, now);
    const passTierLabel = activePeriod ? activePeriod.membershipGroupName || activePeriod.membershipGroup : userGroup?.name || t("account.wallet.standardAccount");

    const usedBytes = storageQuery.data?.usedBytes || 0;
    const ringPercent = usedBytes > 0 ? Math.max(6, Math.min(100, storageMeter.percent)) : 0;
    const ringOffset = RING_CIRCUMFERENCE * (1 - ringPercent / 100);
    const ringText = !storageQuery.data ? "--" : usedBytes > 0 && storageMeter.percent < 1 ? "<1%" : `${Math.round(storageMeter.percent)}%`;

    const storeCategories = useMemo(() => {
        if (!creditsEnabled) return [] as { key: TopupCategory; label: string }[];
        const hasMembership = products.some((p) => p.kind === "membership") || Boolean(membership.data?.periods.length);
        const hasCredits = products.some((p) => p.kind === "credits");
        const list: { key: TopupCategory; label: string }[] = [{ key: "all", label: t("account.wallet.filterAll") }];
        if (hasMembership) list.push({ key: "membership", label: t("membership.group") });
        if (hasCredits) list.push({ key: "credits", label: t("account.wallet.filterCredits") });
        list.push({ key: "storage", label: t("account.wallet.filterStorage") });
        return list.length > 2 ? list : [];
    }, [creditsEnabled, membership.data?.periods.length, products, t]);

    const navItems = useMemo(() => {
        const items: { id: WalletSection; label: string; icon: typeof CreditCard; badge?: string }[] = [{ id: "store", label: creditsEnabled ? t("account.wallet.navStore") : t("account.wallet.tabTopup"), icon: CreditCard }];
        if (creditsEnabled) {
            items.push({ id: "redeem", label: t("account.wallet.redeemTitle"), icon: TicketCheck, badge: t("account.wallet.navBadgeMember") });
            items.push({ id: "grants", label: t("account.wallet.navGrants"), icon: CalendarPlus });
        }
        items.push({ id: "billing", label: creditsEnabled ? t("account.wallet.navBilling") : t("account.payment.ordersTitle"), icon: ReceiptText });
        return items;
    }, [creditsEnabled, t]);

    const headingMeta: Record<WalletSection, { title: string; subtitle: string }> = {
        store: {
            title: creditsEnabled ? t("account.wallet.navStore") : t("account.wallet.titleStorage"),
            subtitle: creditsEnabled ? t("account.wallet.description") : t("account.wallet.descriptionStorage"),
        },
        redeem: {
            title: t("account.wallet.redeemTitle"),
            subtitle: t("account.wallet.redeemTicketHint"),
        },
        grants: {
            title: t("account.wallet.navGrants"),
            subtitle: t("membership.guide"),
        },
        billing: {
            title: creditsEnabled ? t("account.wallet.navBilling") : t("account.payment.ordersTitle"),
            subtitle: creditsEnabled ? t("account.wallet.billingDescription") : t("account.payment.ordersHint"),
        },
    };

    const cleanCode = normalizeRedeemCode(code);
    const codeReady = cleanCode.length === 32;
    const expiring72 = (wallet?.policy?.expiring24 || 0) + (wallet?.policy?.expiring72 || 0);
    const nextExpiry = wallet?.policy?.nextExpiry;
    const dateFormatter = useMemo(() => new Intl.DateTimeFormat(currentLocale(), { dateStyle: "medium" }), []);

    const formatRedeemRange = (m: RedeemedMembership) => `${dateFormatter.format(new Date(m.startsAt))} – ${dateFormatter.format(new Date(m.endsAt))}`;

    const billingSubTabs: { key: BillingSubTab; label: string }[] = creditsEnabled
        ? [
              { key: "income", label: t("account.wallet.tabIncome") },
              { key: "history", label: t("account.wallet.tabHistory") },
              { key: "orders", label: t("account.payment.ordersTitle") },
          ]
        : [{ key: "orders", label: t("account.payment.ordersTitle") }];

    return (
        <>
            <AppModal flush open={open} title={null} footer={null} closable={false} centered width="min(1040px, calc(100vw - 28px))" onCancel={onClose} rootClassName="wallet-center-modal">
                <MotionConfig reducedMotion="user">
                    <LayoutGroup id="wallet-center">
                        <div className="wc-shell">
                            <div className="wc-aurora-ribbon" aria-hidden="true" />
                            <canvas ref={confettiRef} className="wc-confetti" aria-hidden="true" />

                            <aside className="wc-rail">
                                <div className="wc-brand">
                                    <span className="wc-brand-title">
                                        <span className="wc-brand-mark" aria-hidden="true">
                                            <Coins />
                                        </span>
                                        {creditsEnabled ? t("nav.tools.wallet") : t("account.wallet.topupCenter")}
                                    </span>
                                </div>

                                <div className="wc-rail-assets">
                                    {creditsEnabled ? (
                                        <>
                                            <HeroAssetPass>
                                                <div className="wc-pass-top">
                                                    <span className="wc-pass-tier" title={passTierLabel}>
                                                        <span className={cn("wc-live-dot", !activePeriod && "is-idle")} aria-hidden="true" />
                                                        <span>{passTierLabel}</span>
                                                    </span>
                                                    <Crown aria-hidden="true" />
                                                </div>
                                                <div className="wc-pass-balance">
                                                    <div className="wc-pass-label">{t("shell.account.availableCredits")}</div>
                                                    <div className="wc-pass-value" data-testid="wallet-balance-value">
                                                        {walletInitialLoading ? t("nav.sidebar.loading") : <AnimatedCreditNumber value={account ? available : null} />}
                                                    </div>
                                                </div>
                                                <div className="wc-pass-foot">
                                                    {totalMembershipDays > 0 ? <span>{t("account.wallet.daysRemaining", { days: totalMembershipDays })}</span> : null}
                                                    {account && <span data-testid={hasRestrictedReserved ? undefined : "wallet-balance-reserved"}>{t("account.wallet.reserved", { amount: formatCredits(reserved, 6) })}</span>}
                                                </div>
                                            </HeroAssetPass>
                                            <div className="grid gap-1 text-xs text-foreground/70">
                                                {account ? (
                                                    <>
                                                        {hasRestrictedReserved && (
                                                            <small data-testid="wallet-balance-reserved">
                                                                {t("account.wallet.reserved", { amount: formatCredits(reserved, 6) })}
                                                                {hasRestrictedReserved
                                                                    ? `（${[
                                                                          `通用 ${formatCredits(account.reservedMicrocredits, 6)}`,
                                                                          (account.imageReservedMicrocredits || 0) > 0 ? `仅图片 ${formatCredits(account.imageReservedMicrocredits || 0, 6)}` : null,
                                                                          (account.videoReservedMicrocredits || 0) > 0 ? `仅视频 ${formatCredits(account.videoReservedMicrocredits || 0, 6)}` : null,
                                                                      ]
                                                                          .filter(Boolean)
                                                                          .join(" · ")}）`
                                                                    : null}
                                                            </small>
                                                        )}
                                                        {hasRestrictedCredits ? (
                                                            <small data-testid="wallet-balance-pools">
                                                                {[
                                                                    `通用 ${formatCredits(account.availableMicrocredits, 6)}`,
                                                                    (account.imageAvailableMicrocredits || 0) > 0 ? `仅图片 ${formatCredits(account.imageAvailableMicrocredits || 0, 6)}` : null,
                                                                    (account.videoAvailableMicrocredits || 0) > 0 ? `仅视频 ${formatCredits(account.videoAvailableMicrocredits || 0, 6)}` : null,
                                                                ]
                                                                    .filter(Boolean)
                                                                    .join(" · ")}
                                                            </small>
                                                        ) : null}
                                                        <small data-testid="wallet-credit-source-breakdown">
                                                            {generalSources.status === "ready"
                                                                ? `通用来源拆分（已含于通用，勿重复计入总可用）：${[
                                                                      `赠送 ${formatCredits(generalSources.giftAvailableMicrocredits, 6)}${generalSources.giftReservedMicrocredits > 0 ? ` (冻结 ${formatCredits(generalSources.giftReservedMicrocredits, 6)})` : ""}`,
                                                                      `充值 ${formatCredits(generalSources.topupAvailableMicrocredits, 6)}${generalSources.topupReservedMicrocredits > 0 ? ` (冻结 ${formatCredits(generalSources.topupReservedMicrocredits, 6)})` : ""}`,
                                                                      `历史未拆分 ${formatCredits(generalSources.legacyAvailableMicrocredits, 6)}${generalSources.legacyReservedMicrocredits > 0 ? ` (冻结 ${formatCredits(generalSources.legacyReservedMicrocredits, 6)})` : ""}`,
                                                                  ].join(" · ")}${hasRestrictedReserved ? "；仅拆通用冻结，不含专用冻结" : ""}`
                                                                : generalSources.reason === "mismatch"
                                                                  ? "通用来源分布暂不可用（余额与分桶不一致）"
                                                                  : "通用来源分布暂不可用"}
                                                        </small>
                                                        {walletStale ? (
                                                            <small data-testid="wallet-balance-stale" role="status">
                                                                {t("account.wallet.loadFailed")}，当前展示为上次结果：{walletError}
                                                            </small>
                                                        ) : null}
                                                    </>
                                                ) : walletInitialError ? (
                                                    <small data-testid="wallet-balance-error" role="alert">
                                                        {t("account.wallet.loadFailed")}：{walletError}
                                                    </small>
                                                ) : walletInitialLoading ? (
                                                    <small data-testid="wallet-balance-loading">{t("account.layout.state.loading")}</small>
                                                ) : (
                                                    <small>{t("account.wallet.reserved", { amount: "--" })}</small>
                                                )}
                                            </div>
                                        </>
                                    ) : null}

                                    <button type="button" className="wc-storage-btn" aria-label={t("account.wallet.viewStorage")} onClick={() => focusProducts("storage")}>
                                        <svg className="wc-storage-ring" viewBox="0 0 42 42" aria-hidden="true">
                                            <circle cx="21" cy="21" r="16" className="wc-storage-ring-track" />
                                            <circle
                                                cx="21"
                                                cy="21"
                                                r="16"
                                                className={cn("wc-storage-ring-fill", storageMeter.tone !== "ok" && `is-${storageMeter.tone}`)}
                                                strokeDasharray={RING_CIRCUMFERENCE}
                                                strokeDashoffset={ringOffset}
                                                transform="rotate(-90 21 21)"
                                            />
                                            <text x="21" y="24.5" textAnchor="middle" className="wc-storage-ring-text">
                                                {ringText}
                                            </text>
                                        </svg>
                                        <span className="wc-storage-info">
                                            <span className="wc-storage-info-top">
                                                <span>{t("account.wallet.storage")}</span>
                                                <span className="wc-storage-info-cta">{t("account.wallet.storageExpand")}</span>
                                            </span>
                                            <strong>{storageQuery.data ? `${storageMeter.usedLabel} / ${storageMeter.totalLabel}` : "--"}</strong>
                                            <small>
                                                {storageMeter.state === "read_only"
                                                    ? t("account.wallet.storageReadOnly")
                                                    : storageMeter.state === "grace"
                                                      ? t("account.wallet.storageGrace")
                                                      : storageMeter.purchasedLabel
                                                        ? t("account.wallet.storagePurchased", { size: storageMeter.purchasedLabel })
                                                        : t("account.layout.storage.remaining", { size: storageMeter.remainingLabel })}
                                            </small>
                                        </span>
                                    </button>
                                </div>

                                <nav className="wc-nav" aria-label={t("nav.tools.wallet")}>
                                    {navItems.map((item) => {
                                        const Icon = item.icon;
                                        const isActive = activeSection === item.id;
                                        return (
                                            <button key={item.id} type="button" className={cn("wc-nav-item", isActive && "is-active")} aria-current={isActive ? "page" : undefined} onClick={() => switchSection(item.id)}>
                                                {isActive ? <motion.span layoutId="wc-nav-pill" className="wc-nav-pill" transition={WALLET_SPRING} /> : null}
                                                <span className="wc-nav-icon" aria-hidden="true">
                                                    <Icon />
                                                </span>
                                                <span className="wc-nav-label">{item.label}</span>
                                                {item.badge ? <span className="wc-nav-badge">{item.badge}</span> : null}
                                            </button>
                                        );
                                    })}
                                </nav>

                                {creditsEnabled && (totalMembershipDays > 0 || nextExpiry || expiring72 > 0) ? (
                                    <div className="wc-rail-foot">
                                        {activePeriod && Date.parse(activePeriod.endsAt) < latestEnd && (
                                            <div className="wc-rail-foot-row">
                                                <span>{t("membership.tierUntil")}</span>
                                                <strong>{beijingTime(activePeriod.endsAt).slice(0, 16)}</strong>
                                            </div>
                                        )}
                                        {latestEnd > now && (
                                            <div className="wc-rail-foot-row">
                                                <span>{t("membership.memberUntil")}</span>
                                                <strong>{beijingTime(new Date(latestEnd).toISOString()).slice(0, 16)}</strong>
                                            </div>
                                        )}
                                        {totalMembershipDays > 0 && membership.data ? (
                                            <div className="wc-rail-foot-row">
                                                <span>{t("account.wallet.restoreGroupLabel")}</span>
                                                <strong>{membership.data.baseGroupName || membership.data.baseGroup}</strong>
                                            </div>
                                        ) : null}
                                        {nextExpiry ? (
                                            <div className="wc-rail-foot-row">
                                                <span>
                                                    {t("membership.nextExpiry")} · {beijingTime(nextExpiry).slice(5, 10)}
                                                </span>
                                                <strong title={beijingTime(nextExpiry) + " UTC+8"} className={Date.parse(nextExpiry) - now <= 72 * 3600000 ? "is-warn" : ""}>
                                                    {formatCredits(wallet?.policy?.nextExpiryMicrocredits || 0, 6)}
                                                </strong>
                                            </div>
                                        ) : expiring72 > 0 ? (
                                            <div className="wc-rail-foot-row">
                                                <span>{t("account.wallet.expiringSoonLabel")}</span>
                                                <strong className="is-warn">{formatCredits(expiring72, 6)}</strong>
                                            </div>
                                        ) : null}
                                    </div>
                                ) : null}
                            </aside>

                            <main className="wc-main">
                                <header className="wc-topbar">
                                    <div className="wc-topbar-heading">
                                        <h2>{headingMeta[activeSection].title}</h2>
                                        <p>{headingMeta[activeSection].subtitle}</p>
                                    </div>
                                    <div className="wc-topbar-actions">
                                        {activeSection === "store" && storeCategories.length > 0 ? (
                                            <div className="wc-seg" role="group" aria-label={t("account.wallet.navStore")}>
                                                {storeCategories.map((cat) => {
                                                    const active = storeCategory === cat.key;
                                                    return (
                                                        <button
                                                            key={cat.key}
                                                            type="button"
                                                            className={cn("wc-seg-btn", active && "is-active")}
                                                            aria-pressed={active}
                                                            onClick={() => {
                                                                setFocusKind(undefined);
                                                                setStoreCategory(cat.key);
                                                            }}
                                                        >
                                                            {active ? <motion.span layoutId="wc-cat-pill" className="wc-seg-pill" transition={WALLET_SPRING} /> : null}
                                                            <span>{cat.label}</span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        ) : null}
                                        <button type="button" className="wc-close" aria-label={t("common.close")} onClick={onClose}>
                                            <X />
                                        </button>
                                    </div>
                                </header>

                                <div className="wc-view-wrap">
                                    {activeSection === "store" ? (
                                        <WalletTopupPanel
                                            loading={paymentsLoading}
                                            products={products}
                                            membership={membership.data}
                                            membershipError={membership.error?.message}
                                            paymentOptions={paymentOptions}
                                            usdCnyRate={usdCnyRate}
                                            activeCategory={storeCategory}
                                            focusKind={focusKind}
                                            focusToken={focusToken}
                                            selectedProduct={selectedProduct}
                                            onSelectProduct={setSelectedProductId}
                                            selectedOptionKey={selectedOptionKey}
                                            onSelectOption={setSelectedOptionKey}
                                            creating={payment.creating}
                                            onPay={() => void startPayment()}
                                            onGoRedeem={() => switchSection("redeem")}
                                            creditsEnabled={creditsEnabled}
                                            storageUsage={storageQuery.data}
                                            storageGrants={grantsQuery.data?.grants || []}
                                            onCleanAssets={() => {
                                                onClose();
                                                navigate("/assets");
                                            }}
                                        />
                                    ) : activeSection === "redeem" ? (
                                        <div className="wc-scroll">
                                            <motion.div className="wc-redeem-stage" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: WALLET_EASE }}>
                                                {redeemResult ? (
                                                    <>
                                                        <motion.div
                                                            className={cn("wc-redeem-ticket", redeemResult.kind === "credits" && "is-credits")}
                                                            initial={{ opacity: 0, scale: 0.9, y: 12 }}
                                                            animate={{ opacity: 1, scale: 1, y: 0 }}
                                                            transition={WALLET_SPRING}
                                                        >
                                                            <span className="wc-ticket-notch is-left" aria-hidden="true" />
                                                            <span className="wc-ticket-notch is-right" aria-hidden="true" />
                                                            <div className="wc-ticket-result">
                                                                <span className="wc-ticket-result-icon" aria-hidden="true">
                                                                    <Check />
                                                                </span>
                                                                <span>{t("account.wallet.redeemDone")}</span>
                                                                {redeemResult.kind === "membership" ? (
                                                                    <>
                                                                        <h3>
                                                                            {t("account.wallet.redeemMembershipDoneTitle", {
                                                                                name: redeemResult.membership.productName,
                                                                            })}
                                                                        </h3>
                                                                        <p>{t("account.wallet.redeemInstantNote")}</p>
                                                                        <div className="wc-ticket-result-meta">
                                                                            <span>
                                                                                {t("membership.months", { n: redeemResult.membership.membershipMonths })} · {redeemResult.membership.membershipGroupName || redeemResult.membership.membershipGroup}
                                                                            </span>
                                                                            <span>{t("account.wallet.redeemPeriodRange", { range: formatRedeemRange(redeemResult.membership) })}</span>
                                                                            {redeemResult.membership.firstExpiresAt && (
                                                                                <span>
                                                                                    {t("membership.grants")} · {beijingTime(redeemResult.membership.firstExpiresAt)} UTC+8
                                                                                </span>
                                                                            )}
                                                                            {redeemResult.membership.creditsMicrocredits > 0 ? <span>{t("membership.instant", { credits: formatCredits(redeemResult.membership.creditsMicrocredits, 6) })}</span> : null}
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <h3>
                                                                            {redeemResult.addedMicrocredits > 0
                                                                                ? `+${t("account.wallet.topup.creditsValue", { amount: formatCredits(redeemResult.addedMicrocredits, 6) })}`
                                                                                : t("account.wallet.redeemSuccess")}
                                                                        </h3>
                                                                        <p>{t("account.wallet.redeemCreditsInstant")}</p>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </motion.div>
                                                        <div className="wc-redeem-done-actions">
                                                            <button type="button" className="wc-cta" onClick={() => setRedeemResult(null)}>
                                                                {t("account.wallet.redeemAgain")}
                                                            </button>
                                                            {redeemResult.kind === "membership" ? (
                                                                <button
                                                                    type="button"
                                                                    className="wc-ghost-btn"
                                                                    onClick={() => {
                                                                        setRedeemResult(null);
                                                                        switchSection("grants");
                                                                    }}
                                                                >
                                                                    {t("account.wallet.redeemViewSchedule")}
                                                                </button>
                                                            ) : null}
                                                        </div>
                                                    </>
                                                ) : (
                                                    <>
                                                        <div className="wc-redeem-ticket is-idle">
                                                            <span className="wc-ticket-notch is-left" aria-hidden="true" />
                                                            <span className="wc-ticket-notch is-right" aria-hidden="true" />
                                                            <div className="wc-ticket-head">
                                                                <div>
                                                                    <span className="wc-ticket-kicker">
                                                                        <TicketCheck aria-hidden="true" />
                                                                        {t("account.wallet.redeemTicketTitle")}
                                                                    </span>
                                                                    <div className="wc-ticket-sub">{t("account.wallet.redeemTicketHint")}</div>
                                                                </div>
                                                                <span className="wc-ticket-count">{cleanCode.length} / 32</span>
                                                            </div>
                                                            <div className="wc-ticket-code">{cleanCode ? formatGroupedCode(cleanCode) : "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"}</div>
                                                        </div>

                                                        <div className="wc-redeem-box">
                                                            <label htmlFor="wc-redeem-input" className="wc-redeem-label">
                                                                <span>{t("account.wallet.redeemInputLabel")}</span>
                                                                <span className={codeReady ? "is-ready" : "is-muted"}>{codeReady ? `${t("account.wallet.redeemReady")} ✓` : `${cleanCode.length} / 32`}</span>
                                                            </label>
                                                            <div className="wc-redeem-row">
                                                                <input
                                                                    id="wc-redeem-input"
                                                                    type="text"
                                                                    autoComplete="off"
                                                                    spellCheck={false}
                                                                    className={cn("wc-redeem-input", codeReady && "is-ready")}
                                                                    value={formatGroupedCode(cleanCode)}
                                                                    placeholder={t("account.wallet.redeemPlaceholder")}
                                                                    onChange={(event) => setCode(normalizeRedeemCode(event.target.value))}
                                                                    onKeyDown={(event) => {
                                                                        if (event.key === "Enter" && codeReady && !redeeming) void redeem();
                                                                    }}
                                                                />
                                                                <button type="button" className="wc-cta" disabled={!codeReady || redeeming} onClick={() => void redeem()}>
                                                                    {redeeming ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                                                                    {t("account.wallet.redeemSubmit")}
                                                                </button>
                                                            </div>
                                                            <div className="wc-redeem-bar" aria-hidden="true">
                                                                <span style={{ width: `${(cleanCode.length / 32) * 100}%` }} />
                                                            </div>
                                                            {redeemPurchaseUrl ? (
                                                                <div className="wc-redeem-link-row">
                                                                    <span>{t("account.wallet.redeemDescription")}</span>
                                                                    <a className="wc-redeem-link" href={redeemPurchaseUrl} target="_blank" rel="noopener noreferrer">
                                                                        {t("account.wallet.redeemGet")}
                                                                        <ExternalLink size={12} aria-hidden="true" />
                                                                    </a>
                                                                </div>
                                                            ) : null}
                                                        </div>

                                                        <div className="wc-redeem-info-grid">
                                                            <div className="wc-redeem-info">
                                                                <span className="wc-kind-icon" aria-hidden="true">
                                                                    <Crown />
                                                                </span>
                                                                <div>
                                                                    <strong>{t("account.wallet.redeemCardMemberTitle")}</strong>
                                                                    <p>{t("account.wallet.redeemCardMemberDesc")}</p>
                                                                </div>
                                                            </div>
                                                            <div className="wc-redeem-info">
                                                                <span className="wc-kind-icon is-credits" aria-hidden="true">
                                                                    <Coins />
                                                                </span>
                                                                <div>
                                                                    <strong>{t("account.wallet.redeemCardCreditsTitle")}</strong>
                                                                    <p>{t("account.wallet.redeemCardCreditsDesc")}</p>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </>
                                                )}
                                            </motion.div>
                                        </div>
                                    ) : activeSection === "grants" ? (
                                        <div className="wc-scroll">
                                            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: WALLET_EASE }}>
                                                {open ? <CreditGrantsPanel key={userId} ownerId={userId} expiring72Microcredits={expiring72} membershipPeriods={membership.data?.periods} /> : null}
                                            </motion.div>
                                        </div>
                                    ) : (
                                        <div className="wc-billing-wrap">
                                            <div className="wc-billing-bar">
                                                <div className="wc-seg" role="tablist" aria-label={t("account.wallet.navBilling")}>
                                                    {billingSubTabs.map((sub) => {
                                                        const active = activeBillingSub === sub.key;
                                                        return (
                                                            <button key={sub.key} type="button" role="tab" aria-selected={active} className={cn("wc-seg-btn", active && "is-active")} onClick={() => openBillingSub(sub.key)}>
                                                                {active ? <motion.span layoutId="wc-bill-pill" className="wc-seg-pill" transition={WALLET_SPRING} /> : null}
                                                                <span>{sub.label}</span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                                <button
                                                    type="button"
                                                    className="wc-ghost-btn"
                                                    disabled={activeBillingSub === "orders" ? ordersFetching : walletLoading}
                                                    onClick={() => {
                                                        if (activeBillingSub === "orders") {
                                                            void queryClient.refetchQueries({ queryKey: paymentOrdersQueryKey });
                                                            return;
                                                        }
                                                        void reloadWallet(page);
                                                    }}
                                                >
                                                    <RefreshCw className={cn((activeBillingSub === "orders" ? ordersFetching : walletLoading) && "is-spin")} aria-hidden="true" />
                                                    {t("common.refresh")}
                                                </button>
                                            </div>

                                            {activeBillingSub === "orders" ? (
                                                <PaymentOrdersPanel embedded onOpen={(id) => void payment.showOrder(id)} />
                                            ) : (
                                                <div className="wc-billing-panel workspace-wallet-content is-history">
                                                    <div className="workspace-wallet-history-scroll">
                                                        {walletError ? (
                                                            <div className="wc-inline-error">
                                                                <CircleAlert aria-hidden="true" />
                                                                <div>
                                                                    <strong>{t("account.wallet.historyLoadFailed")}</strong>
                                                                    <span>{walletError}</span>
                                                                </div>
                                                                <button type="button" className="wc-ghost-btn" onClick={() => void reloadWallet(page)}>
                                                                    {t("common.retry")}
                                                                </button>
                                                            </div>
                                                        ) : walletLoading && !historyWallet ? (
                                                            <div className="wc-skeleton-pad">
                                                                <Skeleton active paragraph={{ rows: 6 }} />
                                                            </div>
                                                        ) : historyWallet?.entries.length ? (
                                                            <div className="workspace-wallet-ledger">
                                                                {historyWallet.entries.map((entry) => (
                                                                    <WalletHistoryRow key={`${entry.type}:${entry.id}`} entry={entry} />
                                                                ))}
                                                            </div>
                                                        ) : (
                                                            <div className="wc-empty">
                                                                <History aria-hidden="true" />
                                                                <strong>{t(activeBillingSub === "income" ? "account.wallet.incomeEmpty" : "account.wallet.historyEmpty")}</strong>
                                                                <span>{t(activeBillingSub === "income" ? "account.wallet.incomeEmptyHint" : "account.wallet.historyEmptyHint")}</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="workspace-wallet-pagination">
                                                        <span>{t("account.wallet.pageOf", { page, total: totalPages })}</span>
                                                        <button
                                                            type="button"
                                                            disabled={page <= 1 || walletLoading}
                                                            aria-label={t("account.layout.pagination.prev")}
                                                            onClick={() => {
                                                                const next = page - 1;
                                                                setPage(next);
                                                                void reloadWallet(next);
                                                            }}
                                                        >
                                                            <ChevronLeft />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={page >= totalPages || walletLoading}
                                                            aria-label={t("account.layout.pagination.next")}
                                                            onClick={() => {
                                                                const next = page + 1;
                                                                setPage(next);
                                                                void reloadWallet(next);
                                                            }}
                                                        >
                                                            <ChevronRight />
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </main>
                        </div>
                    </LayoutGroup>
                </MotionConfig>
            </AppModal>

            {payment.dialog}
        </>
    );
}
