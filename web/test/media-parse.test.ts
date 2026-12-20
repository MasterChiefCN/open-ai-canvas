import { expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { identifyPlatform, matchPlatform, parseCredits, platformIcon, toSRT } from "../src/lib/media-parse";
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
