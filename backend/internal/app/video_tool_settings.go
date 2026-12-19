package app

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

const (
	subtitleOp           = "subtitle_erase"
	watermarkOp          = "watermark_remove"
	subtitleProtocol     = "volcengine-mediakit-subtitle-erase"
	watermarkProtocol    = "volcengine-mediakit-watermark-remove"
	standardProtocol     = "volcengine-mediakit-enhance-standard"
	proProtocol          = "volcengine-mediakit-enhance-pro"
	videoToolSettingsKey = "workbench.video-tools.v1"
	videoToolMaxSeconds  = 300
)

var videoToolProtocols = []string{subtitleProtocol, watermarkProtocol, standardProtocol, proProtocol}
var videoToolResolutions = []string{"720p", "1080p", "2k", "4k"}

func videoToolOperation(protocol string) string {
	switch protocol {
	case subtitleProtocol:
		return subtitleOp
	case watermarkProtocol:
		return watermarkOp
	case standardProtocol, proProtocol:
		return VideoProcessingOperationEnhance
	}
	return ""
}
func isVideoToolOperation(op string) bool {
	return op == subtitleOp || op == watermarkOp || op == VideoProcessingOperationEnhance
}

type VideoToolBinding struct {
	ChannelID string `json:"channelId,omitempty"`
	ModelID   string `json:"modelId,omitempty"`
	Enabled   bool   `json:"enabled"`
}
type VideoToolSetting struct {
	Home              bool             `json:"home"`
	MaxSeconds        int              `json:"maxSeconds"`
	MaxRegions        int              `json:"maxRegions,omitempty"`
	Standard          VideoToolBinding `json:"standard"`
	Pro               VideoToolBinding `json:"pro"`
	DefaultVersion    string           `json:"defaultVersion,omitempty"`
	DefaultResolution string           `json:"defaultResolution,omitempty"`
	FPS               []int            `json:"fps,omitempty"`
}
type VideoToolSettings map[string]VideoToolSetting

func (s *Service) loadVideoTools() (VideoToolSettings, error) {
	settings := VideoToolSettings{
		subtitleOp:                      {Home: true, MaxSeconds: videoToolMaxSeconds, MaxRegions: 1},
		watermarkOp:                     {Home: true, MaxSeconds: videoToolMaxSeconds, MaxRegions: 20},
		VideoProcessingOperationEnhance: {Home: true, MaxSeconds: videoToolMaxSeconds, DefaultVersion: "standard", DefaultResolution: "auto", FPS: []int{30, 60}},
	}
	row, err := s.repo.SystemSettingOptional(videoToolSettingsKey)
	if err != nil {
		return nil, err
	}
	if row != nil {
		if err = json.Unmarshal([]byte(row.ValueJSON), &settings); err != nil {
			return nil, err
		}
	}
	return settings, nil
}

func videoToolProtocol(op string, pro bool) string {
	if op == VideoProcessingOperationEnhance {
		if pro {
			return proProtocol
		}
		return standardProtocol
	}
	if !pro && op == subtitleOp {
		return subtitleProtocol
	}
	if !pro && op == watermarkOp {
		return watermarkProtocol
	}
	return ""
}

func (s *Service) videoToolModel(binding VideoToolBinding, protocol string, access *userGroupAccess) (*model.ChannelModel, error) {
	if protocol == "" || binding.ChannelID == "" || binding.ModelID == "" {
		return nil, BadAuthRequest("请先绑定对应的视频处理模型")
	}
	if access != nil {
		if err := access.requireChannel(binding.ChannelID); err != nil {
			return nil, err
		}
	}
	item, err := s.repo.ChannelModelByID(binding.ChannelID, binding.ModelID)
	if err != nil || string(item.Protocol) != protocol || item.Capability != "video" {
		return nil, BadAuthRequest("视频工具绑定的模型不存在或协议不匹配")
	}
	if !binding.Enabled {
		return item, nil
	}
	channel, err := s.repo.SystemChannel(binding.ChannelID)
	if err != nil || !channel.Enabled || strings.TrimSpace(channel.APIKey) == "" || !item.Enabled || !item.PriceConfigured {
		return nil, BadAuthRequest("请先配置渠道密钥和模型价格并启用渠道与模型")
	}
	meta, ok := s.protocolMetadata(protocol)
	if !ok || !meta.Enabled || meta.UnavailableReason != "" || !meta.Kind.IsProcessing() {
		return nil, BadAuthRequest("请先安装并启用火山 MediaKit 视频工具插件")
	}
	return item, nil
}

func (s *Service) PublicVideoTools(userID string) (VideoToolSettings, error) {
	if err := s.RequireFeature(FeatureVideoWorkbench); err != nil {
		return VideoToolSettings{}, nil
	}
	access, err := s.userGroupAccess(userID)
	if err != nil {
		return nil, err
	}
	return s.visibleVideoTools(access)
}

// GuestVideoToolShortcuts 只返回允许在首页展示的操作名，不公开模型绑定和处理参数。
func (s *Service) GuestVideoToolShortcuts() ([]string, error) {
	shortcuts := []string{}
	if err := s.RequireFeature(FeatureVideoWorkbench); err != nil {
		return shortcuts, nil
	}
	access, err := s.guestCatalogAccess()
	if err != nil {
		return nil, err
	}
	tools, err := s.visibleVideoTools(access)
	if err != nil {
		return nil, err
	}
	for _, op := range []string{subtitleOp, watermarkOp, VideoProcessingOperationEnhance} {
		if tools[op].Home {
			shortcuts = append(shortcuts, op)
		}
	}
	return shortcuts, nil
}

func (s *Service) visibleVideoTools(access *userGroupAccess) (VideoToolSettings, error) {
	settings, err := s.loadVideoTools()
	if err != nil {
		return nil, err
	}
	result := VideoToolSettings{}
	for op, tool := range settings {
		for _, pro := range []bool{false, true} {
			b := &tool.Standard
			if pro {
				b = &tool.Pro
			}
			enabled := b.Enabled
			if enabled {
				_, e := s.videoToolModel(*b, videoToolProtocol(op, pro), access)
				enabled = e == nil
			}
			*b = VideoToolBinding{Enabled: enabled}
		}
		if tool.Standard.Enabled || tool.Pro.Enabled {
			if !tool.Standard.Enabled {
				tool.DefaultVersion = "pro"
			} else if !tool.Pro.Enabled && op == VideoProcessingOperationEnhance {
				tool.DefaultVersion = "standard"
			}
			result[op] = tool
		}
	}
	return result, nil
}

func (s *Service) AdminVideoTools(actor *model.User) (map[string]any, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	settings, err := s.loadVideoTools()
	if err != nil {
		return nil, err
	}
	channels, err := s.repo.SystemChannels(true)
	if err != nil {
		return nil, err
	}
	options := []map[string]any{}
	models := []map[string]any{}
	for _, ch := range channels {
		options = append(options, map[string]any{"id": ch.ID, "name": ch.Name, "enabled": ch.Enabled})
		items, e := s.repo.ChannelModels(ch.ID, true)
		if e != nil {
			return nil, e
		}
		for _, m := range items {
			if op := videoToolOperation(string(m.Protocol)); op != "" {
				models = append(models, map[string]any{"id": m.ID, "channelId": ch.ID, "name": ch.Name + " / " + m.DisplayName, "modelKey": m.ModelKey, "operation": op, "pro": m.Protocol == proProtocol, "enabled": m.Enabled && ch.Enabled && m.PriceConfigured})
			}
		}
	}
	return map[string]any{"settings": settings, "channels": options, "models": models}, nil
}

func (s *Service) SaveVideoTools(actor *model.User, settings VideoToolSettings) error {
	if err := s.RequireAdmin(actor); err != nil {
		return err
	}
	if len(settings) != 3 {
		return BadAuthRequest("请提交三项视频工具设置")
	}
	for op, t := range settings {
		if op == VideoProcessingOperationEnhance {
			if (t.DefaultVersion != "standard" && t.DefaultVersion != "pro") || (t.DefaultResolution != "auto" && !slices.Contains(videoToolResolutions, t.DefaultResolution)) {
				return BadAuthRequest("请选择有效的默认版本和分辨率")
			}
			if len(t.FPS) > 2 {
				return BadAuthRequest("补帧选项无效")
			}
			for _, fps := range t.FPS {
				if fps != 30 && fps != 60 {
					return BadAuthRequest("仅支持补帧至 30 或 60 fps")
				}
			}
		} else if !isVideoToolOperation(op) || t.Pro != (VideoToolBinding{}) || t.MaxRegions < 1 || t.MaxRegions > 20 || op == subtitleOp && t.MaxRegions != 1 {
			return BadAuthRequest("字幕仅限单框，水印支持 1 到 20 个选框")
		}
		if t.MaxSeconds < 1 || t.MaxSeconds > videoToolMaxSeconds {
			return BadAuthRequest("视频时长上限超出接口支持范围")
		}
		for _, pro := range []bool{false, true} {
			b := t.Standard
			if pro {
				b = t.Pro
			}
			if b != (VideoToolBinding{}) {
				if _, err := s.videoToolModel(b, videoToolProtocol(op, pro), nil); err != nil {
					return err
				}
			}
		}
	}
	raw, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	if err = s.repo.SaveSystemSetting(&model.SystemSetting{Key: videoToolSettingsKey, ValueJSON: string(raw), UpdatedBy: actor.ID}); err != nil {
		return err
	}
	return s.appendAdminAudit(actor, "video_tools.update", "system_setting", videoToolSettingsKey, "更新视频处理工具设置", map[string]any{"settings": settings})
}

// 模板只补齐缺失模型。渠道凭证和已编辑的价格都不会被覆盖。
func (s *Service) ImportVideoTools(actor *model.User, channelID string) (int, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return 0, err
	}
	if _, err := s.repo.AdminSystemChannel(channelID); err != nil {
		return 0, err
	}
	for _, id := range videoToolProtocols {
		if meta, ok := s.protocolMetadata(id); !ok || !meta.Enabled || meta.UnavailableReason != "" || !meta.Kind.IsProcessing() {
			return 0, BadAuthRequest("请先启用包含四个视频工具协议的火山 MediaKit 插件")
		}
	}
	added := 0
	names := []string{"去字幕", "去水印", "画质增强 · 标准版", "画质增强 · 专业版"}
	for i, id := range videoToolProtocols {
		key := strings.TrimPrefix(id, "volcengine-")
		if _, err := s.repo.ChannelModelByKeyIncludingDisabled(channelID, key); err == nil {
			continue
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return added, err
		}
		enabled, disabled := true, false
		tiers := []ChannelModelPriceTierRequest{}
		add := func(sel map[string]string, price int64) {
			tiers = append(tiers, ChannelModelPriceTierRequest{Selector: sel, BillingMode: "per_minute", ProviderModelKey: key, UnitPriceMicrocredits: price, Enabled: &enabled, PriceConfigured: true})
		}
		if i < 2 {
			add(map[string]string{}, 12*CreditScale)
		} else {
			base := 9 * CreditScale
			if id == proProtocol {
				base *= 10
			}
			for j, res := range videoToolResolutions {
				for k, band := range videoProcessingFPSBands {
					add(map[string]string{"vquality": res, "fpsBand": band}, base<<uint(j+k))
				}
			}
		}
		_, err := s.SaveAdminChannelModel(actor, channelID, "", ChannelModelRequest{ModelKey: key, ProviderModelKey: key, DisplayName: names[i], Protocol: id, Capability: "video", BillingMode: "per_minute", PriceConfigured: true, Enabled: &disabled, CapabilityConfig: DefaultModelCapabilityConfigForModel(id, key), PriceTiers: tiers})
		if err != nil {
			return added, err
		}
		added++
	}
	return added, nil
}
