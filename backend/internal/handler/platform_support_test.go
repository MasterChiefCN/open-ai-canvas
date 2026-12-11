package handler

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/service"
)

func TestPlatformSupportSettingsAndPublicQRCode(t *testing.T) {
	router, svc, db, _ := newDiscoverHandlerTestRouter(t)
	RegisterPlatformSupportRoutes(router.Group("/api"), svc)
	admin := &model.User{ID: "support-admin", Username: "support-admin", Email: "admin@example.invalid", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	user := &model.User{ID: "support-user", Username: "support-user", Email: "user@example.invalid", Role: model.UserRoleUser, Status: model.UserStatusActive}
	for _, actor := range []*model.User{admin, user} {
		if err := db.Create(actor).Error; err != nil {
			t.Fatal(err)
		}
	}
	adminCookie := testSessionCookie(t, db, admin.ID)
	userCookie := testSessionCookie(t, db, user.ID)
	const adminPath = "/api/admin/settings/features/platform-support"
	const publicPath = "/api/public/platform-support"

	call := func(method, path, body string, cookie *http.Cookie, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			req.AddCookie(cookie)
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != status || res.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s: want %d with no-store, got %d %s", method, path, status, res.Code, res.Body.String())
		}
		return res
	}
	assertPublic := func(wantEnabled bool) {
		t.Helper()
		res := call(http.MethodGet, publicPath, "", nil, http.StatusOK)
		var payload struct {
			Data map[string]bool `json:"data"`
		}
		if err := json.Unmarshal(res.Body.Bytes(), &payload); err != nil || len(payload.Data) != 1 || payload.Data["enabled"] != wantEnabled {
			t.Fatalf("public config = %s, want enabled=%v", res.Body.String(), wantEnabled)
		}
	}
	update := func(value service.PlatformSupportSetting, status int) {
		t.Helper()
		body, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		call(http.MethodPut, adminPath, string(body), adminCookie, status)
	}

	assertPublic(false)
	call(http.MethodGet, publicPath+"/qr-code", "", nil, http.StatusNotFound)
	call(http.MethodGet, adminPath, "", nil, http.StatusUnauthorized)
	call(http.MethodGet, adminPath, "", userCookie, http.StatusForbidden)
	call(http.MethodPut, adminPath, `{"enabled":false,"qrCodeDataUrl":""}`, userCookie, http.StatusForbidden)
	call(http.MethodPut, adminPath, `{}`, adminCookie, http.StatusBadRequest)
	update(service.PlatformSupportSetting{Enabled: true}, http.StatusBadRequest)
	update(service.PlatformSupportSetting{Enabled: true, QRCodeDataURL: "data:image/png;base64,PHN2Zz4="}, http.StatusBadRequest)
	assertPublic(false)

	for _, size := range []int{2, 3} {
		var pngImage bytes.Buffer
		if err := png.Encode(&pngImage, image.NewGray(image.Rect(0, 0, size, size))); err != nil {
			t.Fatal(err)
		}
		value := service.PlatformSupportSetting{Enabled: true, QRCodeDataURL: "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngImage.Bytes())}
		update(value, http.StatusOK)
		assertPublic(true)
		res := call(http.MethodGet, publicPath+"/qr-code", "", nil, http.StatusOK)
		if res.Header().Get("Content-Type") != "image/png" || !bytes.Equal(res.Body.Bytes(), pngImage.Bytes()) {
			t.Fatal("public QR code did not match the saved image")
		}

		value.Enabled = false
		update(value, http.StatusOK)
		assertPublic(false)
		call(http.MethodGet, publicPath+"/qr-code", "", nil, http.StatusNotFound)
		var saved struct {
			Data service.PlatformSupportSetting `json:"data"`
		}
		res = call(http.MethodGet, adminPath, "", adminCookie, http.StatusOK)
		if err := json.Unmarshal(res.Body.Bytes(), &saved); err != nil || saved.Data != value {
			t.Fatalf("admin config did not retain the disabled image: %s", res.Body.String())
		}
	}
}
