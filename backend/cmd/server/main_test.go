package main

import (
	"net/http/httptest"
	"testing"
	"time"

	"yingce/backend/internal/database"
	"yingce/backend/internal/repository"
	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

func TestEnsureBuiltinWorkbenchCatalogStartupWiring(t *testing.T) {
	db, err := database.Open(database.Config{Driver: "sqlite", DSN: "file:workbench-startup?mode=memory&cache=shared"})
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	svc := service.New(repository.New(db), t.TempDir())
	if err := ensureBuiltinWorkbenchCatalog(svc); err != nil {
		t.Fatal(err)
	}
	tools, err := repository.New(db).WorkbenchTools("image", true)
	if err != nil {
		t.Fatal(err)
	}
	if len(tools) == 0 {
		t.Fatal("startup initializer did not publish image workbench tools")
	}
}

func TestAllowedOriginWildcard(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "*")
	context, _ := gin.CreateTestContext(httptest.NewRecorder())
	context.Request = httptest.NewRequest("GET", "http://backend/api/health", nil)
	if !allowedOrigin(context, "https://example.com") {
		t.Fatal("wildcard CORS should allow a valid HTTPS origin")
	}
	if allowedOrigin(context, "ftp://example.com") {
		t.Fatal("wildcard CORS should reject non-HTTP origins")
	}
}

func TestEnvironmentParsers(t *testing.T) {
	t.Setenv("CANVAS_AUTO_MIGRATE", "false")
	value, err := envBool("CANVAS_AUTO_MIGRATE", true)
	if err != nil || value {
		t.Fatalf("envBool = %v, %v", value, err)
	}
	t.Setenv("CANVAS_SHUTDOWN_TIMEOUT", "45s")
	duration, err := envDuration("CANVAS_SHUTDOWN_TIMEOUT", time.Minute)
	if err != nil || duration != 45*time.Second {
		t.Fatalf("envDuration = %v, %v", duration, err)
	}
}

func TestAllowedOriginUsesForwardedHost(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "")
	context, _ := gin.CreateTestContext(httptest.NewRecorder())
	context.Request = httptest.NewRequest("GET", "http://backend/api/health", nil)
	context.Request.Header.Set("X-Forwarded-Host", " canvas.example.com, proxy.internal")
	if !allowedOrigin(context, "https://canvas.example.com") {
		t.Fatal("forwarded public host should be treated as same-origin")
	}
}

func TestParseCORSPolicyNormalizesConfiguredOrigins(t *testing.T) {
	policy, err := parseCORSPolicy(" https://Canvas.example.com/ , http://localhost:3000 ")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := policy.origins["https://canvas.example.com"]; !ok {
		t.Fatal("configured origin was not normalized")
	}
	if _, ok := policy.origins["http://localhost:3000"]; !ok {
		t.Fatal("configured port was not preserved")
	}
}

func TestParseCORSPolicyRejectsNonOriginValue(t *testing.T) {
	if _, err := parseCORSPolicy("https://example.com/app"); err == nil {
		t.Fatal("path-bearing CORS value should be rejected")
	}
	if _, err := parseCORSPolicy("ftp://example.com"); err == nil {
		t.Fatal("non-HTTP CORS value should be rejected")
	}
}

func TestAllowedOriginConfiguredListDoesNotFallbackToArbitraryLocalhost(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "https://app.example.com")
	context, _ := gin.CreateTestContext(httptest.NewRecorder())
	context.Request = httptest.NewRequest("GET", "http://backend/api/health", nil)
	if allowedOrigin(context, "http://localhost:3000") {
		t.Fatal("configured CORS list should disable the implicit localhost fallback")
	}
}

func TestRedactCanvasSharePath(t *testing.T) {
	got := redactCanvasSharePath("/api/public/canvas-shares/private-token/resources/resource-1/file")
	if got != "/api/public/canvas-shares/:token/resources/resource-1/file" {
		t.Fatalf("unexpected redacted path: %s", got)
	}
	if got := redactCanvasSharePath("/api/tasks"); got != "/api/tasks" {
		t.Fatalf("unrelated path changed: %s", got)
	}
}

func TestCORSAllowsNativeAppOriginsWithoutCredentialsByDefault(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "https://app.example.com")
	middleware, err := cors()
	if err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(middleware)
	router.GET("/api/auth/session", func(c *gin.Context) { c.String(200, "ok") })

	for _, origin := range []string{"https://localhost", "capacitor://localhost", "ionic://localhost"} {
		req := httptest.NewRequest("GET", "/api/auth/session", nil)
		req.Header.Set("Origin", origin)
		out := httptest.NewRecorder()
		router.ServeHTTP(out, req)
		if out.Code != 200 {
			t.Fatalf("origin %s returned status=%d body=%s", origin, out.Code, out.Body.String())
		}
		if got := out.Header().Get("Access-Control-Allow-Origin"); got != origin {
			t.Fatalf("origin %s ACAO=%q", origin, got)
		}
		if got := out.Header().Get("Access-Control-Allow-Credentials"); got != "" {
			t.Fatalf("implicit app origin %s should not allow credentials: ACAC=%q", origin, got)
		}
	}
}

func TestCORSNativeAppOriginsCanBeDisabledAndValidated(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "https://app.example.com")
	t.Setenv("CANVAS_ALLOW_APP_ORIGINS", "false")
	context, _ := gin.CreateTestContext(httptest.NewRecorder())
	context.Request = httptest.NewRequest("GET", "http://backend/api/health", nil)
	if allowedOrigin(context, "capacitor://localhost") {
		t.Fatal("disabled CANVAS_ALLOW_APP_ORIGINS should reject implicit capacitor origin")
	}
	if allowedOrigin(context, "https://localhost") {
		t.Fatal("disabled CANVAS_ALLOW_APP_ORIGINS should reject implicit https://localhost")
	}
	if _, err := parseCORSPolicy("capacitor://localhost, https://localhost"); err != nil {
		t.Fatalf("explicit native app origins should be accepted in CANVAS_CORS_ORIGINS: %v", err)
	}
	if _, err := parseCORSPolicy("capacitor://evil.example"); err == nil {
		t.Fatal("non-localhost capacitor origin should be rejected")
	}
}

func TestCORSEmptyAllowlistHandlesNativeAppOriginsBeforeLocalhostFallback(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "")
	t.Setenv("CANVAS_ALLOW_APP_ORIGINS", "true")
	middleware, err := cors()
	if err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(middleware)
	router.GET("/api/auth/session", func(c *gin.Context) { c.String(200, "ok") })

	// 空白名单下，原生 App 来源（含 Android 默认 https://localhost）必须走无凭证模式，绝不回退到带 Cookie 的 localhost 规则
	for _, origin := range []string{"https://localhost", "capacitor://localhost", "ionic://localhost"} {
		req := httptest.NewRequest("GET", "http://api.example.com/api/auth/session", nil)
		req.Header.Set("Origin", origin)
		out := httptest.NewRecorder()
		router.ServeHTTP(out, req)
		if out.Code != 200 {
			t.Fatalf("empty allowlist origin %s status=%d", origin, out.Code)
		}
		if got := out.Header().Get("Access-Control-Allow-Origin"); got != origin {
			t.Fatalf("empty allowlist origin %s ACAO=%q", origin, got)
		}
		if got := out.Header().Get("Access-Control-Allow-Credentials"); got != "" {
			t.Fatalf("empty allowlist native origin %s must not allow credentials: ACAC=%q", origin, got)
		}
	}

	// 普通本地开发端口（如 http://localhost:3001）仍保留原有开发回退（允许携带 Cookie）
	devReq := httptest.NewRequest("GET", "http://api.example.com/api/auth/session", nil)
	devReq.Header.Set("Origin", "http://localhost:3001")
	devOut := httptest.NewRecorder()
	router.ServeHTTP(devOut, devReq)
	if devOut.Header().Get("Access-Control-Allow-Origin") != "http://localhost:3001" ||
		devOut.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("dev localhost origin should remain allowed with credentials: ACAO=%q ACAC=%q",
			devOut.Header().Get("Access-Control-Allow-Origin"),
			devOut.Header().Get("Access-Control-Allow-Credentials"))
	}
}

func TestCORSEmptyAllowlistRejectsNativeAppOriginsWhenDisabled(t *testing.T) {
	t.Setenv("CANVAS_CORS_ORIGINS", "")
	t.Setenv("CANVAS_ALLOW_APP_ORIGINS", "false")
	middleware, err := cors()
	if err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(middleware)
	router.GET("/api/auth/session", func(c *gin.Context) { c.String(200, "ok") })

	for _, origin := range []string{"https://localhost", "capacitor://localhost", "ionic://localhost"} {
		req := httptest.NewRequest("GET", "http://api.example.com/api/auth/session", nil)
		req.Header.Set("Origin", origin)
		out := httptest.NewRecorder()
		router.ServeHTTP(out, req)
		if got := out.Header().Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("disabled CANVAS_ALLOW_APP_ORIGINS must reject %s even with empty allowlist: ACAO=%q", origin, got)
		}
	}

	// 本地开发端口依然不受影响
	devReq := httptest.NewRequest("GET", "http://api.example.com/api/auth/session", nil)
	devReq.Header.Set("Origin", "http://localhost:5173")
	devOut := httptest.NewRecorder()
	router.ServeHTTP(devOut, devReq)
	if got := devOut.Header().Get("Access-Control-Allow-Origin"); got != "http://localhost:5173" {
		t.Fatalf("dev localhost port should still be allowed: ACAO=%q", got)
	}
}
