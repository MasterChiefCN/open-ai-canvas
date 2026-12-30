// 创作页空态：横幅、推荐提示词与精选作品。

import { useAppearanceStore } from "@/stores/use-appearance-store";
import type { CreationMode } from "./creation-assets";
import { ArrowUp, ArrowUpRight, ChevronDown, Clapperboard, FileText, Image as ImageIcon, Blocks, Bookmark } from "lucide-react";
import { Button } from "antd";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { WorkspaceEntryLink } from "@/components/auth/auth-login-link";
import { curatedInspirations, inspirationSourceOf, inspirationSources } from "@/lib/inspirations/catalog";
import { workspacePath } from "@/lib/workspace-routes";
import { useUserStore } from "@/stores/use-user-store";
import { modeLabels } from "./creation-types";
import { useTranslation } from "react-i18next";
import { translate } from "@/i18n";

export const creationEmptyBannerFrames = [
    {
        src: "/short-drama-styles/cyberpunk-neon.jpg",
        get caption() {
            return translate("create.empty.frameNeon");
        },
    },
    {
        src: "/short-drama-styles/suspense-noir.jpg",
        get caption() {
            return translate("create.empty.frameAlley");
        },
    },
    {
        src: "/short-drama-styles/retro-hong-kong.jpg",
        get caption() {
            return translate("create.empty.frameRooftop");
        },
    },
];

export function CreationEmptyBanner() {
    const { t } = useTranslation();
    const brandName = useAppearanceStore((state) => state.appearance.brandName);
    return (
        <div className="creation-empty-art" aria-hidden="true">
            {creationEmptyBannerFrames.map((frame, index) => (
                <figure key={frame.caption} className={`creation-empty-art-frame ${index === 1 ? "is-main" : index === 0 ? "is-back" : "is-front"}`}>
                    <img src={frame.src} alt="" />
                    <span>{frame.caption}</span>
                </figure>
            ))}
            <span className="creation-empty-art-caption">
                <span>{brandName}</span>
                {t("create.empty.bannerTagline")}
            </span>
        </div>
    );
}

export const creationEmptySuggestions: Array<{ mode: CreationMode; icon: typeof Clapperboard; title: string; hint: string; prompt: string; openLibrary?: boolean }> = [
    {
        mode: "video",
        icon: Clapperboard,
        get title() {
            return translate("create.empty.suggest.firstShotTitle");
        },
        get hint() {
            return translate("create.empty.suggest.firstShotHint");
        },
        prompt: "雨夜天台，镜头缓缓推近霓虹灯牌下的主角，她回眸看向镜头，强对比电影感布光",
    },
    {
        mode: "image",
        icon: ImageIcon,
        get title() {
            return translate("create.empty.suggest.referenceTitle");
        },
        get hint() {
            return translate("create.empty.suggest.referenceHint");
        },
        prompt: "",
        openLibrary: true,
    },
    {
        mode: "text",
        icon: FileText,
        get title() {
            return translate("create.empty.suggest.storyTitle");
        },
        get hint() {
            return translate("create.empty.suggest.storyHint");
        },
        prompt: "帮我续写一个短剧故事，先聊聊剧情走向：",
    },
    {
        mode: "video",
        icon: Blocks,
        get title() {
            return translate("create.empty.suggest.skillTitle");
        },
        get hint() {
            return translate("create.empty.suggest.skillHint");
        },
        prompt: "调用分镜技能，帮我规划这个镜头的拍摄方案：",
    },
];

const studioCards = [
    { id: "image", to: "/toolbox/image", feature: "imageWorkbenchEnabled", label: "nav.sidebar.toolboxImage" },
    { id: "video", to: "/toolbox/video", feature: "videoWorkbenchEnabled", label: "nav.sidebar.toolboxVideo" },
    { id: "canvas", to: "/canvas", feature: null, label: "create.empty.studios.canvasLabel" },
] as const;

function CanvasStudioStage() {
    return (
        <span className="creation-studio-stage is-canvas" aria-hidden="true">
            <svg viewBox="0 0 320 180" preserveAspectRatio="none" className="creation-studio-wires">
                <path d="M 103 52 C 140 52, 142 90, 174 90" className="creation-studio-wire" />
                <path d="M 103 128 C 140 128, 142 90, 174 90" className="creation-studio-wire" />
                <path d="M 103 52 C 140 52, 142 90, 174 90" className="creation-studio-wire-pulse" />
                <path d="M 103 128 C 140 128, 142 90, 174 90" className="creation-studio-wire-pulse is-delayed" />
                <circle cx="103" cy="52" r="3" className="creation-studio-wire-port" />
                <circle cx="103" cy="128" r="3" className="creation-studio-wire-port" />
                <circle cx="174" cy="90" r="3.2" className="creation-studio-wire-port" />
            </svg>
            <span className="creation-studio-node is-product">
                <img src="/images/create/canvas-product.jpg" width={360} height={270} alt="" loading="eager" />
            </span>
            <span className="creation-studio-node is-scene">
                <img src="/images/create/canvas-scene.jpg" width={360} height={270} alt="" loading="eager" />
            </span>
            <span className="creation-studio-node is-result">
                <img src="/images/create/canvas-result.jpg" width={480} height={360} alt="" loading="eager" />
            </span>
        </span>
    );
}

function ImageStudioStage() {
    const boxRef = useRef<HTMLSpanElement>(null);

    const updateWipe = (event: PointerEvent<HTMLSpanElement>) => {
        const box = boxRef.current;
        if (!box) return;
        const rect = box.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = Math.max(6, Math.min(94, ((event.clientX - rect.left) / rect.width) * 100));
        box.style.setProperty("--studio-wipe-x", `${pct.toFixed(1)}%`);
    };

    const handleEnter = (event: PointerEvent<HTMLSpanElement>) => {
        boxRef.current?.classList.remove("is-auto");
        updateWipe(event);
    };

    const handleLeave = () => {
        const box = boxRef.current;
        if (!box) return;
        box.style.removeProperty("--studio-wipe-x");
        box.classList.add("is-auto");
    };

    return (
        <span ref={boxRef} className="creation-studio-stage is-image is-auto" aria-hidden="true" onPointerEnter={handleEnter} onPointerMove={updateWipe} onPointerLeave={handleLeave}>
            <img src="/images/create/image-before.jpg" width={768} height={432} alt="" className="creation-studio-wipe-img" loading="eager" />
            <span className="creation-studio-wipe-after">
                <img src="/images/create/image-after.jpg" width={768} height={432} alt="" className="creation-studio-wipe-img" loading="eager" />
            </span>
            <span className="creation-studio-wipe-line">
                <span className="creation-studio-wipe-knob">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5.5 5 3 8l2.5 3M10.5 5 13 8l-2.5 3" />
                    </svg>
                </span>
            </span>
        </span>
    );
}

function VideoStudioStage() {
    const videoRef = useRef<HTMLVideoElement>(null);

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        const reduced = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        if (reduced) {
            video.pause();
            return;
        }
        const playback = video.play?.();
        if (playback && typeof playback.catch === "function") {
            void playback.catch(() => undefined);
        }
    }, []);

    return (
        <span className="creation-studio-stage is-video" aria-hidden="true">
            <video ref={videoRef} className="creation-studio-video" src="/images/create/video-watch.mp4" autoPlay muted loop playsInline preload="metadata" />
        </span>
    );
}

export function CreationStudioNav() {
    const { t } = useTranslation();
    const features = useUserStore((state) => state.features);
    const visibleCards = studioCards.filter((card) => !card.feature || features[card.feature]);

    const handleCardPointerMove = (event: PointerEvent<HTMLAnchorElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        event.currentTarget.style.setProperty("--studio-spot-x", `${(((event.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
        event.currentTarget.style.setProperty("--studio-spot-y", `${(((event.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
    };

    return (
        <nav className="creation-studio-nav" data-count={visibleCards.length} aria-label={t("create.empty.suggestLabel")}>
            {visibleCards.map((card) => (
                <WorkspaceEntryLink key={card.id} to={workspacePath(card.to)} className="creation-studio-card" data-studio={card.id} aria-label={t(card.label)} onPointerMove={handleCardPointerMove}>
                    {card.id === "canvas" ? <CanvasStudioStage /> : card.id === "image" ? <ImageStudioStage /> : <VideoStudioStage />}
                    <div className="creation-studio-card-footer">
                        <div className="creation-studio-card-copy">
                            <h2>{t(card.label)}</h2>
                            <p>{t(`create.empty.studios.${card.id}`)}</p>
                        </div>
                        <span className="creation-studio-card-arrow" aria-hidden="true">
                            <ArrowUpRight />
                        </span>
                    </div>
                </WorkspaceEntryLink>
            ))}
        </nav>
    );
}

export function CreationFeaturedWorks({ onStartPrompt }: { onStartPrompt: (mode: CreationMode, prompt: string) => void }) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<"all" | CreationMode>("all");
    const [limit, setLimit] = useState(12);
    const filtered = curatedInspirations.filter((item) => filter === "all" || item.mode === filter);
    // 只列出真正用到的外部来源；原创条目不写来源声明。
    const declaredSources = Array.from(new Set(curatedInspirations.map((item) => item.sourceId ?? "original")))
        .map((id) => inspirationSources[id])
        .filter((source) => source.notice);
    return (
        <section className="creation-featured-works" aria-labelledby="creation-featured-title">
            <div className="creation-featured-heading">
                <div>
                    <h2 id="creation-featured-title">{t("create.empty.featuredTitle")}</h2>
                </div>
                <p>{t("create.empty.featuredSummary", { count: curatedInspirations.length })}</p>
            </div>
            <div className="creation-inspiration-filters" role="group" aria-label={t("create.empty.filterLabel")}>
                {(["all", "video", "image", "text"] as const).map((value) => (
                    <button
                        key={value}
                        type="button"
                        aria-pressed={filter === value}
                        onClick={() => {
                            setFilter(value);
                            setLimit(12);
                        }}
                    >
                        {value === "all" ? t("create.empty.allInspirations") : modeLabels[value]}
                        <span>{curatedInspirations.filter((item) => value === "all" || item.mode === value).length}</span>
                    </button>
                ))}
            </div>
            <div className="creation-featured-layout">
                {filtered.slice(0, limit).map((item, index) => (
                    <button key={item.title} type="button" className={`product-collection-card creation-featured-card ${index === 0 ? "is-featured-hero" : ""}`} onClick={() => onStartPrompt(item.mode, item.prompt)}>
                        <span className="creation-featured-media">
                            <img src={item.image} alt="" loading="lazy" />
                            <span className="creation-inspiration-overlay">
                                <ArrowUp />
                                {t("create.inspiration.useIdea")}
                            </span>
                        </span>
                        <span className="creation-featured-copy">
                            <strong>{item.title}</strong>
                            <span>{item.description}</span>
                            <em>
                                <Bookmark />
                                {inspirationSourceOf(item).label} · {modeLabels[item.mode]}
                            </em>
                        </span>
                    </button>
                ))}
            </div>
            <footer className="creation-inspiration-footer">
                {limit < filtered.length ? (
                    <Button onClick={() => setLimit((count) => count + 12)}>
                        {t("create.empty.showMore")}
                        <ChevronDown />
                    </Button>
                ) : (
                    <span>{t("create.empty.allShown", { count: filtered.length })}</span>
                )}
                <details>
                    <summary>{t("create.empty.sourcesSummary")}</summary>
                    {declaredSources.map((source) => (
                        <div key={source.name ?? source.label}>
                            <p>{source.notice}</p>
                            {source.repository ? (
                                <a href={source.repository} target="_blank" rel="noreferrer">
                                    {source.name} · {source.license}
                                </a>
                            ) : null}
                        </div>
                    ))}
                </details>
            </footer>
        </section>
    );
}
