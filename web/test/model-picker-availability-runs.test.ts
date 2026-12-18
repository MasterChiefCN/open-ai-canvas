import { expect, test } from "bun:test";

async function pickerSources() {
    const [component, styles] = await Promise.all([Bun.file(new URL("../src/components/model-picker.tsx", import.meta.url)).text(), Bun.file(new URL("../src/styles/shared/model-picker.css", import.meta.url)).text()]);
    return { component, styles };
}

test("健康度主行采用极简圆点与百分比，10 点状态条与 7 天趋势保留在悬停详情卡内", async () => {
    const { component, styles } = await pickerSources();

    expect(component).toContain("model-picker-availability-dot");
    expect(component).toContain("if (!showAvailability || !availability || rate === null) return null;");
    expect(component).toContain("<ModelRecentHealthTrack availability={availability} inPopover />");
    expect(component).toContain("model-picker-availability-trend");
    expect(component).not.toContain("groupAvailability");

    expect(styles).toContain(".model-picker-availability-dot");
    expect(styles).toContain(".model-picker-availability.is-degraded .model-picker-availability-dot");
    expect(styles).toContain(".model-picker-availability.is-unhealthy .model-picker-availability-dot");
    expect(styles).toContain(".model-picker-availability-track.in-popover");
    expect(styles).toContain(".model-picker-availability-pill.is-success");
    expect(styles).toContain(".model-picker-availability-pill.is-failed");
    expect(styles).toContain(".model-picker-availability-pill.is-empty");
});
