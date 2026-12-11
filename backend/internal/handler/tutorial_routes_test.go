package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"yingce/backend/internal/auth"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestSidebarTutorialSettings(t *testing.T) {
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
	if err := db.AutoMigrate(&model.User{}, &model.AuthSession{}, &model.SystemSetting{}, &model.AdminAuditEvent{}); err != nil {
		t.Fatal(err)
	}
	for _, role := range []model.UserRole{model.UserRoleAdmin, model.UserRoleUser} {
		id := string(role)
		if err := db.Create(&model.User{ID: id, Username: id, Email: id + "@example.invalid", Role: role, Status: model.UserStatusActive}).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&model.AuthSession{ID: id, UserID: id, TokenHash: auth.HashToken("fixture-token"), ExpiresAt: time.Now().Add(time.Hour)}).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Create(&model.SystemSetting{Key: "feature_availability", ValueJSON: `{"imageWorkbenchEnabled":true}`}).Error; err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	RegisterFeatureAvailabilityRoutes(router.Group("/api"), service.New(repository.New(db), t.TempDir()))

	const adminPath = "/api/admin/settings/features"
	const publicPath = "/api/public/tutorial"
	call := func(method, path, body, actor string, status int) (data struct {
		URL      string                      `json:"url"`
		Features service.FeatureAvailability `json:"features"`
	}) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if actor != "" {
			req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: actor + ".fixture-token"})
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, w.Code, status, w.Body.String())
		}
		if path == publicPath && w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("public tutorial link must be refreshed")
		}
		if status == http.StatusOK {
			var envelope struct {
				Code int             `json:"code"`
				Data json.RawMessage `json:"data"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil || envelope.Code != 0 {
				t.Fatalf("response envelope: %s", w.Body.String())
			}
			if err := json.Unmarshal(envelope.Data, &data); err != nil {
				t.Fatal(err)
			}
		}
		return data
	}

	admin := string(model.UserRoleAdmin)
	patch := func(body string, status int) service.FeatureAvailability {
		t.Helper()
		return call(http.MethodPatch, adminPath, body, admin, status).Features
	}
	assertPublicURL := func(want string) {
		t.Helper()
		if got := call(http.MethodGet, publicPath, "", "", http.StatusOK).URL; got != want {
			t.Fatalf("public tutorial URL = %q, want %q", got, want)
		}
	}

	assertPublicURL("")
	for _, body := range []string{
		`{"tutorialEnabled":true}`,
		`{"tutorialEnabled":true,"tutorialUrl":"javascript:alert(1)"}`,
		`{"tutorialEnabled":true,"tutorialUrl":"//example.com"}`,
		`{"tutorialEnabled":true,"tutorialUrl":"https://name:secret@example.com"}`,
		`{"tutorialEnabled":true,"tutorialUrl":"https://example.com:65536"}`,
	} {
		patch(body, http.StatusBadRequest)
	}
	call(http.MethodPatch, adminPath, `{"tutorialEnabled":true,"tutorialUrl":"https://example.com"}`, string(model.UserRoleUser), http.StatusForbidden)
	assertPublicURL("")

	const firstURL = "https://example.com/guide?a=1#intro"
	enabled := patch(`{"tutorialEnabled":true,"tutorialUrl":"  https://example.com/guide?a=1#intro  "}`, http.StatusOK)
	if !enabled.TutorialEnabled || enabled.TutorialURL != firstURL || !enabled.ImageWorkbenchEnabled {
		t.Fatalf("saved settings: %#v", enabled)
	}
	assertPublicURL(firstURL)

	const secondURL = "http://example.com/new-guide"
	patch(`{"tutorialUrl":"http://example.com/new-guide"}`, http.StatusOK)
	assertPublicURL(secondURL)
	patch(`{"tutorialUrl":""}`, http.StatusBadRequest)
	assertPublicURL(secondURL)

	patch(`{"tutorialEnabled":false}`, http.StatusOK)
	assertPublicURL("")
	saved := call(http.MethodGet, adminPath, "", admin, http.StatusOK).Features
	if saved.TutorialEnabled || saved.TutorialURL != secondURL {
		t.Fatalf("disabled settings: %#v", saved)
	}
	patch(`{"tutorialEnabled":true}`, http.StatusOK)
	assertPublicURL(secondURL)
}
