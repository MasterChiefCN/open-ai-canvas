import { expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { identifyPlatform, matchPlatform, parseCredits, platformCategory, platformIcon, splitPlatformTracks, toSRT } from "../src/lib/media-parse";
import type { ParsePlatform } from "../src/services/api/media-parse";
const catalog: ParsePlatform[] = JSON.parse(readFileSync(new URL("../../backend/internal/mediaparse/platforms.json", import.meta.url), "utf8"));
test("every supported platform has its own local icon and all share domains resolve", () => {
    expect(catalog).toHaveLength(50);
    const icons = new Set<string>();
    for (const p of catalog) {
        const icon = platformIcon(p.id);
        expect(statSync(new URL("../public" + icon, import.meta.url)).size).toBeGreaterThan(200);
        icons.add(icon);
        for (const domain of p.domains) expect(identifyPlatform("分享 https://" + domain + "/example?a=2。", catalog).platform?.id).toBe(p.id);
    }
    expect(icons.size).toBe(catalog.length);
});
test("share instructions, aliases and invalid links", () => {
    expect(identifyPlatform("海边日记发布了一篇笔记「照片」 http://xhslink.com/a/demoPhotos", catalog).platform?.id).toBe("xiaohongshu");
    for (const bad of ["", "http://v.douyin.com.evil.test", "https://person@v.douyin.com/", "https://v.douyin.com/a https://xhslink.com/1"]) expect(identifyPlatform(bad, catalog).problem).toBeTruthy();
    expect(catalog.filter((p) => matchPlatform(p, "b站")).map((p) => p.id)).toEqual(["bilibili"]);
    expect(parseCredits(100000)).toBe("0.1");
    expect(parseCredits(1)).toBe("0.000001");
});
test("SRT output preserves hours, milliseconds and line breaks", () => {
    expect(toSRT([{ start: 0.64, end: 3661.251, text: "你好" }])).toBe("1\r\n00:00:00,640 --> 01:01:01,251\r\n你好\r\n");
});
test("platform categorization and dual-track marquee splitting preserve all 50 platforms", () => {
    expect(platformCategory("jimeng")).toBe("ai");
    expect(platformCategory("bilibili")).toBe("video");
    expect(platformCategory("netease")).toBe("audio");
    expect(platformCategory("jianying")).toBe("tools");
    expect(platformCategory("douyin")).toBe("social");

    const enriched = catalog.map((p) => ({ ...p, featured: ["douyin", "xiaohongshu", "bilibili", "jimeng"].includes(p.id) }));
    const [row1, row2] = splitPlatformTracks(enriched);
    expect(row1.length + row2.length).toBe(catalog.length);
    expect(Math.abs(row1.length - row2.length)).toBeLessThanOrEqual(1);
    expect(row1[0]?.featured).toBe(true);
    expect(row2[0]?.featured).toBe(true);
    expect(new Set([...row1, ...row2].map((p) => p.id)).size).toBe(catalog.length);
});
test("media-parse page removes disclaimer, duplicate credits and shortcut hint while enabling dual-track marquee", () => {
    const pageSource = readFileSync(new URL("../src/pages/workbench/media-parse-page.tsx", import.meta.url), "utf8");
    expect(pageSource).not.toContain("请仅解析自己发布或已获授权的公开内容");
    expect(pageSource).not.toContain("不占用资产空间");
    expect(pageSource).not.toContain("通用积分");
    expect(pageSource).not.toContain("⌘↵");
    expect(pageSource).toContain("mp-marquee-track");
    expect(pageSource).toContain("is-reverse");
    expect(pageSource).toContain("PlatformDirectoryModal");
});
