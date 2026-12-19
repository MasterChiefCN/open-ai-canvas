package app

import (
	"encoding/json"
	"math"
	"strings"

	"yingce/backend/internal/model"
)

func geminiImageProxyRequest(modelKey string, body []byte) (ModelRequestIntent, tokenBillingEstimate, error) {
	// Skip media bytes. generateContent carries prompts and references in parts.
	type content struct {
		Parts []struct {
			Text                 string
			InlineData, FileData *struct{}
		}
	}
	var payload struct {
		Contents          []content
		SystemInstruction content
		GenerationConfig  struct {
			ImageConfig struct{ ImageSize, AspectRatio string }
		}
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return ModelRequestIntent{}, tokenBillingEstimate{}, BadAuthRequest("无法解析 Gemini 图片计费请求")
	}
	var prompt strings.Builder
	images := 0
	for _, item := range append(payload.Contents, payload.SystemInstruction) {
		for _, part := range item.Parts {
			prompt.WriteString(part.Text)
			if part.InlineData != nil || part.FileData != nil {
				images++
				if int64(images) > maxImageTokenBillingCount {
					return ModelRequestIntent{}, tokenBillingEstimate{}, BadAuthRequest("图片输入张数超出计费范围")
				}
			}
		}
	}
	image := payload.GenerationConfig.ImageConfig
	options := map[string]any{"imageResolution": strings.ToLower(firstNonEmpty(image.ImageSize, "1k")), "size": image.AspectRatio}
	intent := ModelRequestIntent{Capability: "image", Operation: "text_to_image", Inputs: map[string]int{"image": images}, Options: options}
	if images > 0 {
		intent.Operation = "image_to_image"
	}
	input := quoteInput(intent, modelKey)
	input["config"].(map[string]any)["interfaceType"] = string(model.ChannelInterfaceGeminiImage)
	input["prompt"] = prompt.String()
	return intent, estimateImageTokens(input), nil
}

// Only used to reserve credits. These are output token counts, never prices.
// https://aistudio.google.com/docs/pricing#gemini-nano-banana-3
func geminiImageOutputTokens(modelKey, resolution string) int64 {
	key := strings.TrimSuffix(strings.TrimPrefix(strings.ToLower(modelKey), "models/"), "-preview")
	switch key {
	case "gemini-2.5-flash-image":
		return 1290
	case "gemini-3-pro-image":
		if resolution == "4k" {
			return 2000
		}
		return 1120
	case "gemini-3.1-flash-lite-image":
		return 1120
	}
	switch resolution {
	case "512", "0.5k":
		return 747
	case "2k":
		return 1680
	case "4k":
		if key == "gemini-3.1-flash-image" {
			return 2520
		}
		return 3780
	case "8k":
		return 11340
	default:
		return 1120
	}
}

// Gemini returns one count per modality. Reject incomplete or ambiguous splits
// instead of charging text at the (usually higher) image price.
func geminiImageTokenDetails(raw any, total int64) (text, image int64, valid bool) {
	details, ok := raw.([]any)
	if !ok || len(details) == 0 {
		return 0, 0, false
	}
	var hasText, hasImage bool
	for _, detail := range details {
		entry, _ := detail.(map[string]any)
		count, ok := strictNonNegativeInt64Value(entry, "tokenCount")
		if !ok || count > total {
			return 0, 0, false
		}
		switch entry["modality"] {
		case "TEXT":
			if hasText {
				return 0, 0, false
			}
			text, hasText = count, true
		case "IMAGE":
			if hasImage {
				return 0, 0, false
			}
			image, hasImage = count, true
		default:
			return 0, 0, false
		}
		total -= count
	}
	return text, image, total == 0
}

func applyGeminiImageTokenUsage(log *model.ApiCallLog, metadata map[string]any) {
	// For streamed replies only the latest usageMetadata can authorize settlement.
	log.UsageAvailable, log.ImageTokenUsage = false, nil
	log.InputTokens, log.OutputTokens, log.CachedTokens, log.CacheWriteTokens = 0, 0, 0, 0
	input, inputOK := strictNonNegativeInt64Value(metadata, "promptTokenCount")
	candidates, outputOK := strictNonNegativeInt64Value(metadata, "candidatesTokenCount")
	if !inputOK || !outputOK || candidates > math.MaxInt64-input {
		return
	}
	// The image protocol has no tool-use or cached-input price fields.
	for _, key := range []string{"toolUsePromptTokenCount", "cachedContentTokenCount"} {
		if _, exists := metadata[key]; exists {
			if count, ok := strictNonNegativeInt64Value(metadata, key); !ok || count != 0 {
				return
			}
		}
	}
	var thoughts int64
	if _, exists := metadata["thoughtsTokenCount"]; exists {
		var ok bool
		thoughts, ok = strictNonNegativeInt64Value(metadata, "thoughtsTokenCount")
		if !ok || thoughts > math.MaxInt64-input-candidates {
			return
		}
	}
	if _, exists := metadata["totalTokenCount"]; exists {
		total, ok := strictNonNegativeInt64Value(metadata, "totalTokenCount")
		if !ok || total != input+candidates+thoughts {
			return
		}
	}
	usage := &model.ImageTokenUsage{Source: "provider", TextInputTokens: input}
	if details, exists := metadata["promptTokensDetails"]; exists {
		usage.TextInputTokens, usage.ImageInputTokens, usage.InputDetailsExplicit = geminiImageTokenDetails(details, input)
		if !usage.InputDetailsExplicit {
			return
		}
	}
	// Missing input details are allowed only where the price is unambiguous
	// (ValidateTokenUsage checks the order's reference count and price snapshot).
	usage.TextOutputTokens, usage.ImageOutputTokens, usage.OutputDetailsExplicit = geminiImageTokenDetails(metadata["candidatesTokensDetails"], candidates)
	if !usage.OutputDetailsExplicit || usage.ImageOutputTokens == 0 {
		return
	}
	usage.TextOutputTokens += thoughts
	log.InputTokens, log.OutputTokens = input, candidates+thoughts
	log.ImageTokenUsage, log.UsageAvailable = usage, true
}
