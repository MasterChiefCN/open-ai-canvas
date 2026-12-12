import { expect, test } from "bun:test";

import { workbenchVideoOperation, workbenchVideoReferenceName } from "../src/pages/workbench/workbench-input";
import { inferVideoOperation, modelRequirementsVideoOperation } from "../src/lib/model-selection";

test("video workbench chooses the operation by media type", () => {
    const image = { kind: "image" };
    const video = { kind: "video" };
    const audio = { kind: "audio" };
    for (const [references, operation] of [
        [[], "text_to_video"],
        [[image], "image_to_video"],
        [[image, image, image], "image_to_video"],
        [[image, video, audio], "reference_to_video"],
        [[video], "reference_to_video"],
        [[audio], "audio_to_video"],
        [[image, audio], "image_to_video"],
    ] as const) {
        expect(workbenchVideoOperation(references)).toBe(operation);
    }
});

test("workbench pricing keeps the explicit operation for several ordinary images", () => {
    const input = { textCount: 1, imageCount: 3, videoCount: 0, audioCount: 0, characterCount: 0 };
    expect(modelRequirementsVideoOperation({ capability: "video", input })).toBe("reference_to_video");
    expect(modelRequirementsVideoOperation({ capability: "video", input, requiredVideoOperation: "image_to_video" })).toBe("image_to_video");
    expect(workbenchVideoReferenceName("商品首帧")).toBe("商品参考图");
    expect(workbenchVideoReferenceName("参考首帧")).toBe("参考图");
});

test("model selection uses explicit image roles while preserving legacy count-based input", () => {
    const input = { textCount: 1, imageCount: 1, videoCount: 0, audioCount: 0, characterCount: 0 };
    expect(inferVideoOperation(input)).toBe("image_to_video");
    expect(inferVideoOperation({ ...input, referenceImageCount: 0 })).toBe("image_to_video");
    expect(inferVideoOperation({ ...input, referenceImageCount: 1 })).toBe("reference_to_video");
});
