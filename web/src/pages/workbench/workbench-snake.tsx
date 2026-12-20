import { Apple, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronUp, Gamepad2, Pause, Play, Trophy } from "lucide-react";
import { useEffect, useId, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { COLUMNS, MOVES, newGame, ROWS, snakeReducer, type Direction, type SnakeGame } from "./waiting-snake";

const controls = [
    ["ArrowLeft", "向左", ArrowLeft],
    ["ArrowUp", "向上", ArrowUp],
    ["ArrowDown", "向下", ArrowDown],
    ["ArrowRight", "向右", ArrowRight],
] as const;

function SnakeBoard({ game }: { game: SnakeGame }) {
    const tiles = useId();
    const [headX, headY] = game.body[0];
    const [dx, dy] = MOVES[game.heading];
    // 穿过边界时断开路径，避免在棋盘中间画出一条横线。
    const path = game.body
        .map(([x, y], index) => {
            const prev = game.body[index - 1];
            const linked = prev && Math.abs(x - prev[0]) + Math.abs(y - prev[1]) === 1;
            return (linked ? "L" : "M") + x + " " + y;
        })
        .join(" ");

    return (
        <svg className="wb-snake-art" viewBox={`-0.65 -0.65 ${COLUMNS + 0.3} ${ROWS + 0.3}`} aria-hidden="true">
            <defs>
                <pattern id={tiles} patternUnits="userSpaceOnUse" x="-.5" y="-.5" width="2" height="2">
                    <rect width="2" height="2" fill="#dbf2c0" />
                    <path d="M0 0h1v1H0zM1 1h1v1H1z" fill="#d2edb5" />
                </pattern>
            </defs>
            <rect x="-1" y="-1" width={COLUMNS + 1} height={ROWS + 1} fill={`url(#${tiles})`} />
            <path d="M1 1l.1 .15m.12 0 .1-.24M12 1l.1 .15m.12 0 .1-.24M2 7l.1 .15m.12 0 .1-.24M14 7l.1 .15m.12 0 .1-.24M8 8l.1 .15m.12 0 .1-.24M7 1l.1 .15m.12 0 .1-.24" stroke="#aad88e" strokeWidth=".08" strokeLinecap="round" />
            {[
                [0.5, 7],
                [3, 6.4],
                [10, 0.8],
                [15, 8],
                [14.5, 4.7],
                [2.5, 0.3],
            ].map(([x, y]) => (
                <g key={x} transform={`translate(${x} ${y})`}>
                    <path d="M-.14 0H.14M0-.14V.14" stroke="#fffdea" strokeWidth=".19" strokeLinecap="round" />
                    <circle r=".1" fill="#ffbf34" />
                </g>
            ))}
            {game.food && (
                <g transform={`translate(${game.food[0]} ${game.food[1]})`}>
                    <ellipse cy=".48" rx=".42" ry=".1" fill="#38622429" />
                    <path d="M0-.2l-.08-.4" stroke="#74402a" strokeWidth=".09" />
                    <path d="M0-.38Q.1-.72 .45-.58Q.37-.28 0-.38" fill="#299240" />
                    <path d="M0-.3C-.65-.6-.62 .3-.24 .48Q-.14 .54 0 .48C.45 .69 .72-.25 .32-.34Q.15-.39 0-.3" fill="#ff493b" />
                    <path d="M-.3 0q0-.1.12-.16" stroke="#ffceb0" strokeWidth=".09" strokeLinecap="round" />
                </g>
            )}
            {game.phase === "ready" && <path d="M10.35 3h1.5" stroke="#82c675" strokeWidth=".15" strokeDasharray=".01 .69" strokeLinecap="round" />}
            <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                <path d={path} stroke="#108454" strokeWidth=".85" />
                <path d={path} transform="translate(0 -.045)" stroke="#22b570" strokeWidth=".75" />
            </g>
            {game.body.slice(1).map(([x, y]) => (
                <circle key={x + y * COLUMNS} cx={x} cy={y - 0.08} r=".116" fill="#79df8c" />
            ))}
            <g transform={`translate(${headX} ${headY}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})`}>
                <circle r=".56" fill="#23b372" stroke="#0b7851" strokeWidth=".06" />
                {[-0.3, 0.3].map((y) => (
                    <g key={y}>
                        <circle cx=".09" cy={y} r=".216" fill="#fcffef" />
                        <circle cx=".15" cy={y} r=".135" fill="#16333a" />
                        <circle cx=".18" cy={y - 0.05} r=".046" fill="#fff" />
                    </g>
                ))}
            </g>
        </svg>
    );
}

export function WorkbenchSnake() {
    const [game, dispatch] = useReducer(snakeReducer, 0, newGame);
    const [collapsed, setCollapsed] = useState(false);
    const container = useRef<HTMLDivElement>(null);
    const swipe = useRef<{ id: number; x: number; y: number } | null>(null);
    const running = game.phase === "playing";
    const paused = game.phase === "paused";
    const ready = game.phase === "ready";

    useEffect(() => {
        if (!running) return;
        const timer = window.setInterval(() => dispatch({ type: "tick", random: Math.random() }), 275);
        const pause = () => dispatch({ type: "pause" });
        const handleVisibility = () => {
            if (document.hidden) pause();
        };
        document.addEventListener("visibilitychange", handleVisibility);
        window.addEventListener("blur", pause);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", handleVisibility);
            window.removeEventListener("blur", pause);
            swipe.current = null;
        };
    }, [running]);

    function play() {
        container.current?.focus({ preventScroll: true });
        setCollapsed(false);
        dispatch({ type: "play" });
    }

    function steer(direction: Direction) {
        if (ready) play();
        dispatch({ type: "turn", direction });
    }

    function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.code === "Space" && event.target === container.current) {
            event.preventDefault();
            if (!event.repeat) {
                if (running) dispatch({ type: "pause" });
                else play();
            }
        } else if (running && Object.hasOwn(MOVES, event.key)) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) steer(event.key as Direction);
        }
    }

    function onSwipe(event: PointerEvent<HTMLDivElement>) {
        const start = swipe.current;
        if (!start || start.id !== event.pointerId) return;
        const dx = event.clientX - start.x,
            dy = event.clientY - start.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 14) return;
        steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "ArrowRight" : "ArrowLeft") : dy > 0 ? "ArrowDown" : "ArrowUp");
        swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }

    return (
        <div
            className="wb-snake"
            role="group"
            aria-label="贪吃蛇"
            ref={container}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) dispatch({ type: "pause" });
            }}
        >
            {collapsed ? (
                <button type="button" className="wb-chip" onClick={play}>
                    <Gamepad2 size={16} />
                    {paused ? "继续玩贪吃蛇" : "玩一局贪吃蛇"}
                </button>
            ) : (
                <>
                    <div className="wb-snake-toolbar">
                        <strong>贪吃蛇</strong>
                        <span aria-label={`吃到 ${game.score} 个苹果`}>
                            <Apple size={16} fill="currentColor" />
                            {game.score}
                        </span>
                        <span aria-label={`最高分 ${game.best}`}>
                            <Trophy size={16} />
                            {game.best}
                        </span>
                        {running && (
                            <button type="button" onClick={() => dispatch({ type: "pause" })}>
                                <Pause size={14} />
                                暂停
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => {
                                dispatch({ type: "pause" });
                                setCollapsed(true);
                            }}
                        >
                            收起
                            <ChevronUp size={14} />
                        </button>
                    </div>
                    <div
                        className="wb-snake-field"
                        data-running={running}
                        onPointerDown={(event) => {
                            if (!running || !event.isPrimary) return;
                            event.preventDefault();
                            container.current?.focus({ preventScroll: true });
                            event.currentTarget.setPointerCapture(event.pointerId);
                            swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
                        }}
                        onPointerMove={onSwipe}
                        onLostPointerCapture={() => {
                            swipe.current = null;
                        }}
                    >
                        <SnakeBoard game={game} />
                        {!running && (
                            <div className="wb-snake-overlay" data-ready={ready}>
                                {!ready && <strong role="status">{paused ? "已暂停" : game.phase === "won" ? "吃完所有苹果啦！" : `吃到了 ${game.score} 个苹果`}</strong>}
                                <button type="button" onClick={play}>
                                    <Play size={14} fill="currentColor" />
                                    {ready ? "开始游戏" : paused ? "继续游戏" : "再玩一局"}
                                </button>
                            </div>
                        )}
                    </div>
                    <div className="wb-snake-controls">
                        <span>按方向键或在画面上滑动</span>
                        <div>
                            {controls.map(([key, label, Icon]) => (
                                <button key={key} type="button" disabled={!running && !ready} aria-label={label} onClick={() => steer(key)}>
                                    <Icon size={20} />
                                </button>
                            ))}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
