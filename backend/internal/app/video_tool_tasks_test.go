package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
)

func TestVideoToolsAdminAndQuote(t *testing.T) {
	fixture, db := newChannelModelTestService(t)
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	s := New(fixture.repo, fixture.dataDir)
	if s.pluginRuntimeErr != nil {
		t.Fatal(s.pluginRuntimeErr)
	}
	if _, err := s.pluginRuntime.setEnabled("volcengine-mediakit", true); err != nil {
		t.Fatal(err)
	}
	actor := &model.User{ID: "admin-video", Role: model.UserRoleAdmin}
	server, verifyRequests := videoToolTestServer(t, filepath.Join(s.dataDir, "resources", "sample.mp4"))
	defer server.Close()
	ch := model.ModelChannel{ID: newID(), Scope: model.ChannelScopeSystem, Enabled: true, APIKey: "test", BaseURL: server.URL, Name: "Test MediaKit", APIFormat: "openai"}
	if err := db.Create(&ch).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.ImportVideoTools(&model.User{ID: "not-admin"}, ch.ID); err == nil {
		t.Fatal("non-admin import accepted")
	}
	for _, want := range []int{4, 0} {
		if n, err := s.ImportVideoTools(actor, ch.ID); err != nil || n != want {
			t.Fatalf("import got %d, want %d: %v", n, want, err)
		}
	}
	settings, err := s.loadVideoTools()
	if err != nil {
		t.Fatal(err)
	}
	models, err := s.repo.ChannelModels(ch.ID, true)
	if err != nil || len(models) != 4 {
		t.Fatalf("models: %v %d", err, len(models))
	}
	for _, m := range models {
		op := videoToolOperation(string(m.Protocol))
		expected := 1
		if op == "enhance" {
			expected = 12
		}
		if m.Enabled || len(m.PriceTiers) != expected {
			t.Fatalf("model %s enabled %v tiers %d", m.ModelKey, m.Enabled, len(m.PriceTiers))
		}
		if err := s.repo.SetChannelModelEnabled(ch.ID, m.ID, true); err != nil {
			t.Fatal(err)
		}
		b := VideoToolBinding{ChannelID: ch.ID, ModelID: m.ID, Enabled: true}
		tool := settings[op]
		if m.Protocol == proProtocol {
			tool.Pro = b
		} else {
			tool.Standard = b
		}
		settings[op] = tool
	}
	if err := s.SaveVideoTools(actor, settings); err != nil {
		t.Fatal(err)
	}
	userID := testGroupUserID(s)
	features := defaultFeatureAvailability()
	features.VideoWorkbenchEnabled = true
	features.CreditsEnabled = true
	if _, err = s.UpdateFeatureAvailability(actor, features); err != nil {
		t.Fatal(err)
	}
	public, err := s.PublicVideoTools(userID)
	if err != nil || len(public) != 3 || public[subtitleOp].Standard.ModelID != "" {
		t.Fatalf("public catalog: %v %v", public, err)
	}
	t.Run("guestShortcuts", func(t *testing.T) {
		check := func(want ...string) {
			t.Helper()
			got, err := s.GuestVideoToolShortcuts()
			if err != nil || !slices.Equal(got, want) {
				t.Fatalf("guest shortcuts: got %v, want %v, error %v", got, want, err)
			}
		}
		check(subtitleOp, watermarkOp, VideoProcessingOperationEnhance)
		if _, err := s.PublicVideoTools(""); err == nil {
			t.Fatal("anonymous caller received authenticated tool settings")
		}
		hidden := settings[subtitleOp]
		hidden.Home = false
		limited := VideoToolSettings{subtitleOp: hidden, watermarkOp: settings[watermarkOp], VideoProcessingOperationEnhance: settings[VideoProcessingOperationEnhance]}
		if err := s.SaveVideoTools(actor, limited); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := s.SaveVideoTools(actor, settings); err != nil {
				t.Error(err)
			}
		})
		check(watermarkOp, VideoProcessingOperationEnhance)
		group, err := s.repo.UserGroupByCode(model.DefaultUserGroupCode)
		if err != nil {
			t.Fatal(err)
		}
		request := UserGroupRequest{Name: group.Name, RatioBasisPoints: group.RatioBasisPoints, PointsPerUSD: group.PointsPerUSD, PointsPerCNY: group.PointsPerCNY}
		if _, err := s.UpdateUserGroup(actor, group.ID, request); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			request.AllChannels = group.AllChannels
			if _, err := s.UpdateUserGroup(actor, group.ID, request); err != nil {
				t.Error(err)
			}
		})
		check()
	})
	t.Run("sourceAndBilling", func(t *testing.T) {
		if _, err := exec.LookPath("ffmpeg"); err != nil || !mediaProbeAvailable() {
			t.Skip("needs ffmpeg and ffprobe")
		}
		dir := filepath.Join(s.dataDir, "resources")
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(dir, "sample.mp4")
		if out, err := exec.Command("ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=960x540:r=24:d=3", "-f", "lavfi", "-i", "anullsrc", "-t", "3.04", "-c:v", "libx264", "-c:a", "aac", path).CombinedOutput(); err != nil {
			t.Fatalf("fixture: %v %s", err, out)
		}
		stat, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		r := model.Resource{ID: newID(), UserID: userID, Kind: "video", Status: "ready", MimeType: "video/mp4", ObjectKey: "sample.mp4", Provider: "local", DurationMs: 3040, Size: stat.Size()}
		if err = db.Create(&r).Error; err != nil {
			t.Fatal(err)
		}
		if _, err = s.repo.AdjustCredits(userID, actor.ID, 100000000, "test"); err != nil {
			t.Fatal(err)
		}
		t.Run("rejectSameResolution", func(t *testing.T) {
			path := filepath.Join(dir, "portrait.mp4")
			if out, err := exec.Command("ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=720x1280:r=24:d=1", "-c:v", "libx264", path).CombinedOutput(); err != nil {
				t.Fatalf("fixture: %v %s", err, out)
			}
			stat, err := os.Stat(path)
			if err != nil {
				t.Fatal(err)
			}
			portrait := model.Resource{ID: newID(), UserID: userID, Kind: "video", Status: "ready", MimeType: "video/mp4", ObjectKey: "portrait.mp4", Provider: "local", Size: stat.Size()}
			if err := db.Create(&portrait).Error; err != nil {
				t.Fatal(err)
			}
			req := VideoToolRequest{Input: VideoToolInput{ResourceID: portrait.ID, Operation: "enhance", Version: "standard", Scene: "aigc", Resolution: "720p"}}
			if _, err := s.RunVideoTool(context.Background(), userID, req, true, "", ""); err == nil || !strings.Contains(err.Error(), "目标分辨率必须高于") {
				t.Fatalf("expected rejection of same-size enhancement, got %v", err)
			}
			req.Input.Resolution = "1080p"
			if _, err := s.RunVideoTool(context.Background(), userID, req, true, "", ""); err != nil {
				t.Fatalf("720p to 1080p: %v", err)
			}
		})
		for _, tc := range []struct {
			op, version string
			fps         int
			want        int64
		}{{subtitleOp, "", 0, 600000}, {watermarkOp, "", 0, 600000}, {"enhance", "standard", 0, 450000}, {"enhance", "pro", 60, 9000000}} {
			in := VideoToolInput{ResourceID: r.ID, Operation: tc.op, Version: tc.version, FPS: tc.fps}
			if tc.op == "enhance" {
				in.Scene = "aigc"
				in.Resolution = "720p"
			} else {
				in.Regions = []VideoToolRegion{{.1, .7, .9, .9}}
			}
			req := VideoToolRequest{Input: in}
			run := func(preview bool) (any, error) {
				return s.RunVideoTool(context.Background(), userID, req, preview, "", "")
			}
			raw, e := run(true)
			if e != nil {
				t.Fatalf("%s quote: %v", tc.op, e)
			}
			quote := raw.(map[string]any)
			if quote["maxChargeMicrocredits"] != tc.want || quote["durationMs"] != int64(3000) {
				t.Fatalf("unexpected quote: %v", quote)
			}
			req.QuoteID = quote["quoteId"].(string)
			req.Signature = quote["signature"].(string)
			req.Expires = quote["expires"].(int64)
			req.MaxCharge = &tc.want
			req.Expires++
			if _, e = run(false); e == nil {
				t.Fatal("altered quote accepted")
			}
			req.Expires--
			first, e := run(false)
			if e != nil {
				t.Fatalf("%s submit: %v", tc.op, e)
			}
			second, e := run(false)
			if e != nil || second.(*model.Task).ID != first.(*model.Task).ID {
				t.Fatalf("idempotency: %v", e)
			}
			task := first.(*model.Task)
			if title := model.VideoToolAssetTitle(tc.op); title == "" || task.Prompt != title || generationMediaAssetTitle(*task, "video", 0, 1) != title {
				t.Fatalf("%s: unexpected task or asset title %q", tc.op, task.Prompt)
			}
			if task.AuthorizedChargeMicrocredits != tc.want || task.BillingOrderID == "" {
				t.Fatal("invalid charge authorization")
			}
			order, e := s.repo.BillingOrder(task.BillingOrderID)
			if e != nil || order.TaskID != task.ID || !order.ChargeLimitSet || order.ChargeLimitMicrocredits != tc.want {
				t.Fatalf("charge limit not persisted: %v", e)
			}
			if _, retryErr := s.RetryTask(userID, task.ID); retryErr == nil || !strings.Contains(retryErr.Error(), "重新确认报价") {
				t.Fatalf("retry must require a new quote: %v", retryErr)
			}
			full, e := s.repo.TaskForUser(userID, task.ID)
			if e != nil {
				t.Fatal(e)
			}
			if e = db.Model(full).Update("status", model.TaskStatusRunning).Error; e != nil {
				t.Fatal(e)
			}
			if tc.op != subtitleOp {
				// 模拟回存后的终态。容器与上游时长均比视频流长，60 fps 报价还会收到跨档成片。
				result := fmt.Sprintf(`{"videos":[{"storageKey":"resource:%s"}],"usage":{"outputDurationSeconds":3.04}}`, r.ID)
				if e = s.saveTaskCompletionWithinStorageQuota(full, []byte(result), nil, false); e != nil {
					t.Fatal(e)
				}
				if e = s.terminalCoordinator().handleSuccess(full); e != nil {
					t.Fatalf("%s completion: %v", tc.op, e)
				}
				settled, err := s.repo.BillingOrder(order.ID)
				if err != nil || settled.Status != model.BillingStatusSettled || settled.Quantity != 3000 || settled.ActualAmountMicrocredits != tc.want {
					t.Fatalf("%s settlement: %+v, %v", tc.op, settled, err)
				}
			} else {
				exerciseVideoToolResult(t, s, full)
				verifyRequests()
				// 管理员在确认与预扣之间调价时必须使此前的报价失效。
				pending, e := run(true)
				if e != nil {
					t.Fatal(e)
				}
				old := pending.(map[string]any)
				req.QuoteID = old["quoteId"].(string)
				req.Signature = old["signature"].(string)
				req.Expires = old["expires"].(int64)
				item, e := s.repo.ChannelModelByID(ch.ID, settings[subtitleOp].Standard.ModelID)
				if e != nil {
					t.Fatal(e)
				}
				// 导入时不虚构供应商成本。管理员录入成本和售价后可以使用批量调价。
				if item.PriceTiers[0].CostPricing.Configured {
					t.Fatal("template must not invent provider cost")
				}
				edited := ChannelModelRequest{
					ExpectedUpdatedAt: item.UpdatedAt, ExpectedPriceVersion: item.PriceVersion,
					ModelKey: item.ModelKey, ProviderModelKey: item.ProviderModelKey, DisplayName: item.DisplayName,
					Capability: "video", Protocol: subtitleProtocol, ProtocolRelease: item.ProtocolRelease,
					CapabilityConfig: DefaultModelCapabilityConfigForModel(subtitleProtocol, item.ModelKey),
					PriceTiers: []ChannelModelPriceTierRequest{{
						BillingMode: "per_minute", PriceConfigured: true, UnitPriceMicrocredits: 13_500_000,
						CostPricing: model.CreditCostPricing{Configured: true, UnitPriceMicrocredits: 6_000_000},
					}},
				}
				if _, e = s.SaveAdminChannelModel(actor, ch.ID, item.ID, edited); e != nil {
					t.Fatalf("edit price: %v", e)
				}
				direct, e := run(true)
				if e != nil || direct.(map[string]any)["maxChargeMicrocredits"] != int64(675000) {
					t.Fatalf("updated quote: %v, %v", direct, e)
				}
				item, e = s.repo.ChannelModelByID(ch.ID, item.ID)
				if e != nil {
					t.Fatal(e)
				}
				tier := item.PriceTiers[0]
				rate := int64(15_000_000)
				_, e = s.RepriceAdminChannelModels(actor, ch.ID, []ChannelModelRepriceRequest{{ModelID: item.ID, PriceVersion: item.PriceVersion, PriceTiers: []ChannelModelTierRepriceRequest{{ID: tier.ID, PriceVersion: tier.PriceVersion, Prices: map[string]*int64{"unitPriceMicrocredits": &rate}}}}})
				if e != nil {
					t.Fatalf("reprice: %v", e)
				}
				if _, e = run(false); e == nil {
					t.Fatal("old quote accepted after repricing")
				}
				updated, e := run(true)
				if e != nil || updated.(map[string]any)["maxChargeMicrocredits"] != int64(750000) {
					t.Fatalf("new price: %v, %v", updated, e)
				}
			}
			var snapshot struct {
				Metadata struct {
					VideoTool VideoToolInput `json:"videoTool"`
				} `json:"metadata"`
			}
			if e = json.Unmarshal([]byte(task.InputJSON), &snapshot); e != nil || snapshot.Metadata.VideoTool.ResourceID != r.ID {
				t.Fatalf("missing input snapshot: %v", e)
			}
		}
		for op, want := range map[string]int{"": 0, subtitleOp: 1, watermarkOp: 1, "enhance": 2} {
			history, e := s.WorkbenchTasks(userID, "video", false, 50, op)
			if e != nil || len(history) != want {
				t.Fatalf("history %s got %d: %v", op, len(history), e)
			}
		}
		bad := VideoToolRequest{Input: VideoToolInput{Operation: subtitleOp, ResourceID: r.ID, Regions: []VideoToolRegion{{.4, .2, .1, .3}}}}
		if _, e := s.RunVideoTool(context.Background(), userID, bad, true, "", ""); e == nil {
			t.Fatal("invalid selection accepted")
		}
		bad.Input.Regions = []VideoToolRegion{{.1, .2, .9, .3}}
		if _, e := s.RunVideoTool(context.Background(), "foreign", bad, true, "", ""); e == nil {
			t.Fatal("foreign resource accepted")
		}
		largePath := filepath.Join(dir, "wide.mp4")
		if out, e := exec.Command("ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=green:s=2304x1296:r=24:d=1", "-c:v", "libx264", largePath).CombinedOutput(); e != nil {
			t.Fatalf("wide fixture: %v %s", e, out)
		}
		wideInfo, e := os.Stat(largePath)
		if e != nil {
			t.Fatal(e)
		}
		wide := model.Resource{ID: newID(), UserID: userID, Kind: "video", Status: "ready", MimeType: "video/mp4", ObjectKey: "wide.mp4", Provider: "local", DurationMs: 1000, Size: wideInfo.Size()}
		if e = db.Create(&wide).Error; e != nil {
			t.Fatal(e)
		}
		var cached string
		for i := 0; i < 2; i++ {
			input := canvasGenerationInput{Config: providerConfig{InterfaceType: watermarkProtocol}, ReferenceVideos: []providerMedia{{StorageKey: "resource:" + wide.ID, Width: 2304, Height: 1296}}}
			if e = s.prepareVideoToolMedia(context.Background(), userID, &input); e != nil {
				t.Fatal(e)
			}
			src := input.ReferenceVideos[0]
			if src.Width != 2048 || src.Height != 1152 || src.StorageKey == "resource:"+wide.ID || (i > 0 && src.StorageKey != cached) {
				t.Fatalf("scaled copy: %+v", src)
			}
			cached = src.StorageKey
		}
	})
}

// 使用刚创建的持久化任务验证上游分离式回查、临时成片回存和按实际输出时长结算。
func exerciseVideoToolResult(t *testing.T, s *Service, task *model.Task) {
	t.Helper()
	var input canvasGenerationInput
	raw, err := s.decryptTaskInputJSON(task.InputJSON)
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal([]byte(raw), &input); err != nil {
		t.Fatal(err)
	}
	if input.Config.InterfaceType != subtitleProtocol {
		t.Fatal("invalid protocol binding")
	}
	input.Config, err = s.resolveProviderConfig(input.Config, task)
	if err != nil {
		t.Fatal(err)
	}
	runVideoToolTestAdapter(t, s, task, input)
}
func videoToolTestServer(t *testing.T, path string) (*httptest.Server, func()) {
	t.Helper()
	allowLoopbackProviderTest(t)
	creates, polls, downloads := 0, 0, 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/tools/erase-video-subtitle-pro":
			creates++
			var body map[string]any
			if e := json.NewDecoder(r.Body).Decode(&body); e != nil {
				t.Error(e)
			}
			if body["mode"] != "Text" || body["video_url"] != "https://cdn.example/video.mp4" || body["erase_ratio_location"] == nil || body["client_token"] == nil {
				t.Errorf("missing source, region or token: %v", body)
			}
			_, _ = w.Write([]byte(`{"success":true,"task_id":"test-media-task"}`))
		case "/api/v1/tasks/test-media-task":
			polls++
			_, _ = fmt.Fprintf(w, `{"success":true,"status":"completed","task_id":"test-media-task","result":{"video_url":"http://%s/result.mp4?auth_key=temporary","duration":3.04}}`, r.Host)
		case "/result.mp4":
			downloads++
			http.ServeFile(w, r, path)
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	return server, func() {
		t.Helper()
		if creates != 1 || polls != 1 || downloads != 1 {
			t.Fatalf("requests: %d/%d/%d", creates, polls, downloads)
		}
	}
}

func runVideoToolTestAdapter(t *testing.T, s *Service, task *model.Task, input canvasGenerationInput) {
	t.Helper()
	adapter, ok := s.pluginRuntime.registrySnapshot().Resolve(input.Config.InterfaceType)
	if !ok {
		t.Fatal("adapter unavailable")
	}
	input.ReferenceVideos[0].URL = "https://cdn.example/video.mp4"
	input.VideoCapability = DefaultModelCapabilityConfig(subtitleProtocol).Video
	run := func(m *model.Task) (map[string]any, error) {
		ctx := context.WithValue(withProviderAnalytics(context.Background(), s, *m), mediaExecutionTaskKey{}, *m)
		return runProtocolAdapterTaskWithPolicy(ctx, input, adapter, fastVideoPollPolicy())
	}
	_, err := run(task)
	var pending providerStatePendingError
	if !errors.As(err, &pending) || !pending.Detached {
		t.Fatalf("missing detached receipt: %v", err)
	}
	resumed, err := s.repo.TaskForUser(task.UserID, task.ID)
	if err != nil || resumed.ProviderRequestID != "test-media-task" {
		t.Fatalf("receipt not persisted: %v", err)
	}
	result, err := run(resumed)
	if err != nil {
		t.Fatalf("resume: %v (cause %v)", err, errors.Unwrap(err))
	}
	encoded, err := json.Marshal(result)
	if err != nil || strings.Contains(string(encoded), "auth_key") {
		t.Fatalf("invalid result: %v", err)
	}
	resumed.ResultJSON = string(encoded)
	if id, _ := taskOutputResource(resumed.ResultJSON, resumed.Type); id == "" {
		t.Fatal("missing persisted result")
	}
	if handled, e := s.settleVideoProcessingBilling(*resumed, resumed.ProviderRequestID); !handled || e != nil {
		t.Fatalf("settle: %v", e)
	}
	order, err := s.repo.BillingOrder(task.BillingOrderID)
	if err != nil || order.Status != model.BillingStatusSettled || order.ActualAmountMicrocredits != 600000 {
		t.Fatalf("incorrect settlement: %v, %v", order, err)
	}
}
