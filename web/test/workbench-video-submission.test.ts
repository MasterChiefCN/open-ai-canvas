import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
test("图片与视频工作台上传素材后入库，视频按素材类型提交并兼容历史作品", () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./fixtures/workbench-video-submission.fixture.tsx", import.meta.url))], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", timeout: 30000 });
    expect({ status: result.status, output: result.stdout + result.stderr }).toEqual({ status: 0, output: expect.stringContaining("workbench submission: passed") });
}, 35_000);
