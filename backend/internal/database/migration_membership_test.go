package database

import (
	"testing"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

// The legacy fixtures record already-applied migrations instead of replaying them.
// Include the v75 groups and order fields read by the immediate membership migration.
func createPreMembershipTables(t *testing.T, db *gorm.DB) {
	t.Helper()
	for _, sql := range []string{
		"CREATE TABLE users (id text PRIMARY KEY,user_group text)",
		"CREATE TABLE user_groups (id text PRIMARY KEY,code text UNIQUE)",
		"CREATE TABLE topup_products (id text PRIMARY KEY,kind text,enabled boolean DEFAULT false)",
		"CREATE TABLE payment_orders (id text PRIMARY KEY,user_id text,product_kind text,status text,credits_microcredits bigint)",
	} {
		if err := db.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
}

func TestMembershipMigrationPreservesExistingPurchases(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: "file:" + t.Name() + "?mode=memory&cache=shared"})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	createPreMembershipTables(t, db)
	for _, sql := range []string{
		"INSERT INTO users VALUES ('partner','studio')",
		"INSERT INTO topup_products (id,kind) VALUES ('space','storage')",
		"INSERT INTO payment_orders (id,user_id,product_kind,status,credits_microcredits) VALUES ('paid','partner','credits','credited',25000000)",
	} {
		if err := db.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 2; i++ {
		if err := migrateMembershipCards(db); err != nil {
			t.Fatal(err)
		}
	}
	var user model.User
	var order model.PaymentOrder
	var product model.TopupProduct
	if err := db.Take(&user).Error; err != nil || user.UserGroup != "studio" || user.MembershipUntil != nil {
		t.Fatalf("user: %+v %v", user, err)
	}
	if err := db.Take(&order).Error; err != nil || order.UserID != user.ID || order.Status != model.PaymentOrderCredited ||
		order.CreditsMicrocredits != 25000000 || order.MembershipEndsAt != nil || order.ProductKind != model.TopupProductKindCredits {
		t.Fatalf("order: %+v %v", order, err)
	}
	if err := db.Take(&product).Error; err != nil || product.Kind != model.TopupProductKindStorage || product.MembershipGroup != "" {
		t.Fatalf("product: %+v %v", product, err)
	}
}

func TestMembershipRedeemMigrationPreservesExistingBatches(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: "file:" + t.Name() + "?mode=memory&cache=shared"})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	for _, sql := range []string{
		"CREATE TABLE redeem_batches (id text PRIMARY KEY, credit_expiry text NOT NULL DEFAULT '', amount_microcredits bigint, count integer, note text, one_per_user boolean NOT NULL DEFAULT false, allowed_capability text NOT NULL DEFAULT '', created_by text, codes_cipher text, expires_at datetime, created_at datetime)",
		"CREATE TABLE redeem_codes (id text PRIMARY KEY, batch_id text, code_hash text, code_suffix text, amount_microcredits bigint, status text, redeemed_by text, redeemed_at datetime, redeemed_ip text, expires_at datetime, created_at datetime, updated_at datetime)",
		"CREATE TABLE subscription_periods (id text PRIMARY KEY, user_id text, payment_order_id text, sequence integer, product_name text, amount_microcredits bigint, starts_at datetime, ends_at datetime, expires_at datetime, granted_at datetime)",
		"CREATE UNIQUE INDEX idx_subscription_installment ON subscription_periods(payment_order_id, sequence)",
		"INSERT INTO redeem_batches (id, amount_microcredits, count, note) VALUES ('legacy-batch', 10000000, 1, '旧积分批次')",
		"INSERT INTO subscription_periods (id, user_id, payment_order_id, sequence, product_name, amount_microcredits, starts_at, ends_at, expires_at) VALUES ('sub-paid', 'u1', 'ord-1', 1, '标准版', 300000000, '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z')",
	} {
		if err := db.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := migrateMembershipRedeemCodes(db); err != nil {
			t.Fatal(err)
		}
	}
	var legacy model.RedeemBatch
	if err := db.First(&legacy, "id = ?", "legacy-batch").Error; err != nil || legacy.Kind != model.RedeemBatchKindCredits || legacy.Note != "旧积分批次" {
		t.Fatalf("legacy batch = %+v, err = %v", legacy, err)
	}
	now := time.Now().UTC()
	for _, id := range []string{"code-1", "code-2"} {
		period := model.SubscriptionPeriod{
			ID: "sub-" + id, UserID: "u1", PaymentOrderID: "", RedeemCodeID: id, Sequence: 1,
			ProductName: "进阶版", AmountMicrocredits: 1650_000_000, StartsAt: now, EndsAt: now.AddDate(0, 1, 0), ExpiresAt: now.AddDate(0, 1, 0),
		}
		if err := db.Create(&period).Error; err != nil {
			t.Fatalf("create redeemed subscription period %s: %v", id, err)
		}
	}
	dup := model.SubscriptionPeriod{
		ID: "sub-dup", UserID: "u1", PaymentOrderID: "", RedeemCodeID: "code-1", Sequence: 1,
		ProductName: "进阶版", AmountMicrocredits: 1650_000_000, StartsAt: now, EndsAt: now.AddDate(0, 1, 0), ExpiresAt: now.AddDate(0, 1, 0),
	}
	if err := db.Create(&dup).Error; err == nil {
		t.Fatal("expected duplicate redeem installment sequence to fail unique index")
	}
}
