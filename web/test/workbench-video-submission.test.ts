import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
test("图片和视频工作台可换一批模板，视频提交和报价共用模型规格", () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./fixtures/workbench-video-submission.fixture.tsx", import.meta.url))], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", timeout: 30000 });
    expect({ status: result.status, output: result.stdout + result.stderr }).toEqual({ status: 0, output: expect.stringContaining("workbench submission: passed") });
});
