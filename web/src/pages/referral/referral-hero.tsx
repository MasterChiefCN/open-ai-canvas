import { Button, Input, QRCode } from "antd";
import { Check, Copy, Download, Image as ImageIcon, Maximize2, Share2 } from "lucide-react";
import { useReducedMotion } from "motion/react";
import type { PointerEvent } from "react";
import { useTranslation } from "react-i18next";

import { formatReferralRate } from "@/services/api/referral";

export type ReferralCopiedKey = "link" | "code" | "share" | null;

type ReferralHeroProps = {
    code: string;
    link: string;
    commissionRateBasisPoints: number;
    locale: string;
    copiedKey: ReferralCopiedKey;
    onCopyLink: () => void;
    onCopyCode: () => void;
    onCopyShareText: () => void;
    onDownloadQr: () => void;
    onOpenQrModal: () => void;
    onOpenPosterModal: () => void;
};

const QR_DARK = "#111111";
const QR_LIGHT = "#ffffff";
const INLINE_QR_SIZE = 148;

export function ReferralHero({ code, link, commissionRateBasisPoints, locale, copiedKey, onCopyLink, onCopyCode, onCopyShareText, onDownloadQr, onOpenQrModal, onOpenPosterModal }: ReferralHeroProps) {
    const { t } = useTranslation();
    const reduced = useReducedMotion();
    const rateText = formatReferralRate(commissionRateBasisPoints, locale);
    const linkCopied = copiedKey === "link";
    const codeCopied = copiedKey === "code";
    const shareCopied = copiedKey === "share";

    const handlePassMove = (event: PointerEvent<HTMLDivElement>) => {
        if (reduced || document.documentElement.classList.contains("no-motion")) return;
        const element = event.currentTarget;
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = (event.clientX - rect.left) / rect.width;
        const py = (event.clientY - rect.top) / rect.height;
        element.style.transform = `rotateX(${(0.5 - py) * 7}deg) rotateY(${(px - 0.5) * 9}deg) translateZ(2px)`;
        element.style.setProperty("--px", `${px * 100}%`);
        element.style.setProperty("--py", `${py * 100}%`);
    };

    const handlePassLeave = (event: PointerEvent<HTMLDivElement>) => {
        const element = event.currentTarget;
        element.style.transform = "";
        element.style.setProperty("--px", "80%");
        element.style.setProperty("--py", "16%");
    };

    const steps = [
        { index: 1, title: t("referral.hero.steps.shareTitle"), desc: t("referral.hero.steps.shareDesc") },
        { index: 2, title: t("referral.hero.steps.registerTitle"), desc: t("referral.hero.steps.registerDesc") },
        { index: 3, title: t("referral.hero.steps.rewardTitle"), desc: t("referral.hero.steps.rewardDesc") },
    ];

    return (
        <section className="referral-hero-grid" aria-label={t("referral.hero.region")}>
            <div className="referral-hero-console">
                <div className="referral-hero-main">
                    <div>
                        <div className="referral-rate-label">{t("referral.hero.rateLabel")}</div>
                        <div className="referral-rate-row">
                            <span className="referral-rate-value">{rateText}</span>
                            <span className="referral-rate-hint">{commissionRateBasisPoints === 0 ? t("referral.hero.rateZeroHint") : t("referral.hero.rateHint")}</span>
                        </div>
                    </div>

                    <div className="referral-field">
                        <label htmlFor="referral-link-input" className="referral-field-label">
                            {t("referral.hero.linkLabel")}
                        </label>
                        <div className="referral-link-row">
                            <Input id="referral-link-input" readOnly value={link} aria-label={t("referral.hero.linkLabel")} onFocus={(event) => event.currentTarget.select()} />
                            <Button type="primary" icon={linkCopied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />} onClick={onCopyLink}>
                                {linkCopied ? t("referral.actions.copiedLink") : t("referral.actions.copyLink")}
                            </Button>
                        </div>
                    </div>

                    <div className="referral-quick-row">
                        <div className="referral-code-pill">
                            <span className="referral-code-pill-label">{t("referral.hero.codeLabel")}</span>
                            <span className="referral-code-pill-value">{code}</span>
                            <button type="button" className="referral-code-copy-btn" onClick={onCopyCode}>
                                {codeCopied ? <Check className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />}
                                <span>{codeCopied ? t("referral.actions.copied") : t("referral.actions.copyCode")}</span>
                            </button>
                        </div>
                        <Button icon={shareCopied ? <Check className="size-3.5" aria-hidden /> : <Share2 className="size-3.5" aria-hidden />} onClick={onCopyShareText}>
                            {shareCopied ? t("referral.actions.copiedShareText") : t("referral.actions.copyShareText")}
                        </Button>
                    </div>
                </div>

                <ol className="referral-steps">
                    {steps.map((step) => (
                        <li key={step.index} className="referral-step">
                            <span className="referral-step-index" aria-hidden>
                                {step.index}
                            </span>
                            <div>
                                <div className="referral-step-title">{step.title}</div>
                                <div className="referral-step-desc">{step.desc}</div>
                            </div>
                        </li>
                    ))}
                </ol>
            </div>

            <div className="referral-pass-wrap">
                <div className="referral-pass" onPointerMove={handlePassMove} onPointerLeave={handlePassLeave}>
                    <div className="referral-pass-top">
                        <span className="referral-pass-title">{t("referral.hero.qrTitle")}</span>
                        <button type="button" className="referral-pass-zoom" onClick={onOpenQrModal}>
                            <Maximize2 className="size-3" aria-hidden />
                            <span>{t("referral.actions.zoomQr")}</span>
                        </button>
                    </div>

                    <button type="button" className="referral-qr-trigger" aria-label={t("referral.hero.qrPreviewAria")} onClick={onOpenQrModal}>
                        <QRCode type="canvas" value={link} size={INLINE_QR_SIZE} errorLevel="M" bordered={false} color={QR_DARK} bgColor={QR_LIGHT} />
                    </button>

                    <div className="referral-pass-foot">
                        <div className="referral-pass-hint">{t("referral.hero.qrHint")}</div>
                        <div className="referral-pass-actions">
                            <button type="button" className="referral-pass-btn" onClick={onDownloadQr}>
                                <Download className="size-3.5" aria-hidden />
                                <span>{t("referral.actions.downloadQr")}</span>
                            </button>
                            <button type="button" className="referral-pass-btn" onClick={onOpenPosterModal}>
                                <ImageIcon className="size-3.5" aria-hidden />
                                <span>{t("referral.actions.openPoster")}</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
