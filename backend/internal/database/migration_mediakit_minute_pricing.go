package database

import (
	"encoding/json"
	"errors"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

// 只改工作台四个协议的当前价格和能力。订单已快照单价及单位，历史和在途订单沿用原值。
func migrateMediaKitMinutePricing(tx *gorm.DB) error {
	if tx.Migrator().HasTable(&model.ChannelModel{}) && tx.Migrator().HasTable(&model.ChannelModelPriceTier{}) {
		if err := migrateMediaKitModelPrices(tx); err != nil {
			return err
		}
	}
	if !tx.Migrator().HasTable(&model.SystemSetting{}) {
		return nil
	}
	return migrateMediaKitToolSettings(tx)
}

func migrateMediaKitModelPrices(tx *gorm.DB) error {
	protocols := []string{
		"volcengine-mediakit-subtitle-erase", "volcengine-mediakit-watermark-remove",
		"volcengine-mediakit-enhance-standard", "volcengine-mediakit-enhance-pro",
	}
	var items []model.ChannelModel
	if err := tx.Where("capability = ? AND protocol IN ?", "video", protocols).Find(&items).Error; err != nil {
		return err
	}
	for _, item := range items {
		tiers := tx.Model(&model.ChannelModelPriceTier{}).
			Where("channel_model_id = ? AND billing_mode = ?", item.ID, "per_second").
			Updates(map[string]any{
				"billing_mode":                                 "per_minute",
				"unit_price_microcredits":                      gorm.Expr("unit_price_microcredits * 60"),
				"cost_unit_price_microcredits":                 gorm.Expr("cost_unit_price_microcredits * 60"),
				"reference_video_unit_price_microcredits":      gorm.Expr("reference_video_unit_price_microcredits * 60"),
				"cost_reference_video_unit_price_microcredits": gorm.Expr("cost_reference_video_unit_price_microcredits * 60"),
				"price_version":                                gorm.Expr("price_version + 1"),
			})
		if tiers.Error != nil {
			return tiers.Error
		}
		updates := map[string]any{}
		if item.BillingMode == "per_second" {
			updates["billing_mode"] = "per_minute"
			updates["unit_price_microcredits"] = gorm.Expr("unit_price_microcredits * 60")
		}
		if tiers.RowsAffected > 0 || item.BillingMode == "per_second" {
			updates["price_version"] = gorm.Expr("price_version + 1")
		}
		if item.CapabilityConfigJSON != "" {
			var config map[string]any
			if err := json.Unmarshal([]byte(item.CapabilityConfigJSON), &config); err != nil {
				return err
			}
			video, _ := config["video"].(map[string]any)
			duration, _ := video["duration"].(map[string]any)
			processing, _ := video["processing"].(map[string]any)
			if duration["max"] == float64(30) || processing["maxSourceSeconds"] == float64(30) {
				if duration["max"] == float64(30) {
					duration["max"] = 300
				}
				if processing["maxSourceSeconds"] == float64(30) {
					processing["maxSourceSeconds"] = 300
				}
				encoded, err := json.Marshal(config)
				if err != nil {
					return err
				}
				updates["capability_config_json"] = string(encoded)
				updates["capability_version"] = gorm.Expr("capability_version + 1")
			}
		}
		if len(updates) > 0 {
			if err := tx.Model(&item).Updates(updates).Error; err != nil {
				return err
			}
		}
	}

	return nil
}

func migrateMediaKitToolSettings(tx *gorm.DB) error {
	var setting model.SystemSetting
	err := tx.First(&setting, "key = ?", "workbench.video-tools.v1").Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	var settings map[string]map[string]any
	if err := json.Unmarshal([]byte(setting.ValueJSON), &settings); err != nil {
		return err
	}
	changed := false
	for _, op := range []string{"subtitle_erase", "watermark_remove"} {
		if settings[op]["maxSeconds"] == float64(30) {
			settings[op]["maxSeconds"] = 300
			changed = true
		}
	}
	if !changed {
		return nil
	}
	encoded, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	return tx.Model(&setting).Update("value_json", string(encoded)).Error
}
