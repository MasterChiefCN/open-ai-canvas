package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

func TestMembershipRoutesRequireOwnerAndExplicitSettings(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	conn.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = conn.Close() })
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	svc := service.New(repository.New(db), t.TempDir())
	previousRuntime := runtimeService
	runtimeService = svc
	t.Cleanup(func() { runtimeService = previousRuntime })
	if err := svc.EnsureDefaultUserGroup(); err != nil {
		t.Fatal(err)
	}
	for _, role := range []model.UserRole{model.UserRoleAdmin, model.UserRoleUser} {
		id := string(role)
		for _, row := range []any{&model.User{ID: id, Username: id, Role: role, Status: model.UserStatusActive}, &model.AuthSession{ID: id, UserID: id, TokenHash: auth.HashToken("test"), ExpiresAt: time.Now().Add(time.Hour)}} {
			if err := db.Create(row).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	router := gin.New()
	RegisterPaymentRoutes(router.Group("/api"), svc)
	call := func(method, path, role, body string, want int) string {
		t.Helper()
		req := httptest.NewRequest(method, "/api/"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if role != "" {
			req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: role + ".test"})
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	const productsEndpoint = "admin/payments/products"
	const valid = `{"name":"月度会员","kind":"membership","membershipMonths":1,"membershipGroup":"default","creditsMicrocredits":500000000,"currency":"CNY","amountFen":199,"enabled":true}`
	call("GET", "payments/membership", "", "", 401)
	call("POST", productsEndpoint, "user", valid, 403)
	call("POST", productsEndpoint, "admin", `{"name":"月度会员","kind":"membership","membershipGroup":"default","creditsMicrocredits":500000000,"currency":"CNY","amountFen":199,"enabled":true}`, 400)
	call("POST", productsEndpoint, "admin", strings.Replace(valid, `"default"`, `"missing"`, 1), 400)
	createdRaw := call("POST", productsEndpoint, "admin", valid, 200)
	var created struct {
		Data struct {
			Product struct {
				ID string `json:"id"`
			} `json:"product"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(createdRaw), &created); err != nil || created.Data.Product.ID == "" {
		t.Fatalf("unmarshal created product: %s %v", createdRaw, err)
	}
	productID := created.Data.Product.ID
	call("PUT", "admin/payments/membership/sales", "user", `{"enabled":true}`, 403)
	call("PUT", "admin/payments/membership/sales", "admin", `{"enabled":true}`, 200)
	if got := call("GET", "payments/products", "user", "", 200); !strings.Contains(got, productID) || !strings.Contains(got, `"membershipGroupName":"默认分组"`) {
		t.Fatal(got)
	}
	if got := call("GET", "payments/membership", "user", "", 200); !strings.Contains(got, `"baseGroupName":"默认分组"`) {
		t.Fatal(got)
	}
	call("PUT", "admin/payments/membership/sales", "admin", `{"enabled":false}`, 200)
	if got := call("GET", "payments/products", "user", "", 200); strings.Contains(got, productID) {
		t.Fatal(got)
	}
}

func TestRedeemMembershipRouteEndToEnd(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	conn.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = conn.Close() })
	if err := database.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	svc := service.New(repository.New(db), t.TempDir())
	previousRuntime := runtimeService
	runtimeService = svc
	t.Cleanup(func() { runtimeService = previousRuntime })
	if err := svc.EnsureDefaultUserGroup(); err != nil {
		t.Fatal(err)
	}
	for _, role := range []model.UserRole{model.UserRoleAdmin, model.UserRoleUser} {
		id := string(role)
		for _, row := range []any{&model.User{ID: id, Username: id, Role: role, Status: model.UserStatusActive}, &model.AuthSession{ID: id, UserID: id, TokenHash: auth.HashToken("test"), ExpiresAt: time.Now().Add(time.Hour)}} {
			if err := db.Create(row).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	adminUser := &model.User{ID: string(model.UserRoleAdmin), Role: model.UserRoleAdmin}
	if _, err := svc.CreateUserGroup(adminUser, service.UserGroupRequest{Code: "vip", Name: "VIP", RatioBasisPoints: 8000, AllChannels: true}); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	api := router.Group("/api")
	RegisterFinanceRoutes(api, svc)
	RegisterPaymentRoutes(api, svc)
	call := func(method, path, role, body string, want int) string {
		t.Helper()
		req := httptest.NewRequest(method, "/api/"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if role != "" {
			req.AddCookie(&http.Cookie{Name: service.SessionCookieName, Value: role + ".test"})
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	createdRaw := call("POST", "admin/redeem-batches", "admin", `{"kind":"membership","membershipProductName":"进阶版","membershipMonths":1,"membershipGroup":"vip","amountMicrocredits":1650000000,"count":1,"note":"测试会员码"}`, 200)
	var created struct {
		Data struct {
			Batch struct {
				ID                  string `json:"id"`
				Kind                string `json:"kind"`
				MembershipGroupName string `json:"membershipGroupName"`
			} `json:"batch"`
			Codes []string `json:"codes"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(createdRaw), &created); err != nil || created.Data.Batch.Kind != "membership" || created.Data.Batch.MembershipGroupName != "VIP" || len(created.Data.Codes) != 1 {
		t.Fatalf("unexpected created batch: %s (%v)", createdRaw, err)
	}
	if listRaw := call("GET", "admin/redeem-batches?kind=membership", "admin", "", 200); !strings.Contains(listRaw, created.Data.Batch.ID) || !strings.Contains(listRaw, `"membershipGroupName":"VIP"`) {
		t.Fatalf("unexpected list response: %s", listRaw)
	}
	redeemRaw := call("POST", "wallet/redeem", "user", `{"code":"`+created.Data.Codes[0]+`"}`, 200)
	if !strings.Contains(redeemRaw, `"kind":"membership"`) || !strings.Contains(redeemRaw, `"productName":"进阶版"`) || !strings.Contains(redeemRaw, `"membershipGroupName":"VIP"`) {
		t.Fatalf("unexpected redeem response: %s", redeemRaw)
	}
	if statusRaw := call("GET", "payments/membership", "user", "", 200); !strings.Contains(statusRaw, `"productName":"进阶版"`) || !strings.Contains(statusRaw, `"membershipGroupName":"VIP"`) {
		t.Fatalf("unexpected membership status: %s", statusRaw)
	}
}
