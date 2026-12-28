package repository

import (
	"errors"
	"time"

	"yingce/backend/internal/model"

	"gorm.io/gorm"
)

var ErrWorkbenchHistoryTaskActive = errors.New("workbench history contains an unfinished task")

func workbenchTaskKind(query *gorm.DB, kind string) *gorm.DB {
	query = query.Where("type = ?", "canvas_"+kind)
	if query.Dialector.Name() == "postgres" {
		return query.Where("(workbench_kind = ? OR (NULLIF(input_json, '')::jsonb -> 'metadata' ->> 'source' = 'workbench' AND NULLIF(input_json, '')::jsonb -> 'metadata' ->> 'workbenchKind' = ?))", kind, kind)
	}
	return query.Where("(workbench_kind = ? OR (json_extract(CASE WHEN json_valid(input_json) THEN input_json END, '$.metadata.source') = 'workbench' AND json_extract(CASE WHEN json_valid(input_json) THEN input_json END, '$.metadata.workbenchKind') = ?))", kind, kind)
}

func (r *Repository) WorkbenchHistoryTask(userID, kind, taskID string) (model.Task, error) {
	var task model.Task
	err := workbenchTaskKind(r.db.Model(&model.Task{}), kind).
		Select("id", "input_json").First(&task, "user_id = ? AND id = ?", userID, taskID).Error
	return task, err
}

func (r *Repository) WorkbenchHistoryBatch(userID, kind, batchID string) ([]model.Task, error) {
	query := workbenchTaskKind(r.db.Model(&model.Task{}), kind).Where("user_id = ?", userID).Select("id", "input_json")
	if r.Dialect() == "postgres" {
		query = query.Where("NULLIF(input_json, '')::jsonb -> 'metadata' -> 'workbench' -> 'batch' ->> 'id' = ?", batchID)
	} else {
		query = query.Where("json_extract(CASE WHEN json_valid(input_json) THEN input_json END, '$.metadata.workbench.batch.id') = ?", batchID)
	}
	var tasks []model.Task
	err := query.Find(&tasks).Error
	return tasks, err
}

// Mark history rows atomically. A status change in another request must not leave a partially deleted batch.
func (r *Repository) DeleteWorkbenchHistoryTasks(userID string, taskIDs []string) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		terminal := []model.TaskStatus{model.TaskStatusSucceeded, model.TaskStatusFailed, model.TaskStatusCancelled}
		result := tx.Exec(`UPDATE tasks SET workbench_history_deleted_at = COALESCE(workbench_history_deleted_at, ?)
			WHERE user_id = ? AND id IN ? AND (workbench_history_deleted_at IS NOT NULL OR status IN ?)`, time.Now().UTC(), userID, taskIDs, terminal)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != int64(len(taskIDs)) {
			return ErrWorkbenchHistoryTaskActive
		}
		return nil
	})
}
