import { test } from "bun:test";
import { resolve } from "node:path";

test("游客与登录用户共用首页入口，受限操作保留登录目标", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/guest-home.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 25000 });
    if (result.exitCode !== 0) throw new Error(new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr));
}, 30000);
