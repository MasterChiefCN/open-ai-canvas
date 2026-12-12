import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("智能编导两种路径分别写稿、恢复并向视频工作台带入商品图", () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./fixtures/director-flow.fixture.tsx", import.meta.url))], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", timeout: 30000 });
    expect({ status: result.status, output: result.stdout + result.stderr }).toEqual({ status: 0, output: expect.stringContaining("director flow passed") });
}, 35000);
