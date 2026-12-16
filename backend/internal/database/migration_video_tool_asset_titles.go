package database

import (
	"encoding/json"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

// 旧成片未记录处理方式，只能通过同一用户的原任务还原。只修正未改名的生成素材。
func migrateVideoToolAssetTitles(tx *gorm.DB) error {
	const oldTitle = "火山 MediaKit 视频处理工具"
	var batch []model.Asset
	return tx.Where("kind = ? AND title = ?", "video", oldTitle).FindInBatches(&batch, 100, func(db *gorm.DB, _ int) error {
		taskIDs := make([]string, 0, len(batch))
		byAsset := make(map[string]string)
		for _, asset := range batch {
			var payload struct {
				Title    string
				Metadata struct {
					Source string
					TaskID string
				}
			}
			if json.Unmarshal([]byte(asset.PayloadJSON), &payload) != nil || payload.Title != oldTitle || payload.Metadata.Source != "generation-task" || payload.Metadata.TaskID == "" {
				continue
			}
			byAsset[asset.ID] = payload.Metadata.TaskID
			taskIDs = append(taskIDs, payload.Metadata.TaskID)
		}
		if len(taskIDs) == 0 {
			return nil
		}
		var tasks []model.Task
		if err := db.Select("id", "user_id", "operation").
			Where("id IN ? AND workbench_kind = ? AND type = ? AND prompt = ?", taskIDs, model.WorkbenchKindVideo, "canvas_video", oldTitle).
			Find(&tasks).Error; err != nil {
			return err
		}
		byID := make(map[string]model.Task, len(tasks))
		for _, task := range tasks {
			byID[task.ID] = task
		}
		for _, asset := range batch {
			task, ok := byID[byAsset[asset.ID]]
			if !ok || task.UserID != asset.UserID {
				continue
			}
			title := model.VideoToolAssetTitle(task.Operation)
			if title == "" {
				continue
			}
			var payload map[string]json.RawMessage
			if err := json.Unmarshal([]byte(asset.PayloadJSON), &payload); err != nil {
				return err
			}
			now := time.Now().UTC()
			payload["title"], _ = json.Marshal(title)
			payload["updatedAt"], _ = json.Marshal(now)
			raw, err := json.Marshal(payload)
			if err != nil {
				return err
			}
			if err := db.Model(&model.Asset{}).
				Where("id = ? AND user_id = ? AND title = ? AND payload_json = ?", asset.ID, asset.UserID, oldTitle, asset.PayloadJSON).
				UpdateColumns(map[string]any{"title": title, "payload_json": string(raw), "updated_at": now}).Error; err != nil {
				return err
			}
		}
		return nil
	}).Error
}
