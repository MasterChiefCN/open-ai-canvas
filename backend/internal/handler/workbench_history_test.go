package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"yingce/backend/internal/auth"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestWorkbenchHistoryDelete(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(database.Models()...); err != nil {
		t.Fatal(err)
	}
	const userID = "workbench-owner"
	const imagePath = "/workbench/tasks?kind=image"
	const deletePath = "/workbench/tasks/new-image?kind=image"
	batchInput := func(kind string, index, count int) string {
		return fmt.Sprintf(`{"metadata":{"source":"workbench","workbenchKind":%q,"workbench":{"batch":{"id":"batch-id","index":%d,"count":%d}}}}`, kind, index, count)
	}
	for _, record := range []any{
		&model.User{ID: userID, Username: userID, Role: model.UserRoleAdmin, Status: model.UserStatusActive},
		&model.AuthSession{ID: "history-session", UserID: userID, TokenHash: auth.HashToken("fixture-token"), ExpiresAt: time.Now().Add(time.Hour)},
		&model.Task{ID: "new-image", UserID: userID, Type: "canvas_image", WorkbenchKind: "image", Status: model.TaskStatusSucceeded, InputJSON: batchInput("image", 0, 2), ResultJSON: `{"resourceId":"output-resource"}`, CreatedAt: time.Now().Add(time.Minute)},
		&model.Task{ID: "legacy-image", UserID: userID, Type: "canvas_image", Status: model.TaskStatusQueued, InputJSON: batchInput("image", 1, 2)},
		&model.Task{ID: "invalid-batch", UserID: userID, Type: "canvas_image", WorkbenchKind: "image", Status: model.TaskStatusFailed, InputJSON: batchInput("image", 0, 0)},
		&model.Task{ID: "other-video", UserID: userID, Type: "canvas_video", WorkbenchKind: "video", Status: model.TaskStatusFailed, InputJSON: batchInput("video", 0, 2)},
		&model.Task{ID: "other-user", UserID: "other-owner", Type: "canvas_image", Status: model.TaskStatusRunning, InputJSON: batchInput("image", 0, 2)},
		&model.Task{ID: "canvas-image", UserID: userID, Type: "canvas_image", Status: model.TaskStatusFailed, InputJSON: `{"metadata":{"source":"canvas"}}`},
		&model.Resource{ID: "output-resource", UserID: userID, Kind: "image", Status: model.ResourceStatusReady},
		&model.BillingOrder{ID: "output-bill", TaskID: "new-image", UserID: userID, Status: model.BillingStatusSettled},
	} {
		if err := db.Create(record).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc := service.New(repository.New(db), t.TempDir())
	t.Cleanup(func() { _ = svc.Close() })
	router := gin.New()
	RegisterWorkbenchRoutes(router.Group("/api"), svc)
	request := func(method, path string, loggedIn bool, want int) []byte {
		t.Helper()
		req := httptest.NewRequest(method, "/api"+path, nil)
		if loggedIn {
			req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: "history-session.fixture-token"})
		}
		out := httptest.NewRecorder()
		router.ServeHTTP(out, req)
		if out.Code != want {
			t.Fatalf("%s %s: status=%d, want=%d: %s", method, path, out.Code, want, out.Body.String())
		}
		return out.Body.Bytes()
	}
	listIDs := func(path string) []string {
		t.Helper()
		var list struct{ Data []struct{ ID string } }
		if err := json.Unmarshal(request(http.MethodGet, path, true, http.StatusOK), &list); err != nil {
			t.Fatal(err)
		}
		var ids []string
		for _, item := range list.Data {
			ids = append(ids, item.ID)
		}
		slices.Sort(ids)
		return ids
	}
	request(http.MethodDelete, deletePath, false, http.StatusUnauthorized)
	request(http.MethodDelete, "/workbench/tasks/other-user?kind=image", true, http.StatusNotFound)
	request(http.MethodDelete, "/workbench/tasks/canvas-image?kind=image", true, http.StatusNotFound)
	request(http.MethodDelete, "/workbench/tasks/new-image?kind=video", true, http.StatusNotFound)
	request(http.MethodDelete, deletePath, true, http.StatusConflict)
	if got := listIDs(imagePath); !slices.Equal(got, []string{"invalid-batch", "legacy-image", "new-image"}) {
		t.Fatalf("conflict should leave both batch items visible: %v", got)
	}
	if err := db.Model(&model.Task{}).Where("id = ?", "legacy-image").Update("status", model.TaskStatusCancelled).Error; err != nil {
		t.Fatal(err)
	}
	if got := listIDs(imagePath + "&pageSize=1"); !slices.Equal(got, []string{"new-image"}) {
		t.Fatalf("expected the batch to extend beyond the visible page: %v", got)
	}
	for range 2 {
		var result struct {
			Data struct{ DeletedTaskIDs []string }
		}
		if err := json.Unmarshal(request(http.MethodDelete, deletePath, true, http.StatusOK), &result); err != nil {
			t.Fatal(err)
		}
		slices.Sort(result.Data.DeletedTaskIDs)
		if !slices.Equal(result.Data.DeletedTaskIDs, []string{"legacy-image", "new-image"}) {
			t.Fatalf("deleted task IDs: %v", result.Data.DeletedTaskIDs)
		}
	}
	if got := listIDs(imagePath); !slices.Equal(got, []string{"invalid-batch"}) {
		t.Fatalf("after image history deletion: %v", got)
	}
	if got := listIDs("/workbench/tasks?kind=video"); !slices.Equal(got, []string{"other-video"}) {
		t.Fatalf("image deletion affected video history: %v", got)
	}
	request(http.MethodDelete, "/workbench/tasks/other-video?kind=video", true, http.StatusOK)
	request(http.MethodDelete, "/workbench/tasks/invalid-batch?kind=image", true, http.StatusOK)
	for _, record := range []any{&model.Task{ID: "new-image"}, &model.Resource{ID: "output-resource"}, &model.BillingOrder{ID: "output-bill"}} {
		if err := db.First(record).Error; err != nil {
			t.Fatalf("linked record was not preserved: %v", err)
		}
	}
}
