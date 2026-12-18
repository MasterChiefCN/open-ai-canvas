import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelLabel, ModelPicker } from "../src/components/model-picker";
import { canvasThemes } from "../src/lib/canvas-theme";
import { defaultModelCapabilityConfig } from "../src/lib/model-capabilities";
import { requestCreditCost } from "../src/lib/model-pricing";
import type { ModelRequirements } from "../src/lib/model-selection";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot } from "../src/stores/use-config-store";

function fixture() {
    const channel = createModelChannel({
        id: "comfy",
        name: "Comfy",
        scope: "system",
        models: ["h3-multi"],
        modelCosts: [
            {
                model: "h3-multi",
                displayName: "MiniMax H3",
                channelLabel: "多图一致性",
                capability: "video",
                pricePolicy: "channel",
                billingMode: "per_second",
                unitPriceMicrocredits: 100_000,
                logicalPriceTiers: [480, 720].map((resolution, index) => ({
                    selector: { vquality: resolution + "p", videoSeconds: "6" },
                    resolution: resolution + "p",
                    videoSeconds: 6,
                    billingMode: "per_second",
                    unitPriceMicrocredits: (index + 1) * 100_000,
                    inputTokenPriceMicrocredits: 0,
                    outputTokenPriceMicrocredits: 0,
                    cachedTokenPriceMicrocredits: 0,
                })),
            },
        ],
    });
    return normalizeConfigSnapshot({ config: { ...defaultConfig, channels: [channel], model: "comfy::h3-multi", videoModel: "comfy::h3-multi" } }).config;
}

const requirements: ModelRequirements = { capability: "video", videoSeconds: "5", options: { vquality: "1080p" } };

test("model rows and picker trigger never display pricing or empty-price placeholders", () => {
    for (const mutate of [
        () => {},
        (config: ReturnType<typeof fixture>) => {
            const cost = config.channels[0].modelCosts![0];
            cost.pricePolicy = "unified";
            cost.billingMode = "token";
            cost.outputTokenPriceMicrocredits = 35_240_000;
        },
        (config: ReturnType<typeof fixture>) => {
            config.channels[0].modelCosts![0].logicalPriceTiers = [];
        },
    ]) {
        const config = fixture();
        mutate(config);
        for (const theme of [canvasThemes.light, canvasThemes.dark]) {
            const row = renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="video" theme={theme} creationVariant showConfiguredModelName={false} showDescription />);
            expect(row).not.toContain("model-picker-price");
            expect(row).not.toContain("积分");
            expect(row).not.toContain("/M Token");
            expect(row).not.toContain("未配置");
            expect(row).not.toContain("当前规格无报价");
            expect(row).not.toContain("系统规格价格");
        }
        const trigger = renderToStaticMarkup(<ModelPicker config={config} value={config.model} capability="video" requirements={requirements} onChange={() => {}} />);
        expect(trigger).not.toContain("model-picker-price");
        expect(trigger).not.toContain("积分");
        expect(trigger).not.toContain("当前规格无报价");
    }
});

test("model rows omit empty description placeholder and hide availability when there is no data", () => {
    const config = fixture();
    const emptyMarkup = renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="video" showDescription />);
    expect(emptyMarkup).not.toContain("canvas-model-picker-description");
    expect(emptyMarkup).not.toContain("model-picker-availability");
    expect(emptyMarkup).not.toContain("暂无数据");

    const cost = config.channels[0].modelCosts![0];
    cost.description = "镜头运动稳定";
    cost.availability = { dataState: "ready", rate24h: 0.94, sampleCount24h: 120, recentResults: [true, true, true, true, true, true, true, true, false, true], trend7d: [] };
    const populatedMarkup = renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="video" showDescription />);
    expect(populatedMarkup).toContain("canvas-model-picker-description");
    expect(populatedMarkup).toContain("镜头运动稳定");
    expect(populatedMarkup).toContain("model-picker-availability-dot");
    expect(populatedMarkup).toContain("94%");
    expect(populatedMarkup).not.toContain("model-picker-availability-track");
});

test("trigger omits default 官方渠道 label while preserving full title and custom channel names", () => {
    const config = fixture();
    const customTrigger = renderToStaticMarkup(<ModelPicker config={config} value={config.model} capability="video" onChange={() => {}} />);
    expect(customTrigger).toContain("MiniMax H3");
    expect(customTrigger).toContain("多图一致性");

    config.channels[0].modelCosts![0].channelLabel = "官方渠道";
    const defaultTrigger = renderToStaticMarkup(<ModelPicker config={config} value={config.model} capability="video" onChange={() => {}} />);
    expect(defaultTrigger).toContain('title="MiniMax H3 · 官方渠道"');
    expect(defaultTrigger).not.toContain("canvas-model-picker-trigger-secondary");
});

test("model rows preserve multiple promotional labels and colors", () => {
    const config = fixture();
    config.channels[0].modelCosts![0].tags = [
        { text: "限时特价", color: "purple" },
        { text: "官方1折", color: "gold" },
    ];
    for (const theme of [canvasThemes.light, canvasThemes.dark]) {
        const markup = renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="video" theme={theme} creationVariant showConfiguredModelName={false} showDescription />);
        expect(markup).toContain('data-color="purple">限时特价');
        expect(markup).toContain('data-color="gold">官方1折');
    }
    config.channels[0].modelCosts![0].tags = [];
    const markup = renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="video" theme={canvasThemes.light} showDescription />);
    expect(markup).not.toContain("限时特价");
    expect(markup).not.toContain("官方1折");
});

test("video capability tag is derived from limits and precedes editable model tags", () => {
    const config = fixture();
    const cost = config.channels[0].modelCosts![0];
    cost.capabilityConfig = defaultModelCapabilityConfig();
    Object.assign(cost.capabilityConfig.video!.references, { maxImages: 30, maxVideos: 10, maxAudios: 10 });
    cost.tags = [
        { text: "限时特价", color: "purple" },
        { text: "推荐", color: "blue" },
    ];

    const markup = renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="video" theme={canvasThemes.light} creationVariant showConfiguredModelName={false} showDescription />);

    expect(markup).toContain('data-color="green">图×30 · 视×10 · 音×10');
    expect(markup.indexOf("图×30 · 视×10 · 音×10")).toBeLessThan(markup.indexOf("限时特价"));
    expect(markup.indexOf("限时特价")).toBeLessThan(markup.indexOf("推荐"));
});

test("video capability tag omits zero limits while preserving editable model tags", () => {
    const config = fixture();
    const cost = config.channels[0].modelCosts![0];
    cost.capabilityConfig = defaultModelCapabilityConfig();
    Object.assign(cost.capabilityConfig.video!.references, { maxImages: 0, maxVideos: 0, maxAudios: 0 });
    cost.tags = [{ text: "推荐", color: "blue" }];

    const markup = renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="video" theme={canvasThemes.light} creationVariant showConfiguredModelName={false} showDescription />);

    expect(markup).not.toContain("图×");
    expect(markup).not.toContain("视×");
    expect(markup).not.toContain("音×");
    expect(markup).toContain('data-color="blue">推荐');
});

test("request credit estimate still requires an exact specification match", () => {
    const config = fixture();
    const cost = (value: ModelRequirements) => requestCreditCost({ channelMode: "remote", modelCosts: config.channels[0].modelCosts, model: "h3-multi", capability: "video", config, requirements: value, seconds: "6" });
    expect(cost(requirements)).toBeNull();
    const matching = { ...requirements, videoSeconds: "6", options: { vquality: "720p" } };
    expect(cost(matching)).toBeCloseTo(1.2);
});

function textFixture() {
    const channel = createModelChannel({
        id: "qwen",
        name: "Qwen",
        scope: "system",
        models: ["qwen3.8-max"],
        modelCosts: [{ model: "qwen3.8-max", displayName: "Qwen3.8-Max-0902", capability: "text", billingMode: "per_request", unitPriceMicrocredits: 10_000 }],
    });
    return normalizeConfigSnapshot({ config: { ...defaultConfig, channels: [channel], model: "qwen::qwen3.8-max", textModel: "qwen::qwen3.8-max" } }).config;
}

test("text models show how many images and videos they can read, like video reference limits", () => {
    const config = textFixture();
    const cost = config.channels[0].modelCosts![0];
    cost.capabilityConfig = defaultModelCapabilityConfig();
    Object.assign(cost.capabilityConfig.text!.references, { maxImages: 9, maxVideos: 3 });
    cost.tags = [{ text: "推荐", color: "blue" }];
    const markup = renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="text" theme={canvasThemes.light} creationVariant showConfiguredModelName={false} showDescription />);
    expect(markup).toContain('data-color="green">图×9 · 视×3');
    expect(markup).not.toContain("音×");
    expect(markup.indexOf("图×9 · 视×3")).toBeLessThan(markup.indexOf("推荐"));
});

test("text models without video understanding only show the image limit, and none when vision is off", () => {
    const config = textFixture();
    const cost = config.channels[0].modelCosts![0];
    cost.capabilityConfig = defaultModelCapabilityConfig();
    Object.assign(cost.capabilityConfig.text!.references, { maxImages: 9, maxVideos: 0 });
    const render = () => renderToStaticMarkup(<ModelLabel config={config} model={config.model} capability="text" theme={canvasThemes.dark} creationVariant showConfiguredModelName={false} showDescription />);
    expect(render()).toContain('data-color="green">图×9<');
    expect(render()).not.toContain("视×");
    Object.assign(cost.capabilityConfig.text!.references, { maxImages: 0, maxVideos: 0 });
    expect(render()).not.toContain("图×");
});
