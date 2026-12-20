export const COLUMNS = 17;
export const ROWS = 10;
export const MOVES = {
    ArrowLeft: [-1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowRight: [1, 0],
} as const;

export type Direction = keyof typeof MOVES;
export type Point = readonly [number, number];
export type SnakeGame = {
    body: Point[];
    food: Point | null;
    heading: Direction;
    turns: Direction[];
    phase: "ready" | "playing" | "paused" | "over" | "won";
    score: number;
    best: number;
};

export function newGame(best = 0): SnakeGame {
    return {
        body: [
            [9, 3],
            [8, 3],
            [7, 3],
        ],
        food: [13, 3],
        heading: "ArrowRight",
        turns: [],
        phase: "ready",
        score: 0,
        best,
    };
}

function placeApple(body: Point[], random: number): Point | null {
    const taken = new Set(body.map(([x, y]) => y * COLUMNS + x));
    const free = Array.from({ length: COLUMNS * ROWS }, (_, index) => index).filter((index) => !taken.has(index));
    if (!free.length) return null;
    const cell = free[Math.floor(random * free.length)];
    return [cell % COLUMNS, Math.floor(cell / COLUMNS)];
}

type SnakeAction = { type: "play" } | { type: "pause" } | { type: "turn"; direction: Direction } | { type: "tick"; random: number };

export function snakeReducer(game: SnakeGame, action: SnakeAction): SnakeGame {
    if (action.type === "play") {
        if (game.phase === "playing") return game;
        return { ...(game.phase === "paused" ? game : newGame(game.best)), phase: "playing" };
    }
    if (game.phase !== "playing") return game;
    if (action.type === "pause") return { ...game, turns: [], phase: "paused" };
    if (action.type === "turn") {
        // 缓存两次连续转弯，按实际执行顺序阻止原地掉头。
        const previous = game.turns.at(-1) ?? game.heading;
        if (game.turns.length >= 2 || Math.abs(MOVES[previous][0]) === Math.abs(MOVES[action.direction][0])) return game;
        return { ...game, turns: [...game.turns, action.direction] };
    }

    const [heading = game.heading, ...turns] = game.turns;
    const [dx, dy] = MOVES[heading];
    const [headX, headY] = game.body[0];
    const x = (headX + dx + COLUMNS) % COLUMNS;
    const y = (headY + dy + ROWS) % ROWS;
    const eating = game.food?.[0] === x && game.food[1] === y;
    const tail = eating ? game.body : game.body.slice(0, -1);
    if (tail.some(([a, b]) => a === x && b === y)) return { ...game, phase: "over" };

    const body: Point[] = [[x, y], ...tail];
    const score = game.score + Number(eating);
    const food = eating ? placeApple(body, action.random) : game.food;
    return { body, heading, turns, food, score, best: Math.max(game.best, score), phase: food ? "playing" : "won" };
}
