import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

import { formatCredits } from "@/constant/credits";
import { formatPaymentAmount } from "@/services/api/payments";

export const WALLET_SPRING = { type: "spring", stiffness: 420, damping: 34, mass: 0.9 } as const;
export const WALLET_EASE = [0.22, 1, 0.36, 1] as const;

export function AnimatedCreditNumber({ value }: { value: number | null }) {
    const reduced = useReducedMotion();
    const [display, setDisplay] = useState<number>(value ?? 0);
    const prevRef = useRef<number | null>(value);

    useEffect(() => {
        if (value === null || !Number.isFinite(value)) {
            prevRef.current = null;
            return;
        }
        const from = prevRef.current;
        prevRef.current = value;
        if (reduced || from === null || Math.abs(from - value) < 1) {
            setDisplay(value);
            return;
        }
        const controls = animate(from, value, {
            duration: 0.62,
            ease: WALLET_EASE,
            onUpdate: (latest) => setDisplay(Math.round(latest)),
            onComplete: () => setDisplay(value),
        });
        return () => controls.stop();
    }, [reduced, value]);

    if (value === null) return <>--</>;
    return <>{formatCredits(display, 2)}</>;
}

export function AnimatedAmount({ amountFen, currency }: { amountFen: number; currency: string }) {
    const reduced = useReducedMotion();
    const [display, setDisplay] = useState<number>(amountFen);
    const prevRef = useRef<{ amountFen: number; currency: string }>({ amountFen, currency });

    useEffect(() => {
        const prev = prevRef.current;
        prevRef.current = { amountFen, currency };
        if (reduced || prev.currency !== currency || prev.amountFen === amountFen) {
            setDisplay(amountFen);
            return;
        }
        const controls = animate(prev.amountFen, amountFen, {
            duration: 0.3,
            ease: WALLET_EASE,
            onUpdate: (latest) => setDisplay(Math.round(latest)),
            onComplete: () => setDisplay(amountFen),
        });
        return () => controls.stop();
    }, [amountFen, currency, reduced]);

    return <>{formatPaymentAmount(display, currency)}</>;
}

export function updateSpotlight(event: PointerEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
}

export function HeroAssetPass({ children }: { children: ReactNode }) {
    const reduced = useReducedMotion();

    const handleMove = (event: PointerEvent<HTMLDivElement>) => {
        if (reduced) return;
        const el = event.currentTarget;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = (event.clientX - rect.left) / rect.width;
        const py = (event.clientY - rect.top) / rect.height;
        el.style.transform = `rotateX(${(0.5 - py) * 9}deg) rotateY(${(px - 0.5) * 11}deg) translateZ(4px)`;
        el.style.setProperty("--px", `${px * 100}%`);
        el.style.setProperty("--py", `${py * 100}%`);
    };

    const handleLeave = (event: PointerEvent<HTMLDivElement>) => {
        const el = event.currentTarget;
        el.style.transform = "";
        el.style.setProperty("--px", "80%");
        el.style.setProperty("--py", "18%");
    };

    return (
        <div className="wc-pass-wrap">
            <div className="wc-pass" onPointerMove={handleMove} onPointerLeave={handleLeave}>
                <div className="wc-pass-mesh" aria-hidden="true" />
                <div className="wc-pass-sheen" aria-hidden="true" />
                <div className="wc-pass-body">{children}</div>
            </div>
        </div>
    );
}

/** 核销成功时在弹窗内触发一次轻量礼花粒子；尊重减弱动态效果。 */
export function launchWalletConfetti(canvas: HTMLCanvasElement | null, mode: "membership" | "credits") {
    if (!canvas || typeof window === "undefined") return () => {};
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return () => {};
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return () => {};
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return () => {};
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colors = mode === "membership" ? ["#6366f1", "#a855f7", "#38bdf8", "#34d399", "#fbbf24"] : ["#f59e0b", "#fbbf24", "#fb923c", "#34d399", "#fde68a"];
    const originX = rect.width * 0.62;
    const originY = rect.height * 0.42;
    const particles = Array.from({ length: 44 }, () => {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2.6 + Math.random() * 6.4;
        return {
            x: originX,
            y: originY,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 3.2,
            size: 4 + Math.random() * 5,
            rot: Math.random() * Math.PI,
            vrot: (Math.random() - 0.5) * 0.24,
            color: colors[Math.floor(Math.random() * colors.length)]!,
            life: 1,
        };
    });

    let rafId = 0;
    const tick = () => {
        ctx.clearRect(0, 0, rect.width, rect.height);
        let alive = false;
        for (const p of particles) {
            if (p.life <= 0) continue;
            alive = true;
            p.x += p.vx;
            p.y += p.vy;
            p.vy += 0.16;
            p.vx *= 0.985;
            p.rot += p.vrot;
            p.life -= 0.018;
            ctx.save();
            ctx.globalAlpha = Math.max(0, p.life);
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.fillStyle = p.color;
            ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size * 0.55);
            ctx.restore();
        }
        if (alive) rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
        window.cancelAnimationFrame(rafId);
        ctx.clearRect(0, 0, rect.width, rect.height);
    };
}
