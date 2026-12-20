import { expect, test } from "bun:test";
import { COLUMNS, ROWS, newGame, snakeReducer, type SnakeGame } from "../src/pages/workbench/waiting-snake";

const tick = (game: SnakeGame) => snakeReducer(game, { type: "tick", random: 0 });
const play = (game = newGame()) => snakeReducer(game, { type: "play" });

test("开局含头共三格，吃完第一颗苹果后竖直穿墙一圈仍可继续", () => {
    let game = play();
    expect(game.body).toHaveLength(3);
    for (let i = 0; i < 4; i++) game = tick(game);
    expect(game.score).toBe(1);
    expect(game.body).toHaveLength(4);
    const head = game.body[0];
    game = snakeReducer(game, { type: "turn", direction: "ArrowDown" });
    for (let i = 0; i < ROWS; i++) game = tick(game);
    expect(game.body[0]).toEqual(head);
    expect(game.phase).toBe("playing");
});

test("只在游戏运行时移动，吃苹果后增长、计分并避开身体放置苹果", () => {
    const ready = newGame();
    expect(tick(ready)).toBe(ready);
    const game = play();
    const next = tick({ ...game, food: [10, 3] });
    expect(next.body.length).toBe(game.body.length + 1);
    expect(next.score).toBe(1);
    expect(next.body).not.toContainEqual(next.food);
    const paused = snakeReducer(next, { type: "pause" });
    expect(tick(paused)).toBe(paused);
    expect(play(paused)).toEqual(next);
});

test("穿墙后继续前进，允许尾巴移开，不能直接掉头", () => {
    const game = play();
    expect(snakeReducer(game, { type: "turn", direction: "ArrowLeft" })).toBe(game);
    const next = tick({
        ...game,
        body: [
            [COLUMNS - 1, 0],
            [COLUMNS - 2, 0],
        ],
    });
    expect(next.body[0]).toEqual([0, 0]);
    const intoTail = tick({
        ...game,
        body: [
            [1, 0],
            [1, 1],
            [2, 1],
            [2, 0],
        ],
    });
    expect(intoTail.phase).toBe("playing");
});

test("连续转向按顺序执行，撞到自己可以重玩并保留本次等待的最高分", () => {
    const grown: SnakeGame = {
        ...play(),
        body: [
            [9, 3],
            [8, 3],
            [7, 3],
            [6, 3],
            [5, 3],
        ],
        score: 2,
        best: 3,
    };
    const down = snakeReducer(grown, { type: "turn", direction: "ArrowDown" });
    const left = snakeReducer(down, { type: "turn", direction: "ArrowLeft" });
    const moved = tick(tick(left));
    expect(moved.body[0]).toEqual([8, 4]);
    const over = tick(snakeReducer(moved, { type: "turn", direction: "ArrowUp" }));
    expect(over.phase).toBe("over");
    expect(play(over)).toEqual(play(newGame(3)));
});
