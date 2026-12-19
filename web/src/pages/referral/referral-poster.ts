import copyToClipboard from "copy-to-clipboard";
import { saveAs } from "file-saver";

export type ReferralExportMode = "poster" | "qr";
export type ReferralPosterTheme = "light" | "dark" | "aurora";

export const REFERRAL_QR_EXPORT_SIZE = 640;
export const REFERRAL_POSTER_WIDTH = 750;
export const REFERRAL_POSTER_HEIGHT = 1040;

export type ReferralPosterOptions = {
    mode: ReferralExportMode;
    theme: ReferralPosterTheme;
    brandName: string;
    studioLabel: string;
    headline: string;
    subtitle: string;
    codeBadge: string;
    footerHint: string;
};

type PosterPalette = {
    bg: readonly string[];
    ink: string;
    muted: string;
    card: string;
    cardBorder: string;
    pillBg: string;
    pillInk: string;
    glow: string;
    accentLine: string;
};

const POSTER_PALETTES: Record<ReferralPosterTheme, PosterPalette> = {
    light: {
        bg: ["#ffffff", "#f2f4fb"],
        ink: "#0f172a",
        muted: "rgba(15, 23, 42, 0.62)",
        card: "#ffffff",
        cardBorder: "rgba(79, 70, 229, 0.14)",
        pillBg: "rgba(79, 70, 229, 0.09)",
        pillInk: "#3730a3",
        glow: "rgba(99, 102, 241, 0.11)",
        accentLine: "#4f46e5",
    },
    dark: {
        bg: ["#161820", "#0b0c11"],
        ink: "#f8fafc",
        muted: "rgba(203, 213, 225, 0.7)",
        card: "#14161f",
        cardBorder: "rgba(255, 255, 255, 0.12)",
        pillBg: "rgba(255, 255, 255, 0.1)",
        pillInk: "#f8fafc",
        glow: "rgba(129, 140, 248, 0.2)",
        accentLine: "#818cf8",
    },
    aurora: {
        bg: ["#241052", "#312e81", "#0e5a6f"],
        ink: "#ffffff",
        muted: "rgba(226, 232, 240, 0.82)",
        card: "rgba(255, 255, 255, 0.1)",
        cardBorder: "rgba(255, 255, 255, 0.24)",
        pillBg: "rgba(255, 255, 255, 0.16)",
        pillInk: "#ffffff",
        glow: "rgba(56, 189, 248, 0.3)",
        accentLine: "#38bdf8",
    },
};

const FONT_SANS = '"Inter Variable", Inter, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';
const FONT_MONO = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export function getReferralExportDimensions(mode: ReferralExportMode) {
    return mode === "qr" ? { width: REFERRAL_QR_EXPORT_SIZE, height: REFERRAL_QR_EXPORT_SIZE } : { width: REFERRAL_POSTER_WIDTH, height: REFERRAL_POSTER_HEIGHT };
}

export function buildReferralExportFilename(prefix: string, code: string) {
    const safePrefix = prefix.trim().replace(/[^a-zA-Z0-9_-]+/g, "-") || "referral";
    const safeCode =
        code
            .trim()
            .replace(/[^a-zA-Z0-9_-]+/g, "")
            .toUpperCase() || "CODE";
    return `${safePrefix}-${safeCode}.png`;
}

export function computeConversionRate(paidCount: number, totalCount: number) {
    if (!Number.isFinite(paidCount) || !Number.isFinite(totalCount) || totalCount <= 0 || paidCount <= 0) return 0;
    return Math.min(100, (paidCount / totalCount) * 100);
}

export function formatConversionRate(paidCount: number, totalCount: number, locale = "zh-CN") {
    const rate = computeConversionRate(paidCount, totalCount);
    return `${rate.toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
    const paragraphs = text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    const lines: string[] = [];
    for (const paragraph of paragraphs) {
        let current = "";
        for (const char of Array.from(paragraph)) {
            const candidate = current + char;
            if (current && ctx.measureText(candidate).width > maxWidth) {
                lines.push(current.trimEnd());
                if (lines.length >= maxLines) return clampLastLine(ctx, lines, maxWidth);
                current = char.trimStart();
            } else {
                current = candidate;
            }
        }
        if (current) {
            lines.push(current.trimEnd());
            if (lines.length >= maxLines) return clampLastLine(ctx, lines, maxWidth);
        }
    }
    return lines;
}

function clampLastLine(ctx: CanvasRenderingContext2D, lines: string[], maxWidth: number): string[] {
    const last = lines[lines.length - 1];
    if (!last || ctx.measureText(last).width <= maxWidth) return lines;
    let trimmed = last;
    while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
        trimmed = trimmed.slice(0, -1);
    }
    return [...lines.slice(0, -1), `${trimmed}…`];
}

/** 将已渲染的高清二维码画布合成为纯二维码或品牌邀请海报（不嵌入任何品牌图标，避免外链 CORS 污染）。 */
export function drawReferralExportCanvas(target: HTMLCanvasElement, qrSource: HTMLCanvasElement, options: ReferralPosterOptions) {
    const ctx = target.getContext("2d");
    if (!ctx) return null;

    const { width, height } = getReferralExportDimensions(options.mode);
    target.width = width;
    target.height = height;

    if (options.mode === "qr") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        const pad = 44;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(qrSource, pad, pad, width - pad * 2, height - pad * 2);
        return { width, height };
    }

    const palette = POSTER_PALETTES[options.theme];
    const grad = ctx.createLinearGradient(0, 0, width, height);
    if (palette.bg.length === 3) {
        grad.addColorStop(0, palette.bg[0]);
        grad.addColorStop(0.55, palette.bg[1]);
        grad.addColorStop(1, palette.bg[2]);
    } else {
        grad.addColorStop(0, palette.bg[0]);
        grad.addColorStop(1, palette.bg[1] ?? palette.bg[0]);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(width * 0.84, height * 0.1, 20, width * 0.84, height * 0.1, 440);
    glow.addColorStop(0, palette.glow);
    glow.addColorStop(1, "transparent");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    const marginX = 64;
    const contentWidth = width - marginX * 2;

    // 顶部纯文字品牌标识与强调短线（不嵌入品牌图标）。
    roundRectPath(ctx, marginX, 72, 36, 4, 2);
    ctx.fillStyle = palette.accentLine;
    ctx.fill();

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = palette.ink;
    ctx.font = `600 32px ${FONT_SANS}`;
    const brandName = options.brandName.trim() || "影策";
    ctx.fillText(brandName, marginX, 92, contentWidth);

    const studioLabel = options.studioLabel.trim();
    if (studioLabel) {
        ctx.fillStyle = palette.muted;
        ctx.font = `500 16px ${FONT_MONO}`;
        ctx.fillText(studioLabel, marginX, 134, contentWidth);
    }

    // 主标语与副标题。
    ctx.fillStyle = palette.ink;
    ctx.font = `600 42px ${FONT_SANS}`;
    const headlineLines = wrapTextLines(ctx, options.headline || brandName, contentWidth, 2);
    let cursorY = studioLabel ? 192 : 172;
    for (const line of headlineLines) {
        ctx.fillText(line, marginX, cursorY);
        cursorY += 58;
    }

    const subtitle = options.subtitle.trim();
    if (subtitle) {
        ctx.fillStyle = palette.muted;
        ctx.font = `400 21px ${FONT_SANS}`;
        const subLines = wrapTextLines(ctx, subtitle, contentWidth, 2);
        cursorY += 10;
        for (const line of subLines) {
            ctx.fillText(line, marginX, cursorY);
            cursorY += 32;
        }
    }

    // 中部二维码展示卡。
    const cardY = 392;
    const cardH = 510;
    roundRectPath(ctx, marginX, cardY, contentWidth, cardH, 32);
    ctx.fillStyle = palette.card;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.cardBorder;
    ctx.stroke();

    const qrSize = 340;
    const qrFramePad = 24;
    const qrX = (width - qrSize) / 2;
    const qrY = cardY + 56;
    roundRectPath(ctx, qrX - qrFramePad, qrY - qrFramePad, qrSize + qrFramePad * 2, qrSize + qrFramePad * 2, 24);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrSource, qrX, qrY, qrSize, qrSize);
    ctx.imageSmoothingEnabled = true;

    // 底部邀请码胶囊。
    ctx.font = `600 22px ${FONT_MONO}`;
    const pillText = options.codeBadge.trim();
    const pillWidth = Math.min(contentWidth - 64, Math.max(240, ctx.measureText(pillText).width + 64));
    const pillX = (width - pillWidth) / 2;
    const pillY = cardY + 436;
    roundRectPath(ctx, pillX, pillY, pillWidth, 48, 24);
    ctx.fillStyle = palette.pillBg;
    ctx.fill();
    ctx.fillStyle = palette.pillInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(pillText, width / 2, pillY + 24);

    // 底部扫码提示。
    ctx.fillStyle = palette.muted;
    ctx.font = `400 20px ${FONT_SANS}`;
    const footerLines = wrapTextLines(ctx, options.footerHint, contentWidth, 2);
    let footerY = footerLines.length > 1 ? 954 : 968;
    for (const line of footerLines) {
        ctx.fillText(line, width / 2, footerY);
        footerY += 28;
    }

    return { width, height };
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
    return new Promise((resolve) => {
        try {
            canvas.toBlob((blob) => resolve(blob), "image/png");
        } catch {
            resolve(null);
        }
    });
}

export async function downloadCanvasPng(canvas: HTMLCanvasElement, filename: string): Promise<boolean> {
    const blob = await canvasToPngBlob(canvas);
    if (!blob) return false;
    saveAs(blob, filename);
    return true;
}

export async function copyCanvasImage(canvas: HTMLCanvasElement): Promise<"copied" | "unsupported" | "failed"> {
    if (typeof navigator === "undefined" || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
        return "unsupported";
    }
    const blob = await canvasToPngBlob(canvas);
    if (!blob) return "failed";
    try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        return "copied";
    } catch {
        return "failed";
    }
}

export async function copyTextWithFallback(value: string): Promise<boolean> {
    if (!value) return false;
    try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(value);
            return true;
        }
    } catch {
        // 非 HTTPS 自部署或受限上下文下回退到 copy-to-clipboard。
    }
    return copyToClipboard(value);
}
