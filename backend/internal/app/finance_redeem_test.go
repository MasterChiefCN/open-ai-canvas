package app

import (
	"testing"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestRedeemBatchCanBeReviewedAndRecordsAuditIP(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.SystemSetting{}, &model.User{}, &model.CreditAccount{}, &model.CreditLedgerEntry{}, &model.CreditGrant{}, &model.SubscriptionPeriod{}, &model.BillingCreditAllocation{}, &model.RedeemBatch{}, &model.RedeemCode{}, &model.AdminAuditEvent{}); err != nil {
		t.Fatal(err)
	}
	admin := &model.User{ID: "admin-1", Username: "admin", DisplayName: "管理员", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	user := &model.User{ID: "user-1", Username: "alice", DisplayName: "Alice", Role: model.UserRoleUser, Status: model.UserStatusActive}
	if err := db.Create(admin).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(user).Error; err != nil {
		t.Fatal(err)
	}
	svc := &Service{repo: repository.New(db), dataDir: t.TempDir()}
	created, err := svc.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{AmountMicrocredits: CreditScale, Count: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(created.Codes) != 2 {
		t.Fatalf("created codes = %d", len(created.Codes))
	}
	page, err := svc.AdminRedeemCodePage(admin, created.Batch.ID, "", 1, 50)
	if err != nil {
		t.Fatal(err)
	}
	if !page.PlaintextAvailable || len(page.Codes) != 2 || page.Codes[0].Code == "" {
		t.Fatalf("initial code page = %#v", page)
	}
	if _, err := svc.RedeemCredits(user, created.Codes[0], "203.0.113.8"); err != nil {
		t.Fatal(err)
	}
	redeemed, err := svc.AdminRedeemCodePage(admin, created.Batch.ID, "redeemed", 1, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(redeemed.Codes) != 1 || redeemed.Codes[0].RedeemedBy != user.ID || redeemed.Codes[0].RedeemedUsername != user.Username || redeemed.Codes[0].RedeemedIP != "203.0.113.8" || redeemed.Codes[0].RedeemedAt == nil {
		t.Fatalf("redeemed code = %#v", redeemed.Codes)
	}
}

func TestRedeemBatchOnePerUserLimit(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.SystemSetting{}, &model.User{}, &model.CreditAccount{}, &model.CreditLedgerEntry{}, &model.CreditGrant{}, &model.SubscriptionPeriod{}, &model.BillingCreditAllocation{}, &model.RedeemBatch{}, &model.RedeemCode{}, &model.AdminAuditEvent{}); err != nil {
		t.Fatal(err)
	}
	admin := &model.User{ID: "admin-1", Username: "admin", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	userA := &model.User{ID: "user-a", Username: "alice", Role: model.UserRoleUser, Status: model.UserStatusActive}
	userB := &model.User{ID: "user-b", Username: "bob", Role: model.UserRoleUser, Status: model.UserStatusActive}
	for _, record := range []*model.User{admin, userA, userB} {
		if err := db.Create(record).Error; err != nil {
			t.Fatal(err)
		}
	}
	svc := &Service{repo: repository.New(db), dataDir: t.TempDir()}

	limited, err := svc.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{AmountMicrocredits: CreditScale, Count: 2, OnePerUser: true})
	if err != nil {
		t.Fatal(err)
	}
	if !limited.Batch.OnePerUser {
		t.Fatalf("expected OnePerUser=true on created batch")
	}
	if _, err := svc.RedeemCredits(userA, limited.Codes[0], "127.0.0.1"); err != nil {
		t.Fatalf("first redeem failed: %v", err)
	}
	if _, err := svc.RedeemCredits(userA, limited.Codes[1], "127.0.0.1"); err == nil {
		t.Fatalf("expected second redeem in same limited batch to be rejected")
	}
	// 第二张码未被作废，另一个账号仍可正常兑换。
	if _, err := svc.RedeemCredits(userB, limited.Codes[1], "127.0.0.1"); err != nil {
		t.Fatalf("other user should still redeem unused code: %v", err)
	}

	unlimited, err := svc.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{AmountMicrocredits: CreditScale, Count: 2, OnePerUser: false})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RedeemCredits(userA, unlimited.Codes[0], "127.0.0.1"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RedeemCredits(userA, unlimited.Codes[1], "127.0.0.1"); err != nil {
		t.Fatalf("unlimited batch should allow multiple redemptions per user: %v", err)
	}
}

func TestMembershipRedeemBatchLifecycle(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	admin := &model.User{ID: "admin", Username: "admin", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	user, err := s.repo.User("user")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.EnsureDefaultUserGroup(); err != nil {
		t.Fatal(err)
	}
	vip, err := s.CreateUserGroup(admin, UserGroupRequest{Code: "vip", Name: "VIP 会员", RatioBasisPoints: 8000, AllChannels: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateUserGroup(admin, UserGroupRequest{Code: "studio", Name: "工作室版", RatioBasisPoints: 6000, AllChannels: true}); err != nil {
		t.Fatal(err)
	}
	plan, err := s.CreateTopupProduct(admin, TopupProductRequest{
		CreditTerms:         model.CreditTerms{MembershipMonths: 3},
		MembershipGroup:     "vip",
		Name:                "进阶版",
		Kind:                model.TopupProductKindMembership,
		AmountFen:           5000,
		Currency:            "CNY",
		CreditsMicrocredits: 1650 * CreditScale,
		Enabled:             true,
	})
	if err != nil {
		t.Fatal(err)
	}
	// 创建仅限 VIP 分组可购的积分加量包，验证通过兑换码开通会员后也能购买。
	vipAddon, err := s.CreateTopupProduct(admin, TopupProductRequest{
		CreditTerms:         model.CreditTerms{PurchaseEligibility: "group:vip"},
		Name:                "VIP 加油包",
		Kind:                model.TopupProductKindCredits,
		AmountFen:           1000,
		Currency:            "CNY",
		CreditsMicrocredits: 300 * CreditScale,
		Enabled:             true,
	})
	if err != nil {
		t.Fatal(err)
	}

	// 校验非法参数。
	if _, err := s.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{Kind: "invalid", Count: 1}); err == nil {
		t.Fatal("expected invalid kind error")
	}
	if _, err := s.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{
		Kind: model.RedeemBatchKindMembership, MembershipProductName: "进阶版", MembershipMonths: 1, MembershipGroup: "vip",
		AmountMicrocredits: 100 * CreditScale, Count: 1, AllowedCapability: model.RedeemCapabilityImage,
	}); err == nil {
		t.Fatal("expected capability restriction on membership batch to fail")
	}
	if _, err := s.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{
		Kind: model.RedeemBatchKindMembership, MembershipProductName: "进阶版", MembershipMonths: 1, MembershipGroup: "missing-group",
		AmountMicrocredits: 100 * CreditScale, Count: 1,
	}); err == nil {
		t.Fatal("expected missing membership group to fail")
	}

	// 保持在线会员销售关闭，验证卡密模式不依赖在线售卖开关。
	created, err := s.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{
		Kind:                model.RedeemBatchKindMembership,
		MembershipProductID: plan.ID,
		Count:               2,
		OnePerUser:          true,
		Note:                "合作渠道进阶版季卡",
	})
	if err != nil {
		t.Fatalf("AdminCreateRedeemBatch(membership) error = %v", err)
	}
	if created.Batch.Kind != model.RedeemBatchKindMembership || created.Batch.MembershipProductName != "进阶版" || created.Batch.MembershipMonths != 3 || created.Batch.MembershipGroup != "vip" || created.Batch.MembershipGroupName != "VIP 会员" || created.Batch.AmountMicrocredits != 1650*CreditScale || created.Batch.CreditExpiry != "period" {
		t.Fatalf("unexpected membership batch = %+v", created.Batch)
	}
	if _, err := s.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{AmountMicrocredits: 10 * CreditScale, Count: 1, Note: "普通积分批"}); err != nil {
		t.Fatal(err)
	}
	onlyMembership, err := s.AdminRedeemBatchPage(admin, AdminListQuery{Type: "membership", Page: 1, Limit: 20})
	if err != nil || len(onlyMembership.Batches) != 1 || onlyMembership.Batches[0].MembershipGroupName != "VIP 会员" {
		t.Fatalf("membership filter = %+v, err = %v", onlyMembership, err)
	}
	onlyCredits, err := s.AdminRedeemBatchPage(admin, AdminListQuery{Type: "credits", Page: 1, Limit: 20})
	if err != nil || len(onlyCredits.Batches) != 1 || onlyCredits.Batches[0].Kind != model.RedeemBatchKindCredits {
		t.Fatalf("credits filter = %+v, err = %v", onlyCredits, err)
	}
	// 未使用会员兑换码引用 vip 分组时，不能删除该分组。
	if err := s.DeleteUserGroup(admin, vip.ID); err == nil {
		t.Fatal("expected group deletion to fail while referenced by membership redeem batch")
	}

	// 用户核销第 1 张会员兑换码。
	beforeAccount, err := s.repo.CreditAccount(user.ID)
	if err != nil {
		t.Fatal(err)
	}
	res1, err := s.RedeemCode(user, created.Codes[0], "198.51.100.10")
	if err != nil {
		t.Fatalf("RedeemCode(membership) error = %v", err)
	}
	if res1.Kind != model.RedeemBatchKindMembership || res1.Membership == nil || res1.Membership.ProductName != "进阶版" || res1.Membership.MembershipGroup != "vip" || res1.Membership.MembershipGroupName != "VIP 会员" || res1.Membership.MembershipMonths != 3 {
		t.Fatalf("unexpected redeem result = %+v", res1)
	}
	wantAvailable := beforeAccount.AvailableMicrocredits + 1650*CreditScale
	if res1.Account.AvailableMicrocredits != wantAvailable {
		t.Fatalf("available credits = %d, want %d", res1.Account.AvailableMicrocredits, wantAvailable)
	}
	var totalPeriods, grantedPeriods int64
	if err := db.Model(&model.SubscriptionPeriod{}).Where("user_id = ?", user.ID).Count(&totalPeriods).Error; err != nil || totalPeriods != 3 {
		t.Fatalf("total subscription periods = %d, err = %v", totalPeriods, err)
	}
	if err := db.Model(&model.SubscriptionPeriod{}).Where("user_id = ? AND granted_at IS NOT NULL", user.ID).Count(&grantedPeriods).Error; err != nil || grantedPeriods != 1 {
		t.Fatalf("granted subscription periods = %d, err = %v", grantedPeriods, err)
	}
	reloadedUser, err := s.repo.User(user.ID)
	if err != nil || reloadedUser.MembershipUntil == nil || !reloadedUser.MembershipUntil.Equal(res1.Membership.EndsAt) {
		t.Fatalf("reloaded user membershipUntil = %+v, err = %v", reloadedUser, err)
	}
	pubGroup := s.PublicUserGroupFor(reloadedUser)
	if pubGroup == nil || pubGroup.Code != "vip" || pubGroup.Name != "VIP 会员" || pubGroup.MembershipEndsAt == nil || !pubGroup.MembershipEndsAt.Equal(res1.Membership.EndsAt) {
		t.Fatalf("PublicUserGroupFor = %+v", pubGroup)
	}
	// 验证已兑换会员能看到并校验通过 VIP 专属加油包。
	visibleProducts, err := s.TopupProducts(reloadedUser)
	if err != nil || len(visibleProducts) != 1 || visibleProducts[0].ID != vipAddon.ID {
		t.Fatalf("TopupProducts for redeemed VIP = %+v, err = %v", visibleProducts, err)
	}
	order := &model.PaymentOrder{
		ID: newID(), UserID: reloadedUser.ID, IdempotencyKey: newID(), MerchantOrderNo: "M" + newID()[:16],
		ProductID: vipAddon.ID, ProductName: vipAddon.Name, ProductKind: model.TopupProductKindCredits,
		ProviderID: "epay", AmountFen: vipAddon.AmountFen, Currency: vipAddon.Currency,
		ChargeAmountFen: vipAddon.AmountFen, ChargeCurrency: vipAddon.Currency,
		CreditsMicrocredits: vipAddon.CreditsMicrocredits,
		CreditTerms:         model.CreditTerms{CreditExpiry: visibleProducts[0].EffectiveExpiry, PurchaseEligibility: "group:vip"},
		Status:              model.PaymentOrderCreated, ExpiresAt: time.Now().Add(30 * time.Minute),
	}
	if _, createdOrder, err := s.repo.CreatePaymentOrderWithProductReservation(order); err != nil || !createdOrder {
		t.Fatalf("redeemed VIP should satisfy group:vip checkout eligibility: created=%v err=%v", createdOrder, err)
	}

	// 同批次限兑 1 次校验。
	if _, err := s.RedeemCode(reloadedUser, created.Codes[1], "198.51.100.10"); err == nil {
		t.Fatal("expected second redeem in onePerUser membership batch to fail")
	}

	// 核销第二批自定义会员卡（0 月度积分，仅分组权益），验证同时生效，短卡不缩短原有效期。
	customBatch, err := s.AdminCreateRedeemBatch(admin, CreateRedeemBatchRequest{
		Kind:                  model.RedeemBatchKindMembership,
		MembershipProductName: "工作室体验卡",
		MembershipMonths:      1,
		MembershipGroup:       "studio",
		AmountMicrocredits:    0,
		Count:                 1,
	})
	if err != nil {
		t.Fatalf("AdminCreateRedeemBatch(custom zero-credit) error = %v", err)
	}
	res2, err := s.RedeemCode(reloadedUser, customBatch.Codes[0], "198.51.100.11")
	if err != nil {
		t.Fatalf("RedeemCode(second membership) error = %v", err)
	}
	if !res2.Membership.StartsAt.Before(res1.Membership.EndsAt) || !res2.Membership.EndsAt.Equal(model.CreditMonth(res2.Membership.StartsAt, 1)) {
		t.Fatalf("second membership did not start immediately: first=%+v second=%+v", res1.Membership, res2.Membership)
	}
	if latest, err := s.repo.User(user.ID); err != nil || latest.MembershipUntil == nil || !latest.MembershipUntil.Equal(res1.Membership.EndsAt) {
		t.Fatalf("short redemption truncated the existing membership: %+v, %v", latest, err)
	}
	// 0 月度积分不新增 SubscriptionPeriod。
	if err := db.Model(&model.SubscriptionPeriod{}).Where("user_id = ?", user.ID).Count(&totalPeriods).Error; err != nil || totalPeriods != 3 {
		t.Fatalf("zero-credit membership should not create subscription periods, got %d (err=%v)", totalPeriods, err)
	}
	status, err := s.MembershipStatus(reloadedUser)
	if err != nil || len(status.Periods) != 2 || status.Periods[0].MembershipGroupName != "VIP 会员" || status.Periods[1].MembershipGroupName != "工作室版" || !status.Periods[1].MembershipStartsAt.Before(status.Periods[0].MembershipEndsAt) || status.EffectiveGroup != "vip" {
		t.Fatalf("MembershipStatus = %+v, err = %v", status, err)
	}
	codePage, err := s.AdminRedeemCodePage(admin, created.Batch.ID, "redeemed", 1, 50)
	if err != nil || len(codePage.Codes) != 1 || codePage.Codes[0].MembershipStartsAt == nil || codePage.Codes[0].MembershipEndsAt == nil || codePage.Batch.MembershipGroupName != "VIP 会员" {
		t.Fatalf("AdminRedeemCodePage = %+v, err = %v", codePage, err)
	}
}
