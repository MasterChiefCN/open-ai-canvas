package handler

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"yingce/backend/internal/auth"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"
)

func TestAuthBearerSessionLifecycleAndCookiePrecedence(t *testing.T) {
	router, _, _ := profileHandlerFixture(t)

	// 1. 普通网页登录不携带 X-Canvas-Auth-Mode: bearer，只下发 HttpOnly Cookie，不应在 JSON 中下发 sessionToken
	webReq := httptest.NewRequest(
		http.MethodPost,
		"/api/auth/login",
		strings.NewReader(`{"username":"profile-user","password":"old-password","acceptedTerms":true}`),
	)
	webReq.Header.Set("Content-Type", "application/json")
	webRec := httptest.NewRecorder()
	router.ServeHTTP(webRec, webReq)
	if webRec.Code != http.StatusOK {
		t.Fatalf("web login status=%d body=%s", webRec.Code, webRec.Body.String())
	}
	var webEnvelope struct {
		Code int            `json:"code"`
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(webRec.Body.Bytes(), &webEnvelope); err != nil {
		t.Fatal(err)
	}
	if _, exists := webEnvelope.Data["sessionToken"]; exists {
		t.Fatalf("standard web login should not expose sessionToken in JSON: %+v", webEnvelope.Data)
	}
	var webCookieValue string
	for _, c := range webRec.Result().Cookies() {
		if c.Name == service.SessionCookieName {
			webCookieValue = c.Value
		}
	}
	if webCookieValue == "" {
		t.Fatal("web login did not set session cookie")
	}

	// 2. 原生 App 显式请求 Bearer 模式，只返回 sessionToken 与 Cache-Control: no-store，不再顺带下发 Cookie
	appReq := httptest.NewRequest(
		http.MethodPost,
		"/api/auth/login",
		strings.NewReader(`{"username":"profile-user","password":"old-password","acceptedTerms":true}`),
	)
	appReq.Header.Set("Content-Type", "application/json")
	appReq.Header.Set("X-Canvas-Auth-Mode", "bearer")
	appRec := httptest.NewRecorder()
	router.ServeHTTP(appRec, appReq)
	if appRec.Code != http.StatusOK {
		t.Fatalf("bearer login status=%d body=%s", appRec.Code, appRec.Body.String())
	}
	if got := appRec.Header().Get("Cache-Control"); !strings.Contains(got, "no-store") {
		t.Fatalf("bearer login missing no-store cache header: %q", got)
	}
	if cookies := appRec.Result().Cookies(); len(cookies) != 0 {
		t.Fatalf("bearer login must not set cookies, got %d cookie(s): %+v", len(cookies), cookies)
	}
	var appEnvelope struct {
		Code int `json:"code"`
		Data struct {
			User struct {
				ID       string `json:"id"`
				Username string `json:"username"`
			} `json:"user"`
			SessionToken      string `json:"sessionToken"`
			SessionMaxAgeSecs int    `json:"sessionMaxAgeSecs"`
		} `json:"data"`
	}
	if err := json.Unmarshal(appRec.Body.Bytes(), &appEnvelope); err != nil {
		t.Fatal(err)
	}
	if appEnvelope.Data.SessionToken == "" || appEnvelope.Data.SessionMaxAgeSecs <= 0 {
		t.Fatalf("bearer login missing token fields: %+v", appEnvelope.Data)
	}

	// 3. 仅携带 Authorization: Bearer（无 Cookie）可正常读取会话
	sessReq := httptest.NewRequest(http.MethodGet, "/api/auth/session", nil)
	sessReq.Header.Set("Authorization", "Bearer "+appEnvelope.Data.SessionToken)
	sessRec := httptest.NewRecorder()
	router.ServeHTTP(sessRec, sessReq)
	if sessRec.Code != http.StatusOK {
		t.Fatalf("bearer session status=%d body=%s", sessRec.Code, sessRec.Body.String())
	}
	var sessEnvelope struct {
		Data struct {
			User *struct {
				ID       string `json:"id"`
				Username string `json:"username"`
			} `json:"user"`
		} `json:"data"`
	}
	if err := json.Unmarshal(sessRec.Body.Bytes(), &sessEnvelope); err != nil {
		t.Fatal(err)
	}
	if sessEnvelope.Data.User == nil || sessEnvelope.Data.User.Username != "profile-user" {
		t.Fatalf("bearer session failed to authenticate user: %s", sessRec.Body.String())
	}

	// 4. 同时存在 Cookie 与自定义上游 Authorization Bearer 时，Cookie 优先（不干扰自定义渠道代理）
	mixedReq := httptest.NewRequest(http.MethodGet, "/api/auth/session", nil)
	mixedReq.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: webCookieValue})
	mixedReq.Header.Set("Authorization", "Bearer sk-unrelated-upstream-key")
	mixedRec := httptest.NewRecorder()
	router.ServeHTTP(mixedRec, mixedReq)
	if mixedRec.Code != http.StatusOK {
		t.Fatalf("mixed cookie+bearer status=%d body=%s", mixedRec.Code, mixedRec.Body.String())
	}
	sessEnvelope.Data.User = nil
	if err := json.Unmarshal(mixedRec.Body.Bytes(), &sessEnvelope); err != nil {
		t.Fatal(err)
	}
	if sessEnvelope.Data.User == nil || sessEnvelope.Data.User.Username != "profile-user" {
		t.Fatalf("cookie should take precedence over bearer header: %s", mixedRec.Body.String())
	}

	// 5. 使用纯 Bearer 令牌调用退出接口应销毁服务端会话且不下发多余 Set-Cookie，随后原令牌失效
	logoutReq := httptest.NewRequest(http.MethodPost, "/api/auth/logout", nil)
	logoutReq.Header.Set("Authorization", "Bearer "+appEnvelope.Data.SessionToken)
	logoutRec := httptest.NewRecorder()
	router.ServeHTTP(logoutRec, logoutReq)
	if logoutRec.Code != http.StatusOK {
		t.Fatalf("bearer logout status=%d body=%s", logoutRec.Code, logoutRec.Body.String())
	}
	if cookies := logoutRec.Result().Cookies(); len(cookies) != 0 {
		t.Fatalf("pure bearer logout should not emit Set-Cookie, got %+v", cookies)
	}

	afterReq := httptest.NewRequest(http.MethodGet, "/api/auth/session", nil)
	afterReq.Header.Set("Authorization", "Bearer "+appEnvelope.Data.SessionToken)
	afterRec := httptest.NewRecorder()
	router.ServeHTTP(afterRec, afterReq)
	sessEnvelope.Data.User = nil
	if err := json.Unmarshal(afterRec.Body.Bytes(), &sessEnvelope); err != nil {
		t.Fatal(err)
	}
	if sessEnvelope.Data.User != nil {
		t.Fatalf("revoked bearer token should not authenticate: %s", afterRec.Body.String())
	}
}

func TestAuthBearerRegisterVerificationAndSessionExpiry(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	settingsKey := bytes.Repeat([]byte("k"), 32)
	if err := os.WriteFile(filepath.Join(dir, ".settings-key"), settingsKey, 0o600); err != nil {
		t.Fatal(err)
	}
	db, err := gorm.Open(sqlite.Open(filepath.Join(dir, "bearer-flows.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}

	policy := auth.VerificationPolicy{EmailLogin: true}
	policyJSON, _ := json.Marshal(policy)
	if err := db.Create(&model.SystemSetting{Key: "auth_verification_policy", ValueJSON: string(policyJSON)}).Error; err != nil {
		t.Fatal(err)
	}

	svc := service.New(repository.New(db), dir)
	ConfigureRuntime(svc)
	t.Cleanup(func() { ConfigureRuntime(nil); svc.Close(); sqlDB, _ := db.DB(); _ = sqlDB.Close() })

	router := gin.New()
	RegisterAuthRoutes(router.Group("/api"), svc)

	// 1. 注册 (/api/auth/register) 在 Bearer 模式下只返回 sessionToken 且不下发 Cookie
	regReq := httptest.NewRequest(
		http.MethodPost,
		"/api/auth/register",
		strings.NewReader(`{"username":"mobile-reg-user","password":"StrongPassword123","acceptedTerms":true}`),
	)
	regReq.Header.Set("Content-Type", "application/json")
	regReq.Header.Set("X-Canvas-Auth-Mode", "bearer")
	regRec := httptest.NewRecorder()
	router.ServeHTTP(regRec, regReq)
	if regRec.Code != http.StatusOK {
		t.Fatalf("bearer register status=%d body=%s", regRec.Code, regRec.Body.String())
	}
	if got := regRec.Header().Get("Cache-Control"); !strings.Contains(got, "no-store") {
		t.Fatalf("bearer register missing no-store header: %q", got)
	}
	if cookies := regRec.Result().Cookies(); len(cookies) != 0 {
		t.Fatalf("bearer register must not set cookies, got %+v", cookies)
	}
	var regResp struct {
		Data struct {
			User struct {
				ID       string `json:"id"`
				Username string `json:"username"`
			} `json:"user"`
			SessionToken      string `json:"sessionToken"`
			SessionMaxAgeSecs int    `json:"sessionMaxAgeSecs"`
		} `json:"data"`
	}
	if err := json.Unmarshal(regRec.Body.Bytes(), &regResp); err != nil {
		t.Fatal(err)
	}
	if regResp.Data.SessionToken == "" || regResp.Data.SessionMaxAgeSecs <= 0 || regResp.Data.User.Username != "mobile-reg-user" {
		t.Fatalf("unexpected bearer register response: %s", regRec.Body.String())
	}

	// 验证注册返回的 Bearer Token 可正常读取会话
	sessReq := httptest.NewRequest(http.MethodGet, "/api/auth/session", nil)
	sessReq.Header.Set("Authorization", "Bearer "+regResp.Data.SessionToken)
	sessRec := httptest.NewRecorder()
	router.ServeHTTP(sessRec, sessReq)
	if sessRec.Code != http.StatusOK || !strings.Contains(sessRec.Body.String(), `"mobile-reg-user"`) {
		t.Fatalf("registered bearer session check failed: status=%d body=%s", sessRec.Code, sessRec.Body.String())
	}

	// 2. 验证码登录 (/api/auth/verification/login) 在 Bearer 模式下只返回 sessionToken 且不下发 Cookie
	var user model.User
	if err := db.Where("username = ?", "mobile-reg-user").First(&user).Error; err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if err := db.Model(&user).Updates(map[string]any{"email": "mobile-reg@example.com", "email_verified_at": now}).Error; err != nil {
		t.Fatal(err)
	}
	secret := strings.Repeat("v", 64)
	mac := hmac.New(sha256.New, settingsKey)
	mac.Write([]byte("bearer-verify-id:email:mobile-reg@example.com:654321"))
	codeHash := hex.EncodeToString(mac.Sum(nil))
	verification := model.AuthVerification{
		ID:             "bearer-verify-id",
		TokenHash:      auth.HashToken(secret),
		Purpose:        "login",
		Method:         "email",
		UserID:         user.ID,
		Email:          "mobile-reg@example.com",
		EmailHash:      codeHash,
		CredentialHash: repository.ProfileCredentialHash(user.PasswordHash),
		PolicyHash:     auth.HashToken(string(policyJSON)),
		Ready:          true,
		ExpiresAt:      time.Now().Add(time.Hour),
	}
	if err := db.Create(&verification).Error; err != nil {
		t.Fatal(err)
	}

	verifyBody, _ := json.Marshal(map[string]any{
		"ticket":        verification.ID + "." + secret,
		"emailCode":     "654321",
		"acceptedTerms": true,
	})
	verifyReq := httptest.NewRequest(http.MethodPost, "/api/auth/verification/login", bytes.NewReader(verifyBody))
	verifyReq.Header.Set("Content-Type", "application/json")
	verifyReq.Header.Set("X-Canvas-Auth-Mode", "bearer")
	verifyRec := httptest.NewRecorder()
	router.ServeHTTP(verifyRec, verifyReq)
	if verifyRec.Code != http.StatusOK {
		t.Fatalf("bearer verification login status=%d body=%s", verifyRec.Code, verifyRec.Body.String())
	}
	if got := verifyRec.Header().Get("Cache-Control"); !strings.Contains(got, "no-store") {
		t.Fatalf("bearer verification login missing no-store header: %q", got)
	}
	if cookies := verifyRec.Result().Cookies(); len(cookies) != 0 {
		t.Fatalf("bearer verification login must not set cookies, got %+v", cookies)
	}
	var verifyResp struct {
		Data struct {
			SessionToken      string `json:"sessionToken"`
			SessionMaxAgeSecs int    `json:"sessionMaxAgeSecs"`
		} `json:"data"`
	}
	if err := json.Unmarshal(verifyRec.Body.Bytes(), &verifyResp); err != nil {
		t.Fatal(err)
	}
	if verifyResp.Data.SessionToken == "" || verifyResp.Data.SessionMaxAgeSecs <= 0 {
		t.Fatalf("bearer verification login missing token: %s", verifyRec.Body.String())
	}

	// 3. 会话过期后，Bearer Token 在 /auth/session 应返回 user=null，并在受保护接口返回 401
	sessionID := strings.SplitN(verifyResp.Data.SessionToken, ".", 2)[0]
	if err := db.Model(&model.AuthSession{}).Where("id = ?", sessionID).Update("expires_at", time.Now().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}

	expiredSessReq := httptest.NewRequest(http.MethodGet, "/api/auth/session", nil)
	expiredSessReq.Header.Set("Authorization", "Bearer "+verifyResp.Data.SessionToken)
	expiredSessRec := httptest.NewRecorder()
	router.ServeHTTP(expiredSessRec, expiredSessReq)
	if expiredSessRec.Code != http.StatusOK {
		t.Fatalf("expired bearer /auth/session status=%d body=%s", expiredSessRec.Code, expiredSessRec.Body.String())
	}
	var expiredSessEnvelope struct {
		Data struct {
			User any `json:"user"`
		} `json:"data"`
	}
	if err := json.Unmarshal(expiredSessRec.Body.Bytes(), &expiredSessEnvelope); err != nil {
		t.Fatal(err)
	}
	if expiredSessEnvelope.Data.User != nil {
		t.Fatalf("expired bearer token must not authenticate /auth/session: %s", expiredSessRec.Body.String())
	}

	protectedReq := httptest.NewRequest(http.MethodGet, "/api/channels/system", nil)
	protectedReq.Header.Set("Authorization", "Bearer "+verifyResp.Data.SessionToken)
	protectedRec := httptest.NewRecorder()
	router.ServeHTTP(protectedRec, protectedReq)
	if protectedRec.Code != http.StatusUnauthorized {
		t.Fatalf("expired bearer token on protected endpoint status=%d, want 401 (%s)", protectedRec.Code, protectedRec.Body.String())
	}
}
