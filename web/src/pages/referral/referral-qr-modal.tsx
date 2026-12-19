import { Button } from "antd";
import { Copy, Download, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { SegmentedControl } from "@/components/ui/base/segmented-control";
import { AppModal } from "@/components/ui/product/app-modal/app-modal";
import { brandStudioLabel, useAppearanceStore } from "@/stores/use-appearance-store";

import { buildReferralExportFilename, copyCanvasImage, downloadCanvasPng, drawReferralExportCanvas, getReferralExportDimensions, type ReferralExportMode, type ReferralPosterTheme } from "./referral-poster";

type ReferralQrModalProps = {
    open: boolean;
    mode: ReferralExportMode;
    code: string;
    link: string;
    getQrCanvas: () => HTMLCanvasElement | null;
    onModeChange: (mode: ReferralExportMode) => void;
    onClose: () => void;
    onCopyShareText: () => void;
    onNotify: (kind: "success" | "warning" | "error", text: string) => void;
};

const POSTER_THEMES: Array<{ value: ReferralPosterTheme; labelKey: string; swatchClass: string }> = [
    { value: "light", labelKey: "referral.modal.themeLight", swatchClass: "is-light" },
    { value: "dark", labelKey: "referral.modal.themeDark", swatchClass: "is-dark" },
    { value: "aurora", labelKey: "referral.modal.themeAurora", swatchClass: "is-aurora" },
];

export function ReferralQrModal({ open, mode, code, link, getQrCanvas, onModeChange, onClose, onCopyShareText, onNotify }: ReferralQrModalProps) {
    const { t, i18n } = useTranslation();
    const appearance = useAppearanceStore((state) => state.appearance);
    const [theme, setTheme] = useState<ReferralPosterTheme>("aurora");
    const [ready, setReady] = useState(false);
    const [copyingImage, setCopyingImage] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const dimensions = getReferralExportDimensions(mode);
    const posterOptions = useMemo(() => {
        const brandName = appearance.brandName;
        return {
            mode,
            theme,
            brandName,
            studioLabel: brandStudioLabel(appearance),
            headline: appearance.authHeroTitle,
            subtitle: appearance.seoDescription || t("referral.poster.defaultSubtitle", { brand: brandName }),
            codeBadge: t("referral.poster.codeBadge", { code }),
            footerHint: t("referral.poster.footerHint"),
        };
    }, [appearance, code, i18n.language, mode, t, theme]);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        let rafId = 0;
        let attempts = 0;

        const paint = () => {
            if (cancelled) return;
            const target = canvasRef.current;
            const source = getQrCanvas();
            if (!target || !source || source.width === 0) {
                attempts += 1;
                if (attempts < 12) rafId = window.requestAnimationFrame(paint);
                return;
            }
            const drawn = drawReferralExportCanvas(target, source, posterOptions);
            setReady(Boolean(drawn));
        };

        setReady(false);
        rafId = window.requestAnimationFrame(paint);
        return () => {
            cancelled = true;
            window.cancelAnimationFrame(rafId);
        };
    }, [getQrCanvas, link, open, posterOptions]);

    const handleDownload = async () => {
        const canvas = canvasRef.current;
        if (!canvas || !ready) return;
        setDownloading(true);
        try {
            const prefix = mode === "qr" ? t("referral.poster.qrFilePrefix") : t("referral.poster.posterFilePrefix");
            const filename = buildReferralExportFilename(prefix, code);
            const ok = await downloadCanvasPng(canvas, filename);
            onNotify(ok ? "success" : "error", ok ? t("referral.feedback.exportedFile", { filename }) : t("referral.feedback.exportFailed"));
        } finally {
            setDownloading(false);
        }
    };

    const handleCopyImage = async () => {
        const canvas = canvasRef.current;
        if (!canvas || !ready) return;
        setCopyingImage(true);
        try {
            const result = await copyCanvasImage(canvas);
            if (result === "copied") onNotify("success", t("referral.feedback.copiedImage"));
            else if (result === "unsupported") onNotify("warning", t("referral.feedback.copyImageUnsupported"));
            else onNotify("error", t("referral.feedback.copyImageFailed"));
        } finally {
            setCopyingImage(false);
        }
    };

    return (
        <AppModal flush open={open} rootClassName="referral-qr-modal" footer={null} closable={false} centered width={760} onCancel={onClose}>
            <div className="referral-modal-grid">
                <div className="referral-modal-stage">
                    <canvas ref={canvasRef} className="referral-modal-canvas" role="img" aria-label={mode === "qr" ? t("referral.modal.qrAlt") : t("referral.modal.posterAlt")} />
                    <span className="referral-modal-meta">{ready ? t("referral.modal.metaSize", dimensions) : t("referral.modal.rendering")}</span>
                </div>

                <div className="referral-modal-panel">
                    <div className="referral-modal-top">
                        <div className="referral-modal-head">
                            <div>
                                <h3 className="referral-modal-title">{t("referral.modal.title")}</h3>
                                <p className="referral-modal-subtitle">{t("referral.modal.subtitle")}</p>
                            </div>
                            <button type="button" className="referral-modal-close" aria-label={t("referral.actions.close")} onClick={onClose}>
                                <X className="size-4" aria-hidden />
                            </button>
                        </div>

                        <div className="referral-modal-group">
                            <span className="referral-modal-group-label">{t("referral.modal.modeLabel")}</span>
                            <SegmentedControl<ReferralExportMode>
                                block
                                size="sm"
                                ariaLabel={t("referral.modal.modeLabel")}
                                value={mode}
                                options={[
                                    { value: "poster", label: t("referral.modal.modePoster") },
                                    { value: "qr", label: t("referral.modal.modeQr") },
                                ]}
                                onChange={onModeChange}
                            />
                        </div>

                        {mode === "poster" ? (
                            <div className="referral-modal-group">
                                <span className="referral-modal-group-label">{t("referral.modal.themeLabel")}</span>
                                <div className="referral-theme-grid">
                                    {POSTER_THEMES.map((item) => (
                                        <button key={item.value} type="button" className="referral-theme-option" aria-pressed={theme === item.value} onClick={() => setTheme(item.value)}>
                                            <span className={`referral-theme-swatch ${item.swatchClass}`} aria-hidden />
                                            <span>{t(item.labelKey)}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : null}

                        <div className="referral-modal-summary">
                            <div className="referral-modal-summary-row">
                                <span>{t("referral.modal.codeLabel")}</span>
                                <span className="referral-modal-summary-code">{code}</span>
                            </div>
                            <div className="referral-modal-summary-link" title={link}>
                                {link}
                            </div>
                        </div>
                    </div>

                    <div className="referral-modal-actions">
                        <Button type="primary" icon={<Download className="size-3.5" aria-hidden />} disabled={!ready} loading={downloading} onClick={() => void handleDownload()}>
                            {t("referral.actions.downloadPng")}
                        </Button>
                        <Button icon={<Copy className="size-3.5" aria-hidden />} disabled={!ready} loading={copyingImage} onClick={() => void handleCopyImage()}>
                            {t("referral.actions.copyImage")}
                        </Button>
                        <Button type="text" onClick={onCopyShareText}>
                            {t("referral.actions.copyShareWithLink")}
                        </Button>
                    </div>
                </div>
            </div>
        </AppModal>
    );
}
