import { runBackendGenerationTask } from "@/services/api/generation-task";
import { resourceStorageKey } from "@/services/api/resources";
import type { WorkbenchKind, WorkbenchTool } from "@/services/api/workbench";
import { selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";

import type { WorkbenchReference } from "./workbench-composer";

export type WorkbenchAiDirection = {
    id: string;
    title: string;
    description: string;
    guidance: string;
};

export const WORKBENCH_AI_DIRECTIONS: Record<WorkbenchKind, WorkbenchAiDirection[]> = {
    image: [
        {
            id: "hero",
            title: "高点击主图 / 柔影棚拍",
            description: "突出商品主体与结构质感，干净耐看，适配电商主图",
            guidance: "构图居中饱满，商业棚拍柔光与真实底部接触阴影，严格保留商品外观、Logo 与材质细节。",
        },
        {
            id: "lifestyle",
            title: "生活种草 / 氛围场景",
            description: "融入原木桌面、清晨窗光或日常居家环境，适合小红书种草",
            guidance: "真实自然的居家或户外生活环境，柔和窗光与浅景深虚化，呈现高级松弛的实拍质感。",
        },
        {
            id: "model",
            title: "模特实拍 / 上身展示",
            description: "自然展现穿戴、手持或使用状态，提升买家代入感",
            guidance: "自然时尚的模特展示商品上身或手持使用状态，姿态放松真实，光线均匀通透，保留版型与材质。",
        },
        {
            id: "detail",
            title: "细节特写 / 卖点放大",
            description: "聚焦核心工艺、面料肌理或五金质感，适合详情页配图",
            guidance: "微距商业特写构图，侧逆光清晰勾勒材质肌理与精致工艺细节，背景干净不喧宾夺主。",
        },
    ],
    video: [
        {
            id: "short-ad",
            title: "3 秒吸睛带货短片",
            description: "前 3 秒快速露出商品 + 卖点特写 + 结尾清晰定格",
            guidance: "开场 3 秒内完整露出主体，包含推近或环绕镜头突出核心卖点，节奏明快，结尾定格展示商品 1 秒。",
        },
        {
            id: "hero-loop",
            title: "主图高级展示视频",
            description: "镜头平稳推进或环绕扫光，画面干净高级，适配主图视频",
            guidance: "固定或匀速缓慢推近运镜，柔和光线扫过产品表面高光，主体稳定不形变，高级商业棚拍质感。",
        },
        {
            id: "usage",
            title: "真实开箱 / 使用演示",
            description: "第一视角上手使用或展示功能，增强买家信任感",
            guidance: "真实自然的第一视角或近景演示，人物动作自然连贯，清晰呈现核心使用过程与产品细节。",
        },
        {
            id: "model-walk",
            title: "模特动态穿搭 / 试穿",
            description: "展示服装动态垂感与日常通勤氛围，适合抖音/小红书",
            guidance: "模特在自然光街景或室内中缓步走动并轻转身，跟拍稳定流畅，真实还原服装版型与面料垂感。",
        },
    ],
};

export const WORKBENCH_AI_PREFERENCES: Record<WorkbenchKind, string[]> = {
    image: ["保留原包装与细节", "柔和自然窗光", "一侧留白方便加字", "极简高级质感"],
    video: ["开场 3 秒露出商品", "运镜缓慢平稳", "结尾定格 1 秒", "自然环境音配乐"],
};

export function resolveWorkbenchAssistTextModel(config: AiConfig): string {
    const models = selectableModelsByCapability(config, "text");
    if (!models.length) return "";
    if (config.textModel && models.includes(config.textModel)) return config.textModel;
    if (config.model && models.includes(config.model)) return config.model;
    return models[0] || "";
}

export function stripPromptMarkdownFence(text: string): string {
    return text
        .trim()
        .replace(/^```[^\n]*\n([\s\S]*?)\n```$/u, "$1")
        .trim();
}

export function computeOnboardingProgress(input: { referenceCount: number; promptLength: number; disabledReason?: string }): {
    activeStep: 1 | 2 | 3;
    hasRefs: boolean;
    hasPrompt: boolean;
    ready: boolean;
} {
    const hasRefs = input.referenceCount > 0;
    const hasPrompt = input.promptLength > 0;
    const ready = !input.disabledReason;
    const activeStep: 1 | 2 | 3 = !hasRefs && !hasPrompt ? 1 : !hasPrompt ? 2 : 3;
    return { activeStep, hasRefs, hasPrompt, ready };
}

export async function generateWorkbenchPromptAssist(input: {
    kind: WorkbenchKind;
    idea: string;
    direction: WorkbenchAiDirection;
    preferences: string[];
    tool: WorkbenchTool | null;
    references: WorkbenchReference[];
    maxChars: number;
    config: AiConfig;
    textModel: string;
    signal?: AbortSignal;
    onTextDelta?: (text: string) => void;
}): Promise<string> {
    const textModel = input.textModel.trim();
    if (!textModel) throw new Error("当前没有可用的文本模型，请先在模型设置中启用一个文本模型");

    const readyRefs = input.references.filter((item) => item.resourceId && !item.uploading && !item.error);
    const idea = input.idea.trim();
    if (!idea && !readyRefs.length) throw new Error("请先上传商品素材，或简单填写一句你的想法");

    const imageRefs = readyRefs.filter((item) => item.kind === "image").slice(0, 4);
    const refNotes = readyRefs.map((item) => ({
        mention: `@${item.name}`,
        kind: item.kind,
        role: item.role,
    }));

    const kindWord = input.kind === "image" ? "商业商品图片提示词" : "商业商品短视频分镜脚本";
    const systemPrompt =
        input.kind === "image"
            ? `你是资深电商视觉策划师。请根据用户上传的商品素材、一句话想法和目标用途，直接输出一段可直接用于 AI 生图模型的${kindWord}。要求：1）只输出最终提示词正文，不要输出解释、标题或 Markdown 代码块；2）若提供了素材名称（如 @商品名），在描述中自然使用对应 @名称 指代该素材，不要篡改或省略 @ 前缀；3）写清主体外观保留要求、背景环境、光线、构图与质感；4）总字数不超过 ${Math.min(1800, input.maxChars)} 字。`
            : `你是资深电商短视频智能编导。请根据用户的参考素材、一句话想法和视频方向，直接输出一段可直接用于 AI 视频模型的${kindWord}。要求：1）只输出最终脚本正文，不要输出多余说明或 Markdown 代码块；2）若提供了素材名称（如 @商品名），在脚本中自然使用对应 @名称 指代该素材，不要篡改 @ 前缀；3）明确开场、主体动作、运镜方式、光线氛围与结尾定格；4）总字数不超过 ${Math.min(2400, input.maxChars)} 字。`;

    const userPayload = {
        targetType: input.kind === "image" ? "image_prompt" : "video_script",
        direction: { title: input.direction.title, guidance: input.direction.guidance },
        preferences: input.preferences,
        ...(input.tool ? { sceneTemplate: { name: input.tool.name, description: input.tool.description } } : {}),
        idea: idea || "请结合我上传的商品素材，自动提炼卖点并构思高质量电商画面。",
        references: refNotes,
    };

    const result = await runBackendGenerationTask({
        mode: "text",
        prompt: JSON.stringify(userPayload),
        config: {
            ...input.config,
            model: textModel,
            taskWorkflowProvider: "model",
            systemPrompt,
        },
        referenceImages: imageRefs.map((item) => ({
            id: item.id,
            name: item.name,
            type: "image/*",
            storageKey: resourceStorageKey(item.resourceId!),
            dataUrl: "",
        })),
        metadata: { source: "workbench-prompt-assist", workbenchKind: input.kind },
        signal: input.signal,
        onTextDelta: input.onTextDelta ? (delta) => input.onTextDelta?.(stripPromptMarkdownFence(delta)) : undefined,
    });

    const cleaned = stripPromptMarkdownFence(result.text || "");
    if (!cleaned) throw new Error("AI 暂时没有生成内容，请调整想法后重试");
    return cleaned.slice(0, input.maxChars);
}
