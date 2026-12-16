package database

import (
	"encoding/json"
	"fmt"
	"testing"

	"yingce/backend/internal/model"
)

func TestMigrateVideoToolAssetTitles(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: ":memory:"})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Task{}, &model.Asset{}); err != nil {
		t.Fatal(err)
	}
	const old = "火山 MediaKit 视频处理工具"
	for _, op := range []string{"enhance", "watermark_remove", "subtitle_erase", "text_to_video"} {
		task := model.Task{ID: op, UserID: "owner", Type: "canvas_video", WorkbenchKind: "video", Operation: op, Prompt: old}
		if err := db.Create(&task).Error; err != nil {
			t.Fatal(err)
		}
	}
	cases := []struct{ task, owner, title, want string }{
		{"enhance", "owner", old, "画质增强成片"},
		{"watermark_remove", "owner", old, "去水印成片"},
		{"subtitle_erase", "owner", old, "去字幕成片"},
		{"enhance", "owner", "自定义标题", "自定义标题"},
		{"enhance", "other", old, old},
		{"text_to_video", "owner", old, old},
		{"missing", "owner", old, old},
	}
	for i, tc := range cases {
		payload := fmt.Sprintf(`{"title":%q,"metadata":{"source":"generation-task","taskId":%q},"data":{"storageKey":"resource:original"}}`, tc.title, tc.task)
		asset := model.Asset{ID: fmt.Sprint(i), Kind: "video", UserID: tc.owner, Title: tc.title, PayloadJSON: payload}
		if err := db.Create(&asset).Error; err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := migrateVideoToolAssetTitles(db); err != nil {
			t.Fatal(err)
		}
	}
	for i, tc := range cases {
		var asset model.Asset
		if err := db.First(&asset, "id = ?", fmt.Sprint(i)).Error; err != nil {
			t.Fatal(err)
		}
		var payload struct {
			Title string
			Data  struct{ StorageKey string }
		}
		if err := json.Unmarshal([]byte(asset.PayloadJSON), &payload); err != nil || asset.Title != tc.want || payload.Title != tc.want || payload.Data.StorageKey != "resource:original" {
			t.Errorf("case %d: got %q, payload %s, want %q", i, asset.Title, asset.PayloadJSON, tc.want)
		}
	}
}
