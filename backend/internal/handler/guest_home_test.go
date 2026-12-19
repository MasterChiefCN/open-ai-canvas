package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/platform"
)

func TestGuestHomeEntries(t *testing.T) {
	router, svc, _, _ := newDiscoverHandlerTestRouter(t)
	registerVideoToolRoutes(router.Group("/api"), svc)
	get := func(path string, want int) json.RawMessage {
		t.Helper()
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api"+path, nil))
		if res.Code != want {
			t.Fatalf("%s: %d %s", path, res.Code, res.Body.String())
		}
		if want != http.StatusOK {
			return nil
		}
		var body struct {
			Data json.RawMessage `json:"data"`
		}
		if res.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(res.Body.Bytes(), &body) != nil {
			t.Fatalf("unexpected public response: %s", res.Body.String())
		}
		return body.Data
	}
	get("/features", http.StatusUnauthorized)
	get("/workbench/video-tools", http.StatusUnauthorized)
	if got := string(get("/public/video-tool-shortcuts", http.StatusOK)); got != "[]" {
		t.Fatalf("disabled workbench exposed %s", got)
	}
	admin := &model.User{ID: "guest-settings-admin", Role: model.UserRoleAdmin}
	flags := platform.DefaultFeatureAvailability()
	flags.ImageWorkbenchEnabled, flags.VideoWorkbenchEnabled, flags.EcommerceEnabled = true, true, true
	flags.ShortDramaEnabled, flags.PluginCenterEnabled, flags.TaskCenterEnabled = false, false, false
	flags.HomeHallMode, flags.InspirationSourcesVisible = platform.HomeHallModeBoth, false
	if _, err := svc.UpdateFeatureAvailability(admin, flags); err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(get("/public/home-hall", http.StatusOK), &got); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{
		"homeHallMode": "both", "inspirationSourcesVisible": false,
		"imageWorkbenchEnabled": true, "videoWorkbenchEnabled": true, "ecommerceEnabled": true,
		"shortDramaEnabled": false, "pluginCenterEnabled": false, "taskCenterEnabled": false,
		"teamsEnabled": false, "creditsEnabled": true,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("public home flags: got %v, want %v", got, want)
	}
	if got := string(get("/public/video-tool-shortcuts", http.StatusOK)); got != "[]" {
		t.Fatalf("unconfigured models exposed %s", got)
	}
}
