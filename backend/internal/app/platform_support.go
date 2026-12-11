package app

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"strings"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"

	_ "golang.org/x/image/webp"
)

const (
	platformSupportSettingKey     = "platform_support"
	PlatformSupportQRCodeMaxBytes = 1 << 20
	platformSupportQRCodeMaxSide  = 2048
)

type PlatformSupportSetting struct {
	Enabled       bool   `json:"enabled"`
	QRCodeDataURL string `json:"qrCodeDataUrl"`
}

func (s *Service) AdminPlatformSupport(actor *model.User) (PlatformSupportSetting, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return PlatformSupportSetting{}, err
	}
	return s.readPlatformSupport()
}

func (s *Service) UpdatePlatformSupport(actor *model.User, value PlatformSupportSetting) (PlatformSupportSetting, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return PlatformSupportSetting{}, err
	}
	if value.Enabled && value.QRCodeDataURL == "" {
		return PlatformSupportSetting{}, BadAuthRequest("启用平台客服前，请上传客服二维码")
	}
	if value.QRCodeDataURL != "" {
		mimeType, data, err := decodePlatformSupportQRCode(value.QRCodeDataURL)
		if err != nil {
			return PlatformSupportSetting{}, err
		}
		config, format, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || "image/"+format != mimeType || config.Width <= 0 || config.Height <= 0 || config.Width > platformSupportQRCodeMaxSide || config.Height > platformSupportQRCodeMaxSide {
			return PlatformSupportSetting{}, BadAuthRequest("请上传尺寸不超过 2048 × 2048 像素的有效二维码图片")
		}
		if _, _, err := image.Decode(bytes.NewReader(data)); err != nil {
			return PlatformSupportSetting{}, BadAuthRequest("二维码图片无法读取")
		}
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return PlatformSupportSetting{}, err
	}
	event, err := newAdminAuditEvent(actor, "platform_support.update", "system_setting", platformSupportSettingKey, "更新平台客服设置", map[string]bool{"enabled": value.Enabled, "hasQRCode": value.QRCodeDataURL != ""})
	if err != nil {
		return PlatformSupportSetting{}, err
	}
	if err := s.repo.Transaction(func(tx *repository.Repository) error {
		setting, err := tx.SystemSettingOptional(platformSupportSettingKey)
		if err != nil {
			return err
		}
		if setting == nil {
			setting = &model.SystemSetting{Key: platformSupportSettingKey}
		}
		setting.ValueJSON = string(encoded)
		setting.UpdatedBy = actor.ID
		if err := tx.SaveSystemSetting(setting); err != nil {
			return err
		}
		return tx.AppendAdminAudit(event)
	}); err != nil {
		return PlatformSupportSetting{}, err
	}
	return value, nil
}

func (s *Service) PublicPlatformSupportEnabled() (bool, error) {
	value, err := s.readPlatformSupport()
	return value.Enabled && value.QRCodeDataURL != "", err
}

func (s *Service) PublicPlatformSupportQRCode() (string, []byte, error) {
	value, err := s.readPlatformSupport()
	if err != nil {
		return "", nil, err
	}
	if !value.Enabled || value.QRCodeDataURL == "" {
		return "", nil, NotFound("平台客服暂未开放")
	}
	return decodePlatformSupportQRCode(value.QRCodeDataURL)
}

func (s *Service) readPlatformSupport() (PlatformSupportSetting, error) {
	var value PlatformSupportSetting
	setting, err := s.repo.SystemSettingOptional(platformSupportSettingKey)
	if err != nil || setting == nil {
		return value, err
	}
	err = json.Unmarshal([]byte(setting.ValueJSON), &value)
	return value, err
}

func decodePlatformSupportQRCode(dataURL string) (string, []byte, error) {
	prefix, payload, _ := strings.Cut(dataURL, ",")
	var mimeType string
	switch prefix {
	case "data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64":
		mimeType = prefix[len("data:") : len(prefix)-len(";base64")]
	default:
		return "", nil, BadAuthRequest("二维码仅支持 PNG、JPG 或 WebP 图片")
	}
	if len(payload) > base64.StdEncoding.EncodedLen(PlatformSupportQRCodeMaxBytes) {
		return "", nil, BadAuthRequest("二维码图片不能超过 1 MB")
	}
	data, err := base64.StdEncoding.DecodeString(payload)
	if err != nil || len(data) == 0 {
		return "", nil, BadAuthRequest("二维码图片无法读取")
	}
	if len(data) > PlatformSupportQRCodeMaxBytes {
		return "", nil, BadAuthRequest("二维码图片不能超过 1 MB")
	}
	return mimeType, data, nil
}
