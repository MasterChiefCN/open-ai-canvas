package app

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

type VideoToolRegion struct {
	Left   float64 `json:"top_left_x"`
	Top    float64 `json:"top_left_y"`
	Right  float64 `json:"bottom_right_x"`
	Bottom float64 `json:"bottom_right_y"`
}
type VideoToolInput struct {
	Operation  string            `json:"operation"`
	ResourceID string            `json:"resourceId"`
	Regions    []VideoToolRegion `json:"regions,omitempty"`
	Version    string            `json:"version,omitempty"`
	Resolution string            `json:"resolution,omitempty"`
	Scene      string            `json:"scene,omitempty"`
	FPS        int               `json:"fps,omitempty"`
}
type VideoToolRequest struct {
	Input     VideoToolInput `json:"input"`
	QuoteID   string         `json:"quoteId"`
	Expires   int64          `json:"expires"`
	Signature string         `json:"signature"`
	MaxCharge *int64         `json:"maxChargeMicrocredits"`
}

type videoToolAdmission struct {
	request     VideoToolRequest
	protocol    string
	durationMs  int64
	fingerprint string
	signature   string
	key         []byte
}

// 报价和建单都在完成模型选择及价格计算后签名。任务 ID、订单 ID 每次不同，不参与签名。
func (v *videoToolAdmission) authorize(task *model.Task, order *model.BillingOrder, preview bool) error {
	amount := int64(0)
	mode := ""
	if order != nil {
		amount = order.AmountMicrocredits
		mode = order.BillingMode
		if mode != "per_minute" && mode != "fixed_request" {
			return BadAuthRequest("视频工具仅支持按分钟或按次定价")
		}
	}
	mac := hmac.New(sha256.New, v.key)
	if err := json.NewEncoder(mac).Encode([]any{"video-tools-v1", task.UserID, v.fingerprint, v.request.QuoteID, v.request.Expires, task.ProtocolBindingJSON, amount, mode}); err != nil {
		return err
	}
	v.signature = hex.EncodeToString(mac.Sum(nil))
	if preview {
		return nil
	}
	if v.request.Expires <= time.Now().Unix() || !hmac.Equal([]byte(v.signature), []byte(v.request.Signature)) || v.request.MaxCharge == nil || *v.request.MaxCharge != amount {
		return BadAuthRequest("报价已过期或配置发生变化，请重新确认价格")
	}
	task.SubmissionHash = creationHash(v.request)
	task.AuthorizedChargeMicrocredits = amount
	if order != nil {
		order.ChargeLimitSet = true
		order.ChargeLimitMicrocredits = amount
	}
	return nil
}

func videoToolTaskID(userID, quoteID string) string {
	h := creationHash([]string{"video-tools", userID, quoteID})
	return h[:32]
}
func (s *Service) priorVideoToolTask(userID string, r VideoToolRequest) (*model.Task, error) {
	task, err := s.repo.TaskForUser(userID, videoToolTaskID(userID, r.QuoteID))
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if task.SubmissionHash != creationHash(r) {
		return nil, BadAuthRequest("该报价已用于其他提交，请重新报价")
	}
	return taskForOutput(*task), nil
}

func (s *Service) RunVideoTool(ctx context.Context, userID string, r VideoToolRequest, preview bool, traceID, requestID string) (any, error) {
	if err := s.RequireFeature(FeatureVideoWorkbench); err != nil {
		return nil, err
	}
	if preview {
		r.QuoteID = newID()
		r.Expires = time.Now().Add(5 * time.Minute).Unix()
	} else {
		if r.QuoteID == "" || len(r.QuoteID) > 64 || len(r.Signature) != 64 {
			return nil, BadAuthRequest("请先确认报价")
		}
		if prior, err := s.priorVideoToolTask(userID, r); err != nil || prior != nil {
			return prior, err
		}
		if r.Expires <= time.Now().Unix() {
			return nil, BadAuthRequest("报价已过期，请重新报价")
		}
	}
	settings, err := s.loadVideoTools()
	if err != nil {
		return nil, err
	}
	in := r.Input
	t, ok := settings[in.Operation]
	if !ok || !isVideoToolOperation(in.Operation) {
		return nil, BadAuthRequest("视频工具无效")
	}
	pro := in.Version == "pro"
	binding := t.Standard
	if pro {
		binding = t.Pro
	}
	if !binding.Enabled {
		return nil, BadAuthRequest("该工具或版本未开放")
	}
	access, err := s.userGroupAccess(userID)
	if err != nil {
		return nil, err
	}
	protocol := videoToolProtocol(in.Operation, pro)
	m, err := s.videoToolModel(binding, protocol, access)
	if err != nil {
		return nil, err
	}
	resource, err := s.repo.ResourceForUser(userID, in.ResourceID)
	if err != nil || resource.Status != model.ResourceStatusReady || !strings.HasPrefix(resource.MimeType, "video/") {
		return nil, BadAuthRequest("请选择本人已上传的视频资源")
	}
	info, err := s.probeVideoToolSource(ctx, resource)
	if err != nil {
		return nil, err
	}
	ms := info.VideoDurationMs
	limit := min(t.MaxSeconds, videoToolMaxSeconds)
	if ms <= 0 || ms > int64(limit)*1000 {
		return nil, BadAuthRequest(fmt.Sprintf("视频时长无效或超过 %d 秒上限", limit))
	}
	cfg := map[string]any{"channelId": binding.ChannelID, "model": m.ModelKey, "videoSeconds": strconv.FormatInt((ms+999)/1000, 10)}
	options := map[string]any{}
	short, long := min(info.Width, info.Height), max(info.Width, info.Height)
	resize := false
	if in.Operation == VideoProcessingOperationEnhance {
		if short < 360 || short > 1440 || long > 2560 {
			return nil, BadAuthRequest("增强源视频短边应为 360–1440，长边不能超过 2560")
		}
		if len(in.Regions) != 0 || (!pro && in.Version != "standard") || !slices.Contains([]string{"aigc", "short_series", "ugc", "old_film"}, in.Scene) {
			return nil, BadAuthRequest("增强版本、场景或选区参数无效")
		}
		if map[string]int{"720p": 720, "1080p": 1080, "2k": 1440, "4k": 2160}[in.Resolution] <= short {
			return nil, BadAuthRequest("目标分辨率必须高于源视频分辨率")
		}
		fps := info.FPS
		if in.FPS != 0 {
			if !slices.Contains(t.FPS, in.FPS) || float64(in.FPS) < fps {
				return nil, BadAuthRequest("目标帧率不可用或低于源视频帧率")
			}
			fps = float64(in.FPS)
			options["fps"] = in.FPS
		}
		if fps <= 0 || fps > 120 {
			return nil, BadAuthRequest("增强仅支持可识别且不超过 120 fps 的视频")
		}
		cfg["vquality"], cfg["fpsBand"] = in.Resolution, videoFPSBand(fps)
		options["scene"] = in.Scene
	} else {
		if in.Version != "" || in.Scene != "" || in.Resolution != "" || in.FPS != 0 || len(in.Regions) < 1 || len(in.Regions) > t.MaxRegions {
			return nil, BadAuthRequest("擦除参数或选区数量无效")
		}
		for _, box := range in.Regions {
			if box.Left < 0 || box.Top < 0 || box.Right > 1 || box.Bottom > 1 || box.Left >= box.Right || box.Top >= box.Bottom {
				return nil, BadAuthRequest("选框必须位于画面内且宽高大于零")
			}
		}
		options["regions"] = in.Regions
		resize = long > 2048
	}
	source := map[string]any{"storageKey": "resource:" + resource.ID, "name": "源视频", "type": resource.MimeType, "mimeType": resource.MimeType, "width": info.Width, "height": info.Height, "durationMs": ms, "bytes": resource.Size}
	metadata := map[string]any{"source": "workbench", "workbenchKind": "video", "videoEditOperation": in.Operation, "videoTool": in, "providerOptions": map[string]any{protocol: options}}
	input := map[string]any{"mode": "video", "referenceVideos": []any{source}, "metadata": metadata, "config": cfg}
	key, err := s.settingsEncryptionKey()
	if err != nil {
		return nil, err
	}
	v := &videoToolAdmission{request: r, protocol: protocol, durationMs: ms, key: key, fingerprint: creationHash([]any{in, t, resource.ObjectKey, source, info.FPS, cfg, m.ID, m.PriceVersion})}
	req := CreateTaskRequest{Type: "canvas_video", Operation: in.Operation, Model: m.ModelKey, Input: input, TraceID: traceID, RequestID: requestID, workbenchKind: WorkbenchKindVideo, videoTool: v}
	if preview {
		req.creationPrepare = &creationTaskPreparation{}
	}
	task, err := s.CreateTask(userID, req)
	if err != nil {
		if !preview {
			if prior, e := s.priorVideoToolTask(userID, r); e == nil && prior != nil {
				return prior, nil
			}
		}
		return nil, err
	}
	if !preview {
		return task, nil
	}
	var amount, balance int64
	mode := ""
	if order := req.creationPrepare.Order; order != nil {
		amount, mode = order.AmountMicrocredits, order.BillingMode
		account, e := s.repo.CreditAccount(userID)
		if e != nil {
			return nil, e
		}
		balance = account.AvailableMicrocredits + account.VideoAvailableMicrocredits
	}
	return map[string]any{"quoteId": r.QuoteID, "expires": r.Expires, "signature": v.signature, "maxChargeMicrocredits": amount, "balanceMicrocredits": balance, "billingMode": mode, "durationMs": ms, "width": info.Width, "height": info.Height, "fps": info.FPS, "fpsBand": cfg["fpsBand"], "resize": resize}, nil
}
