package database

import (
	"testing"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func TestImmediateMembershipMigration(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: "file:immediate-memberships?mode=memory&cache=shared"})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	if err := db.AutoMigrate(&model.User{}, &model.PaymentOrder{}, &model.RedeemBatch{}, &model.RedeemCode{}, &model.SubscriptionPeriod{}, &model.AdminAuditEvent{}); err != nil {
		t.Fatal(err)
	}
	add := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	now := time.Date(2028, 1, 31, 10, 0, 0, 0, model.CreditZone).UTC()
	past := now.AddDate(0, 0, -10)
	from := model.CreditMonth(past, 2)
	to := model.CreditMonth(from, 2)
	codeEnd := model.CreditMonth(to, 1)
	add(&model.User{ID: "u", Username: "buyer", MembershipUntil: &codeEnd})
	for _, id := range []string{"live", "queued"} {
		start, end := past, from
		if id == "queued" {
			start, end = from, to
		}
		add(&model.PaymentOrder{ID: id, UserID: "u", ProductKind: model.TopupProductKindMembership, IdempotencyKey: id, MerchantOrderNo: id, Status: model.PaymentOrderCredited, MembershipStartsAt: &start, MembershipEndsAt: &end, CreditTerms: model.CreditTerms{MembershipMonths: 2, CreditExpiry: "period"}, CreditsMicrocredits: 100})
		for i, suffix := range []string{"1", "2"} {
			p := model.SubscriptionPeriod{ID: id + suffix, PaymentOrderID: id, UserID: "u", Sequence: i + 1, AmountMicrocredits: 100}
			if err := p.SetWindow(start, "period"); err != nil {
				t.Fatal(err)
			}
			if id == "live" && i == 0 {
				p.GrantedAt = &past
			}
			add(&p)
		}
	}
	add(&model.RedeemBatch{ID: "b", Kind: model.RedeemBatchKindMembership, MembershipMonths: 1, AmountMicrocredits: 300, CreditExpiry: "days:7"})
	add(&model.RedeemCode{ID: "code", BatchID: "b", CodeHash: "hash", RedeemedBy: "u", Status: model.RedeemCodeRedeemed, MembershipStartsAt: &to, MembershipEndsAt: &codeEnd})
	add(&model.SubscriptionPeriod{ID: "redeemed", RedeemCodeID: "code", UserID: "u", Sequence: 1, AmountMicrocredits: 300, StartsAt: to, EndsAt: codeEnd, ExpiresAt: to.AddDate(0, 0, 7)})
	for i := 0; i < 2; i++ {
		if err := db.Transaction(func(tx *gorm.DB) error { return startQueuedMemberships(tx, now) }); err != nil {
			t.Fatal(err)
		}
	}
	month1, month2 := model.CreditMonth(now, 1), model.CreditMonth(now, 2)
	for _, tc := range []struct {
		id                   string
		start, end, deadline time.Time
		granted              bool
	}{
		{"live1", past, model.CreditMonth(past, 1), model.CreditMonth(past, 1), true},
		{"live2", model.CreditMonth(past, 1), from, from, false},
		{"queued1", now, month1, month1, false}, {"queued2", month1, month2, month2, false},
		{"redeemed", now, month1, now.AddDate(0, 0, 7), false},
	} {
		var p model.SubscriptionPeriod
		if err := db.First(&p, "id = ?", tc.id).Error; err != nil || !p.StartsAt.Equal(tc.start) || !p.EndsAt.Equal(tc.end) || !p.ExpiresAt.Equal(tc.deadline) || (p.GrantedAt != nil) != tc.granted {
			t.Fatalf("period %+v %v", p, err)
		}
	}
	var u model.User
	if err := db.First(&u, "id = ?", "u").Error; err != nil || u.MembershipUntil == nil || !u.MembershipUntil.Equal(month2) {
		t.Fatalf("expiry %+v %v", u, err)
	}
	var count int64
	if err := db.Model(&model.AdminAuditEvent{}).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("audit %d %v", count, err)
	}
}
