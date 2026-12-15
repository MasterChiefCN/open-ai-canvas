package protocol

import (
	"context"
	"testing"
)

func TestMediaKitVideoToolsContract(t *testing.T) {
	for _, c := range []struct{ suffix, path, version, field string }{
		{"subtitle-erase", "erase-video-subtitle-pro", "", "erase_ratio_location"},
		{"watermark-remove", "erase-video-vlm", "", "erase_hint_rules"},
		{"enhance-standard", "enhance-video", "standard", ""},
		{"enhance-pro", "enhance-video", "professional", ""},
	} {
		t.Run(c.suffix, func(t *testing.T) {
			id := "volcengine-mediakit-" + c.suffix
			a := officialPackageAdapter(t, "volcengine-mediakit.yingce-plugin", id)
			if !a.Metadata().Kind.IsProcessing() || !a.Metadata().DetachedPolling {
				t.Fatal("expected detached processing")
			}
			regions := []any{map[string]any{"top_left_x": .2, "top_left_y": .7, "bottom_right_x": .8, "bottom_right_y": .95}}
			options := map[string]any{"regions": regions, "scene": "aigc"}
			req := RequestContext{Request: GenerationRequest{Videos: []MediaReference{{URL: "https://cdn.example/video.mp4"}}, Resolution: "1080P", ProviderOptions: map[string]map[string]any{id: options}, Extra: map[string]any{"idempotencyKey": "test"}}}
			spec, err := a.BuildCreate(context.Background(), req)
			if err != nil {
				t.Fatal(err)
			}
			body := manifestTestBody(t, spec)
			if spec.Path != "/api/v1/tools/"+c.path || body["video_url"] != "https://cdn.example/video.mp4" || body["client_token"] != "test" {
				t.Fatalf("invalid create request: %v", body)
			}
			if _, ok := body["fps"]; ok {
				t.Fatal("keep source must omit fps")
			}
			if c.field != "" {
				rules, ok := body[c.field].([]any)
				if !ok || len(rules) != 1 || rules[0].(map[string]any)["top_left_y"] != .7 || body["resolution"] != nil {
					t.Fatalf("invalid regions %v", body)
				}
				if c.suffix == "subtitle-erase" && (body["model_version"] != "v5" || body["mode"] != "Text") {
					t.Fatal(body)
				}
				if c.suffix == "watermark-remove" && (body["mode"] != "manual" || body["presets"].([]any)[0] != "watermark") {
					t.Fatal(body)
				}
			} else {
				if body["tool_version"] != c.version || body["scene"] != "aigc" || body["resolution"] != "1080p" {
					t.Fatal(body)
				}
				options["fps"] = 60
				spec, err = a.BuildCreate(context.Background(), req)
				if err != nil || manifestTestBody(t, spec)["fps"] != float64(60) {
					t.Fatalf("fps mapping: %v", err)
				}
			}
		})
	}
}
