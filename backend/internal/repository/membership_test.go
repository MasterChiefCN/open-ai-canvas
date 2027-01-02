package repository

import (
	"errors"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/database"
	"yingce/backend/internal/model"
)

func TestMembershipSettlementAtomicity(t *testing.T) {
	for _, driver := range []string{"sqlite", "postgres"} {
		t.Run(driver, func(t *testing.T) {
			db := newBillingTerminalDB(t, driver)
			if driver == "sqlite" {
				// 本夹具使用 deferred transactions，单连接下按 SQLite 的单写者语义执行。
				conn, err := db.DB()
				if err != nil {
					t.Fatal(err)
				}
				conn.SetMaxOpenConns(1)
			}
			if err := db.AutoMigrate(&model.PaymentOrder{}, &model.User{}, &model.UserGroup{}, &model.RedeemBatch{}, &model.RedeemCode{}); err != nil {
				t.Fatal(err)
			}
			r := New(db)
			if err := db.Create(&model.User{ID: "member", Username: "member", UserGroup: "partner"}).Error; err != nil {
				t.Fatal(err)
			}
			makeOrder := func(id string) {
				order := model.PaymentOrder{ID: id, ProductKind: model.TopupProductKindMembership, UserID: "member", IdempotencyKey: id, MerchantOrderNo: id, ProviderID: "gateway", AmountFen: 100, ChargeAmountFen: 100, ChargeCurrency: "CNY", CreditsMicrocredits: 50, Status: model.PaymentOrderPending, MembershipTerms: model.MembershipTerms{MembershipGroup: "vip", MembershipDays: 7}}
				if err := db.Create(&order).Error; err != nil {
					t.Fatal(err)
				}
			}
			for _, id := range []string{"one", "two", "overflow"} {
				makeOrder(id)
			}
			confirm := func(id string) error {
				_, _, err := r.CompletePaymentOrder("gateway", id, PaymentEvidence{ProviderTradeNo: id, AmountFen: 100, Currency: "CNY"})
				return err
			}
			start := make(chan struct{})
			results := make(chan error, 4)
			var wg sync.WaitGroup
			for _, id := range []string{"one", "two", "two", "one"} {
				wg.Go(func() { <-start; results <- confirm(id) })
			}
			close(start)
			wg.Wait()
			close(results)
			for err := range results {
				if err != nil {
					t.Fatal(err)
				}
			}
			rows, err := r.MembershipPeriods("member", time.Now())
			if err != nil || len(rows) != 2 || !rows[0].MembershipStartsAt.Before(rows[1].MembershipEndsAt) || !rows[1].MembershipStartsAt.Before(rows[0].MembershipEndsAt) {
				t.Fatalf("expected exactly two overlapping subscriptions: %+v %v", rows, err)
			}
			var wallet model.CreditAccount
			if err := db.First(&wallet, "user_id = ?", "member").Error; err != nil || wallet.AvailableMicrocredits != 100 {
				t.Fatalf("wallet: %+v %v", wallet, err)
			}
			if err := db.Model(&wallet).Update("available_microcredits", maxPaymentCreditBalance).Error; err != nil {
				t.Fatal(err)
			}
			if err := confirm("overflow"); !errors.Is(err, ErrPaymentCreditOverflow) {
				t.Fatalf("overflow: %v", err)
			}
			user, err := r.User("member")
			if err != nil || user.UserGroup != "partner" || user.MembershipUntil == nil || !user.MembershipUntil.Equal(rows[0].MembershipEndsAt) {
				t.Fatalf("rollback: %+v %v", user, err)
			}
			order, err := r.PaymentOrder("overflow")
			if err != nil || order.Status != model.PaymentOrderPending || order.MembershipStartsAt != nil || order.MembershipEndsAt != nil {
				t.Fatalf("partial fulfillment: %+v %v", order, err)
			}
			var count int64
			if err := db.Model(&model.CreditLedgerEntry{}).Where("payment_order_id = ?", "overflow").Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("partial bonus: %d %v", count, err)
			}
		})
	}
}

func TestMembershipStackingAndExpiry(t *testing.T) {
	for _, driver := range []string{"sqlite", "postgres"} {
		t.Run(driver, func(t *testing.T) {
			db := newBillingTerminalDB(t, driver)
			if err := db.AutoMigrate(&model.User{}, &model.UserGroup{}, &model.PaymentOrder{}, &model.RedeemBatch{}, &model.RedeemCode{}); err != nil {
				t.Fatal(err)
			}
			repo := New(db)
			insert := func(v any) {
				t.Helper()
				if err := db.Create(v).Error; err != nil {
					t.Fatal(err)
				}
			}
			insert(&model.User{ID: "u", Username: "buyer"})
			insert(&model.UserGroup{ID: "v", Code: "vip", MembershipPriority: 10})
			insert(&model.UserGroup{ID: "s", Code: "svip", MembershipPriority: 20})
			insert(&model.PaymentOrder{ID: "paid", ProductKind: model.TopupProductKindMembership, UserID: "u", IdempotencyKey: "one", MerchantOrderNo: "one", ProviderID: "p", AmountFen: 100, ChargeAmountFen: 100, ChargeCurrency: "CNY", CreditsMicrocredits: 3090, Status: model.PaymentOrderPending, MembershipTerms: model.MembershipTerms{MembershipGroup: "vip"}, CreditTerms: model.CreditTerms{MembershipMonths: 3, CreditExpiry: "period"}})
			for i := 0; i < 2; i++ {
				if _, granted, err := repo.CompletePaymentOrder("p", "one", PaymentEvidence{ProviderTradeNo: "trade", AmountFen: 100, Currency: "CNY"}); err != nil || granted != (i == 0) {
					t.Fatalf("payment attempt %d: %v %v", i, granted, err)
				}
			}
			insert(&model.RedeemBatch{ID: "b", Kind: model.RedeemBatchKindMembership, MembershipGroup: "svip", MembershipMonths: 1, AmountMicrocredits: 300, CreditExpiry: "days:7"})
			insert(&model.RedeemCode{ID: "c", BatchID: "b", CodeHash: "h", Status: model.RedeemCodeUnused})
			result, err := repo.RedeemCodeWithResult("u", "h", "127.0.0.1")
			if err != nil || result.Account.AvailableMicrocredits != 3390 {
				t.Fatalf("redeem: %+v %v", result, err)
			}
			for _, tc := range []struct {
				at   time.Time
				want string
			}{{result.Membership.StartsAt, "svip"}, {result.Membership.EndsAt, "vip"}} {
				got, err := repo.ActiveMembershipPeriod("u", tc.at)
				if err != nil || got.MembershipGroup != tc.want {
					t.Fatalf("expected %s at %v, got %+v %v", tc.want, tc.at, got, err)
				}
			}
			grants, err := repo.ListCreditGrants("u", 1, 10)
			if err != nil || len(grants.Grants) != 2 || len(grants.Upcoming) != 1 || grants.Upcoming[0].Sequence != 2 || grants.Grants[0].Installment == nil || grants.Grants[0].Installment.RedeemCodeID != "c" || grants.Grants[0].AmountMicrocredits != 300 || !grants.Grants[0].ExpiresAt.Equal(result.Membership.StartsAt.Add(7*24*time.Hour)) {
				t.Fatalf("batches: %+v %v", grants, err)
			}
			outlook, err := repo.CreditOutlook("u", time.Now().UTC())
			if err != nil || outlook.NextExpiry == nil || !outlook.NextExpiry.Equal(grants.Grants[0].ExpiresAt) || outlook.NextAmount != 300 {
				t.Fatalf("earliest expiry: %+v %v", outlook, err)
			}
			order := model.BillingOrder{ID: "first", UserID: "u", AmountMicrocredits: 500}
			if err := db.Transaction(func(tx *gorm.DB) error {
				if _, _, err := reserveAccountForOrder(tx, &order); err != nil {
					return err
				}
				_, err := settleOrderPools(tx, order, 500, 350, false, "", "")
				return err
			}); err != nil {
				t.Fatal(err)
			}
			var parts []model.BillingCreditAllocation
			if err := db.Where("billing_order_id = ?", order.ID).Order("id").Find(&parts).Error; err != nil || len(parts) != 2 || parts[0].GrantID != grants.Grants[0].ID || parts[0].Charged != 300 || parts[1].Charged != 50 || parts[1].Released != 150 {
				t.Fatalf("incorrect allocation: %+v %v", parts, err)
			}
			order.Status = model.BillingStatusSettled
			order.IdempotencyKey = order.ID
			order.BillingAccountID = model.PersonalCreditAccountID("u")
			order.ActualAmountMicrocredits = 350
			insert(&order)
			history, count, err := repo.WalletHistory("u", "expenses", 20, 0)
			if err != nil || count != 1 || len(history) != 1 || len(history[0].GrantCharges) != 2 || history[0].GrantCharges[0].ChargedMicrocredits != 300 || history[0].GrantCharges[1].ChargedMicrocredits != 50 {
				t.Fatalf("unexpected batch history: %+v %v", history, err)
			}
			// 下一张短期卡先冻结，失败释放时只清除已到期的该批余额。
			insert(&model.RedeemCode{ID: "c2", BatchID: "b", CodeHash: "h2", Status: model.RedeemCodeUnused})
			if _, err := repo.RedeemCode("u", "h2", "127.0.0.1"); err != nil {
				t.Fatal(err)
			}
			second := model.BillingOrder{ID: "second", UserID: "u", AmountMicrocredits: 500, ReservedAmountMicrocredits: 500}
			if err := db.Transaction(func(tx *gorm.DB) error {
				if _, _, err := reserveAccountForOrder(tx, &second); err != nil {
					return err
				}
				if err := tx.Model(&model.CreditGrant{}).Where("reserved_microcredits = 300").Update("expires_at", time.Now().UTC().Add(-time.Second)).Error; err != nil {
					return err
				}
				_, _, err := refundReservedOrderPools(tx, second)
				return err
			}); err != nil {
				t.Fatal(err)
			}
			wallet, err := repo.CreditAccount("u")
			if err != nil || wallet.AvailableMicrocredits != 3040 || wallet.ReservedMicrocredits != 0 {
				t.Fatalf("released credit after expiry: %+v %v", wallet, err)
			}
		})
	}
}

func TestMembershipMigrationFirstSpend(t *testing.T) {
	for _, driver := range []string{"sqlite", "postgres"} {
		t.Run(driver, func(t *testing.T) {
			db := newBillingTerminalDB(t, driver)
			if err := database.MigrateSchema(db); err != nil {
				t.Fatal(err)
			}
			if err := db.Exec("DELETE FROM yingce_schema_migrations WHERE version = 15").Error; err != nil {
				t.Fatal(err)
			}
			now := time.Now().UTC().Truncate(time.Microsecond)
			start := now.AddDate(0, 0, 21)
			end := model.CreditMonth(start, 2)
			add := func(x any) {
				t.Helper()
				if err := db.Create(x).Error; err != nil {
					t.Fatal(err)
				}
			}
			add(&model.User{ID: "buyer", Username: "buyer", MembershipUntil: &end})
			add(&model.UserGroup{ID: "sv", Code: "svip"})
			add(&model.PaymentOrder{ID: "queued", UserID: "buyer", MerchantOrderNo: "receipt", IdempotencyKey: "receipt", ProductKind: model.TopupProductKindMembership, Status: model.PaymentOrderCredited, MembershipTerms: model.MembershipTerms{MembershipGroup: "svip"}, CreditTerms: model.CreditTerms{CreditExpiry: "period", MembershipMonths: 2}, MembershipStartsAt: &start, MembershipEndsAt: &end, CreditsMicrocredits: 3090})
			for i, id := range []string{"one", "two"} {
				p := model.SubscriptionPeriod{ID: id, UserID: "buyer", PaymentOrderID: "queued", Sequence: i + 1, AmountMicrocredits: 3090}
				if err := p.SetWindow(start, "period"); err != nil {
					t.Fatal(err)
				}
				add(&p)
			}
			if err := database.MigrateSchema(db); err != nil {
				t.Fatal(err)
			}
			repo := New(db)
			// 模拟剩余积分为零、迁移后立即提交任务，后台扫描和钱包读取都还没有运行。
			order := &model.BillingOrder{ID: "job", UserID: "buyer", IdempotencyKey: "job", BillingMode: "fixed_request", AmountMicrocredits: 500, Status: model.BillingStatusReserved}
			if err := repo.ReserveBillingOrder(order); err != nil {
				t.Fatal(err)
			}
			if err := database.MigrateSchema(db); err != nil {
				t.Fatal(err)
			}
			if err := repo.RefreshDueCredits(nil); err != nil {
				t.Fatal(err)
			}
			grants, err := repo.ListCreditGrants("buyer", 1, 10)
			if err != nil || grants.Total != 1 || len(grants.Upcoming) != 1 || grants.Upcoming[0].ID != "two" || grants.Grants[0].AvailableMicrocredits != 2590 || grants.Grants[0].ReservedMicrocredits != 500 || grants.Grants[0].Installment == nil || grants.Grants[0].Installment.ID != "one" {
				t.Fatalf("incorrect first grant %+v %v", grants, err)
			}
			periods, err := repo.MembershipPeriods("buyer", time.Now())
			if err != nil || len(periods) != 1 || periods[0].MembershipStartsAt.Before(now) || !periods[0].MembershipEndsAt.Equal(model.CreditMonth(periods[0].MembershipStartsAt, 2)) || !periods[0].MembershipEndsAt.Before(end) || !grants.Grants[0].ExpiresAt.Equal(model.CreditMonth(periods[0].MembershipStartsAt, 1)) {
				t.Fatalf("retained queued time: %+v %v", periods, err)
			}
		})
	}
}
