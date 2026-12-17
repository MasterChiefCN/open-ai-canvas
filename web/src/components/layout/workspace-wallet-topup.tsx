import { Button, Skeleton } from "antd";
import { ArrowRight, Check, CircleAlert, Clock, Coins, Crown, FolderOpen, Gift, HardDrive, Loader2, ShieldCheck } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";

import { AnimatedAmount, updateSpotlight, WALLET_EASE } from "@/components/layout/workspace-wallet-motion";
import { PaymentBrandIcon } from "@/components/payment-brand-icons";
import { MembershipSchedule } from "@/components/payment/membership";
import { formatCredits } from "@/constant/credits";
import { currentLocale, translate } from "@/i18n";
import { accountStorageMeter, accountStorageStateMessage, formatStorageCapacity, formatStorageDate, formatStorageDuration } from "@/lib/account-storage-usage";
import { expiryLabel } from "@/lib/credit-expiry";
import { estimatePaymentCharge, type PaymentOption } from "@/lib/payment-options";
import { paymentOrderGrantLabel } from "@/lib/payment-order-grant";
import { cn } from "@/lib/utils";
import type { MembershipPeriod, MembershipStatus } from "@/services/api/membership";
import { formatPaymentAmount, type TopupProduct, type TopupProductKind } from "@/services/api/payments";
import type { AccountFileStorageUsage } from "@/services/api/resources";
import { storageGrantActive, type UserStorageGrant } from "@/services/api/storage-grants";

import "./workspace-wallet-topup.css";

export type TopupCategory = "all" | TopupProductKind;

/** 文案保存为 account.wallet.topup.kinds 下的键前缀，渲染时翻译。 */
const KIND_META: Record<TopupProductKind, { key: string; icon: typeof Coins }> = {
    credits: { key: "account.wallet.topup.kinds.credits", icon: Coins },
    storage: { key: "account.wallet.topup.kinds.storage", icon: HardDrive },
    membership: { key: "membership", icon: Crown },
};

const SALE_TIME_FORMAT: Intl.DateTimeFormatOptions = { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" };

function productAvailability(product: TopupProduct) {
    if (product.saleStatus === "upcoming") return translate("account.wallet.topup.startsAt", { time: product.saleStartAt ? new Date(product.saleStartAt).toLocaleString(currentLocale(), SALE_TIME_FORMAT) : translate("account.wallet.topup.tbd") });
    if (product.saleStatus === "ended") return translate("account.wallet.topup.ended");
    if (product.saleStatus === "sold_out") return translate("account.wallet.topup.soldOut");
    if (product.saleStrategy === "inventory") return translate("account.wallet.topup.stockRemaining", { count: product.stockRemaining ?? 0 });
    if (product.saleStrategy === "periodic") return translate("account.wallet.topup.periodicLimit", { days: product.periodDays, limit: product.periodPurchaseLimit });
    if (product.saleStrategy === "timed" && product.saleEndAt) return translate("account.wallet.topup.endsAt", { time: new Date(product.saleEndAt).toLocaleString(currentLocale(), SALE_TIME_FORMAT) });
    return "";
}

/** 选中商品的权益摘要，结算栏与卡片共用。 */
export function topupProductValue(product: TopupProduct) {
    if (product.kind === "membership") {
        if (product.creditsMicrocredits > 0) return paymentOrderGrantLabel({ ...product, productKind: product.kind, creditExpiry: product.effectiveExpiry });
        return [translate("membership.duration", { days: product.membershipDays }), translate("membership.access", { group: product.membershipGroupName || product.membershipGroup })].join(" · ");
    }
    return product.kind === "storage" ? `+${formatStorageCapacity(product.storageBytes)}` : paymentOrderGrantLabel({ ...product, productKind: product.kind, creditExpiry: product.effectiveExpiry });
}

function ProductCard({ product, selected, layout, storageTotalBytes, onSelect }: { product: TopupProduct; selected: boolean; layout: "hero" | "grid"; storageTotalBytes: number; onSelect: () => void }) {
    const { t } = useTranslation();
    const Icon = KIND_META[product.kind].icon;
    const availability = productAvailability(product);
    const kindTone = product.kind === "storage" ? "is-storage" : "is-credits";
    const storageAfterLabel = product.kind === "storage" && storageTotalBytes > 0 ? t("account.wallet.storageAfterExpand", { total: formatStorageCapacity(storageTotalBytes + product.storageBytes) }) : "";

    if (layout === "hero") {
        return (
            <button
                type="button"
                className={cn("wc-spot-card wc-pack-hero", kindTone, selected && "is-selected")}
                aria-pressed={selected}
                disabled={!product.canPurchase}
                title={product.description ? `${product.name}：${product.description}` : product.name}
                onPointerMove={updateSpotlight}
                onClick={onSelect}
            >
                <span className="wc-pack-hero-left">
                    <span className={cn("wc-kind-icon is-lg", kindTone)} aria-hidden="true">
                        <Icon />
                    </span>
                    <span className="wc-pack-hero-meta">
                        <span className="wc-pack-hero-title">
                            <strong>{product.kind === "storage" ? `${topupProductValue(product)} ${product.name}` : topupProductValue(product)}</strong>
                            {product.kind === "credits" ? <span className={cn("wc-pill", kindTone)}>{product.name}</span> : null}
                            {product.kind === "storage" ? <span className={cn("wc-pill", kindTone)}>{formatStorageDuration(product.storageDurationDays)}</span> : null}
                            {availability ? <span className={cn("wc-pill", product.canPurchase && kindTone)}>{availability}</span> : null}
                        </span>
                        {product.description ? <span className="wc-pack-hero-desc">{product.description}</span> : null}
                    </span>
                </span>
                <span className="wc-pack-hero-right">
                    <span className="wc-pack-hero-price">
                        <b>{formatPaymentAmount(product.amountFen, product.currency)}</b>
                        {storageAfterLabel ? <small>{storageAfterLabel}</small> : null}
                    </span>
                    <span className="wc-check" aria-hidden="true">
                        <Check />
                    </span>
                </span>
            </button>
        );
    }

    return (
        <button
            type="button"
            className={cn("wc-spot-card wc-pack-tile", kindTone, selected && "is-selected")}
            aria-pressed={selected}
            disabled={!product.canPurchase}
            title={product.description ? `${product.name}：${product.description}` : product.name}
            onPointerMove={updateSpotlight}
            onClick={onSelect}
        >
            <span className="wc-pack-tile-head">
                <span className="wc-pack-tile-name">{product.name}</span>
                <span className="wc-check" aria-hidden="true">
                    <Check />
                </span>
            </span>
            <span className="wc-pack-tile-value">{product.kind === "credits" ? t("account.wallet.topup.creditsValue", { amount: formatCredits(product.creditsMicrocredits, 6) }) : topupProductValue(product)}</span>
            <span className="wc-pack-tile-foot">
                <span className="wc-pack-tile-chips">
                    {product.kind === "credits" ? <span className="wc-pill">{expiryLabel(product.effectiveExpiry)}</span> : null}
                    {product.kind === "storage" ? <span className={cn("wc-pill", kindTone)}>{formatStorageDuration(product.storageDurationDays)}</span> : null}
                    {availability ? <span className="wc-pill">{availability}</span> : null}
                </span>
                <span className="wc-pack-tile-price">{formatPaymentAmount(product.amountFen, product.currency)}</span>
            </span>
        </button>
    );
}

function MembershipCard({ product, selected, isCurrent, onSelect }: { product: TopupProduct; selected: boolean; isCurrent: boolean; onSelect: () => void }) {
    const { t } = useTranslation();
    const availability = productAvailability(product);
    return (
        <button
            type="button"
            className={cn("wc-spot-card wallet-membership-card", isCurrent && "is-featured", selected && "is-selected")}
            data-plan={product.membershipMonths}
            aria-pressed={selected}
            disabled={!product.canPurchase}
            onPointerMove={updateSpotlight}
            onClick={onSelect}
        >
            <span className="wc-plan-head">
                <span className="wc-plan-title-wrap">
                    <span className="wc-plan-title-row">
                        <strong>{product.name}</strong>
                        {isCurrent ? <span className="wc-pill is-accent">{t("account.wallet.currentPlan")}</span> : null}
                        {availability ? <span className="wc-pill">{availability}</span> : null}
                    </span>
                    {product.description ? <span className="wc-plan-desc">{product.description}</span> : null}
                </span>
                <span className="wc-check" aria-hidden="true">
                    <Check />
                </span>
            </span>

            <span className="wc-plan-price">
                <b>{formatPaymentAmount(product.amountFen, product.currency)}</b>
                <span>/ {t("membership.months", { n: product.membershipMonths })}</span>
            </span>

            <span className="wc-plan-benefits">
                <span>
                    <ShieldCheck aria-hidden="true" />
                    {t("membership.access", { group: product.membershipGroupName || product.membershipGroup })}
                </span>
                {product.creditsMicrocredits > 0 ? (
                    <span>
                        <Gift aria-hidden="true" />
                        {t("membership.monthly", { credits: formatCredits(product.creditsMicrocredits, 6) })}
                    </span>
                ) : null}
                <span>
                    <Clock className="is-muted" aria-hidden="true" />
                    {expiryLabel(product.effectiveExpiry)}
                </span>
            </span>
        </button>
    );
}

function TopupGroup({
    kind,
    products,
    selectedProductId,
    activePeriod,
    storageTotalBytes,
    onSelectProduct,
    belowCards,
    children,
}: {
    kind: TopupProductKind;
    products: TopupProduct[];
    selectedProductId: string;
    activePeriod?: MembershipPeriod;
    storageTotalBytes: number;
    onSelectProduct: (id: string) => void;
    belowCards?: ReactNode;
    children?: ReactNode;
}) {
    const { t } = useTranslation();
    const meta = KIND_META[kind];
    const Icon = meta.icon;
    const description = t(`${meta.key}.description`);
    const single = products.length === 1;
    const kindTone = kind === "credits" ? "is-credits" : kind === "storage" ? "is-storage" : "";

    return (
        <section className="wc-group" data-topup-kind={kind} aria-labelledby={`wallet-topup-group-${kind}`}>
            <header className="wc-group-head">
                <div className="wc-group-head-left">
                    <span className={cn("wc-kind-icon", kindTone)} aria-hidden="true">
                        <Icon />
                    </span>
                    <h3 id={`wallet-topup-group-${kind}`}>{t(`${meta.key}.group`)}</h3>
                    <p title={description}>{description}</p>
                </div>
            </header>
            {children}
            {products.length ? (
                kind === "membership" ? (
                    <div className="wc-plan-grid">
                        {products.map((product) => (
                            <MembershipCard
                                key={product.id}
                                product={product}
                                selected={selectedProductId === product.id}
                                isCurrent={Boolean(activePeriod && activePeriod.productName === product.name && activePeriod.membershipGroup === product.membershipGroup)}
                                onSelect={() => onSelectProduct(product.id)}
                            />
                        ))}
                    </div>
                ) : (
                    <div className={single ? "wc-pack-single" : "wc-pack-grid"}>
                        {products.map((product) => (
                            <ProductCard key={product.id} product={product} selected={selectedProductId === product.id} layout={single ? "hero" : "grid"} storageTotalBytes={storageTotalBytes} onSelect={() => onSelectProduct(product.id)} />
                        ))}
                    </div>
                )
            ) : (
                <div className="wc-group-empty">{t(`${meta.key}.empty`)}</div>
            )}
            {belowCards}
        </section>
    );
}

function StorageSummary({ usage, grants, selectedAddBytes, onCleanAssets }: { usage?: AccountFileStorageUsage; grants: UserStorageGrant[]; selectedAddBytes: number; onCleanAssets: () => void }) {
    const { t } = useTranslation();
    const meter = accountStorageMeter(usage);
    const stateMessage = accountStorageStateMessage(meter);
    const activeGrants = grants.filter((grant) => storageGrantActive(grant));
    const totalBytes = usage?.totalBytes || 0;
    const usedBytes = usage?.usedBytes || 0;
    const visiblePercent = usedBytes > 0 ? Math.max(2.5, meter.percent) : 0;
    const previewPercent = selectedAddBytes > 0 && totalBytes > 0 ? Math.min(55, (selectedAddBytes / (totalBytes + selectedAddBytes)) * 100) : 0;

    return (
        <div className="wc-storage-meter">
            <div className="wc-storage-meter-row">
                <span>
                    <Trans i18nKey="account.wallet.topup.used" values={{ used: usage ? meter.usedLabel : "--", total: usage ? meter.totalLabel : "--" }} components={{ b: <b /> }} />
                    {selectedAddBytes > 0 && totalBytes > 0 ? <span className="wc-storage-meter-arrow"> → {formatStorageCapacity(totalBytes + selectedAddBytes)}</span> : null}
                </span>
                <span>{meter.purchasedLabel ? t("account.wallet.topup.basePurchased", { base: meter.baseLabel, purchased: meter.purchasedLabel }) : t("account.wallet.topup.base", { size: meter.baseLabel })}</span>
            </div>

            <div className={cn("wc-storage-track", meter.tone !== "ok" && `is-${meter.tone}`)} role="progressbar" aria-label={t("account.layout.storage.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(meter.percent)}>
                <span className={cn("wc-storage-fill", visiblePercent >= 99 && "is-full")} style={{ width: `${visiblePercent}%` }} />
                {previewPercent > 0 ? <span className="wc-storage-preview" style={{ width: `${previewPercent}%` }} aria-hidden="true" /> : null}
            </div>

            {stateMessage ? (
                <div className={cn("wc-storage-alert", meter.state === "read_only" && "is-read-only")} role="status">
                    <CircleAlert aria-hidden="true" />
                    <span>{stateMessage}</span>
                    <Button size="small" icon={<FolderOpen />} onClick={onCleanAssets}>
                        {t("account.layout.storageNotice.cleanUp")}
                    </Button>
                </div>
            ) : null}

            {activeGrants.length ? (
                <ul className="wc-storage-grants" aria-label={t("account.wallet.topup.activeGrants")}>
                    {activeGrants.slice(0, 4).map((grant) => (
                        <li key={grant.id} title={grant.productName || (grant.source === "admin" ? t("account.wallet.topup.grantAdmin") : t("account.wallet.topup.grantDefault"))}>
                            +{formatStorageCapacity(grant.bytes)} · {grant.expiresAt ? t("account.wallet.topup.expiresAt", { date: formatStorageDate(grant.expiresAt) }) : t("account.wallet.topup.permanent")}
                        </li>
                    ))}
                    {activeGrants.length > 4 ? <li>{t("account.wallet.topup.moreGrants", { count: activeGrants.length - 4 })}</li> : null}
                </ul>
            ) : null}
        </div>
    );
}

export function WalletTopupPanel({
    loading,
    products,
    paymentOptions,
    usdCnyRate,
    activeCategory = "all",
    focusKind,
    focusToken,
    selectedProduct,
    onSelectProduct,
    selectedOptionKey,
    onSelectOption,
    creating,
    onPay,
    onGoRedeem,
    creditsEnabled = true,
    storageUsage,
    storageGrants,
    membership,
    membershipError,
    onCleanAssets,
}: {
    loading: boolean;
    products: TopupProduct[];
    /** 渠道展开后的支付入口，易支付等聚合渠道的每种支付方式各一个。 */
    paymentOptions: PaymentOption[];
    /** 1 USD 兑换的 CNY，用于预估跨币种渠道的实付金额。 */
    usdCnyRate?: string;
    activeCategory?: TopupCategory;
    /** 从容量入口进入时滚动到对应分组；focusToken 变化时重新定位。 */
    focusKind?: TopupProductKind;
    focusToken?: number;
    selectedProduct?: TopupProduct;
    onSelectProduct: (id: string) => void;
    selectedOptionKey: string;
    onSelectOption: (key: string) => void;
    creating: boolean;
    onPay: () => void;
    onGoRedeem?: () => void;
    creditsEnabled?: boolean;
    storageUsage?: AccountFileStorageUsage;
    storageGrants: UserStorageGrant[];
    membership?: MembershipStatus;
    membershipError?: string;
    onCleanAssets: () => void;
}) {
    const { t } = useTranslation();
    const groupsRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (loading) return;
        const container = groupsRef.current;
        if (!container) return;
        if (!focusKind || activeCategory !== "all") {
            container.scrollTo?.({ top: 0, behavior: "auto" });
            return;
        }
        const target = container.querySelector<HTMLElement>(`[data-topup-kind="${focusKind}"]`);
        if (!target) return;
        const top = target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
        const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
        container.scrollTo?.({ top, behavior });
    }, [activeCategory, focusKind, focusToken, loading]);

    if (loading) {
        return (
            <div className="wc-topup">
                <div className="wc-scroll">
                    <div className="wc-skeleton-pad">
                        <Skeleton active paragraph={{ rows: 7 }} />
                    </div>
                </div>
            </div>
        );
    }

    const byKind: Record<TopupProductKind, TopupProduct[]> = {
        membership: creditsEnabled ? products.filter((item) => item.kind === "membership") : [],
        credits: creditsEnabled ? products.filter((item) => item.kind === "credits") : [],
        storage: products.filter((item) => item.kind === "storage"),
    };
    const availableKinds = (["membership", "credits", "storage"] as const).filter((kind) => byKind[kind].length || kind === "storage" || (kind === "membership" && creditsEnabled && (membership?.periods.length || membershipError)));
    const visibleKinds = activeCategory !== "all" && availableKinds.includes(activeCategory) ? [activeCategory] : availableKinds;

    const now = Date.now();
    const activePeriod = membership?.periods.find((p) => Date.parse(p.startsAt) <= now && Date.parse(p.endsAt) > now);
    const selectedKind = selectedProduct ? KIND_META[selectedProduct.kind] : null;
    const SelectedIcon = selectedKind?.icon;
    const selectedKindTone = selectedProduct?.kind === "credits" ? "is-credits" : selectedProduct?.kind === "storage" ? "is-storage" : "";
    const selectedOption = paymentOptions.find((option) => option.key === selectedOptionKey);
    const chargeFor = (option: PaymentOption) => (selectedProduct ? estimatePaymentCharge(selectedProduct.amountFen, selectedProduct.currency, option.settlementCurrency, usdCnyRate) : null);
    const selectedCharge = selectedOption ? chargeFor(selectedOption) : null;
    const showConvertedCharge = Boolean(selectedProduct && selectedCharge && selectedCharge.currency !== selectedProduct.currency);
    const selectedOptionPayable = Boolean(selectedOption && (!selectedProduct || selectedCharge));
    const hasProviders = paymentOptions.length > 0;
    const showRedeemFallback = !hasProviders && creditsEnabled && Boolean(onGoRedeem);
    const payDisabled = creating || !selectedProduct || !selectedProduct.canPurchase || !selectedOptionPayable || (selectedProduct.kind === "membership" && (!membership?.salesEnabled || !!membershipError));

    return (
        <div className="wc-topup">
            <div ref={groupsRef} className="wc-scroll">
                <motion.div key={activeCategory} className="wc-topup-groups" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: WALLET_EASE }}>
                    {visibleKinds.map((kind) => (
                        <TopupGroup
                            key={kind}
                            kind={kind}
                            products={byKind[kind]}
                            selectedProductId={selectedProduct?.id || ""}
                            activePeriod={activePeriod}
                            storageTotalBytes={storageUsage?.totalBytes || 0}
                            onSelectProduct={onSelectProduct}
                            belowCards={kind === "membership" && (membershipError ? <p role="alert">{membershipError}</p> : membership && <MembershipSchedule state={membership} selected={selectedProduct} />)}
                        >
                            {kind === "storage" ? <StorageSummary usage={storageUsage} grants={storageGrants} selectedAddBytes={selectedProduct?.kind === "storage" ? selectedProduct.storageBytes : 0} onCleanAssets={onCleanAssets} /> : null}
                        </TopupGroup>
                    ))}
                </motion.div>
            </div>

            {products.length ? (
                <footer className="wc-dock">
                    <div className="wc-dock-summary">
                        {selectedProduct && SelectedIcon ? (
                            <>
                                <span className={cn("wc-kind-icon is-md", selectedKindTone)} aria-hidden="true">
                                    <SelectedIcon />
                                </span>
                                <span className="wc-dock-text">
                                    <span className="wc-dock-title-row">
                                        <strong>{selectedProduct.name}</strong>
                                        <span className="wc-dock-price">
                                            <AnimatedAmount amountFen={selectedProduct.amountFen} currency={selectedProduct.currency} />
                                        </span>
                                        {showConvertedCharge && selectedCharge ? (
                                            <span className="wc-dock-converted" title={t("account.wallet.topup.convertedTitle", { rate: usdCnyRate })}>
                                                {t("account.wallet.topup.convertedAmount", { amount: formatPaymentAmount(selectedCharge.amountFen, selectedCharge.currency) })}
                                            </span>
                                        ) : null}
                                    </span>
                                    <small>
                                        {topupProductValue(selectedProduct)}
                                        {selectedProduct.kind === "storage" ? ` · ${formatStorageDuration(selectedProduct.storageDurationDays)}` : ""}
                                    </small>
                                </span>
                            </>
                        ) : (
                            <span className="wc-dock-hint">{t("account.wallet.topup.selectPlan")}</span>
                        )}
                    </div>

                    <div className="wc-dock-actions">
                        {hasProviders ? (
                            <>
                                <div className="wc-providers" role="radiogroup" aria-label={t("account.wallet.topup.paymentMethod")}>
                                    {paymentOptions.map((option) => {
                                        const unavailable = Boolean(selectedProduct && !chargeFor(option));
                                        const isSelected = selectedOptionKey === option.key;
                                        return (
                                            <button
                                                key={option.key}
                                                type="button"
                                                role="radio"
                                                aria-checked={isSelected}
                                                className={cn("wc-provider-btn", isSelected && "is-selected")}
                                                disabled={unavailable}
                                                title={unavailable ? t("account.wallet.topup.currencyUnsupported", { settlement: option.settlementCurrency, currency: selectedProduct?.currency }) : option.name}
                                                onClick={() => onSelectOption(option.key)}
                                            >
                                                <PaymentBrandIcon providerId={option.providerId} icon={option.icon} compact />
                                                {option.name}
                                            </button>
                                        );
                                    })}
                                </div>
                                <button type="button" className="wc-cta" disabled={payDisabled} onClick={onPay}>
                                    {creating ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                                    {t("account.wallet.topup.payNow")}
                                    <ArrowRight aria-hidden="true" />
                                </button>
                            </>
                        ) : (
                            <>
                                <span className="wc-dock-hint" title={t("account.wallet.topup.noProvider")}>
                                    {t("account.wallet.redeemNoProviderShort")}
                                </span>
                                {showRedeemFallback ? (
                                    <button type="button" className="wc-cta" onClick={onGoRedeem}>
                                        {t("account.wallet.redeemActivate")}
                                        <ArrowRight aria-hidden="true" />
                                    </button>
                                ) : (
                                    <button type="button" className="wc-cta" disabled>
                                        {t("account.wallet.topup.payNow")}
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                </footer>
            ) : (
                <footer className="wc-dock">
                    <div className="wc-dock-summary">
                        <span className="wc-kind-icon is-md" aria-hidden="true">
                            <CircleAlert />
                        </span>
                        <span className="wc-dock-text">
                            <span className="wc-dock-title-row">
                                <strong>{t("account.wallet.topup.unavailableTitle")}</strong>
                            </span>
                            <small>{t("account.wallet.topup.unavailableDescription")}</small>
                        </span>
                    </div>
                    {creditsEnabled && onGoRedeem ? (
                        <button type="button" className="wc-cta" onClick={onGoRedeem}>
                            {t("account.wallet.redeemActivate")}
                            <ArrowRight aria-hidden="true" />
                        </button>
                    ) : null}
                </footer>
            )}
        </div>
    );
}
