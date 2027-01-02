package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/payment"
	"yingce/backend/internal/protocol"
	paymentplugins "yingce/backend/payment-plugins"
)

func TestMembershipPaidLifecycle(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	admin := &model.User{ID: "admin", Role: model.UserRoleAdmin}
	user, err := s.repo.User("user")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.EnsureDefaultUserGroup(); err != nil {
		t.Fatal(err)
	}
	for i, group := range []struct{ code, name string }{{"vip", "VIP 会员"}, {"studio", "工作室版"}} {
		if _, err := s.CreateUserGroup(admin, UserGroupRequest{Code: group.code, Name: group.name, MembershipPriority: &i, RatioBasisPoints: 8000, AllChannels: true}); err != nil {
			t.Fatal(err)
		}
	}
	planReq := func(name string, months int, group string, credits int64) TopupProductRequest {
		return TopupProductRequest{
			CreditTerms:         model.CreditTerms{MembershipMonths: months},
			MembershipGroup:     group,
			Name:                name,
			Kind:                model.TopupProductKindMembership,
			AmountFen:           100,
			Currency:            "CNY",
			CreditsMicrocredits: credits,
			Enabled:             true,
		}
	}
	if _, err := s.CreateTopupProduct(user, planReq("月卡", 1, "vip", 500*CreditScale)); err == nil {
		t.Fatal("non-admin created membership product")
	}
	monthPlan, err := s.CreateTopupProduct(admin, planReq("月卡", 1, "vip", 500*CreditScale))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateTopupProduct(admin, planReq("季卡", 3, "vip", 500*CreditScale)); err != nil {
		t.Fatal(err)
	}
	yearPlan, err := s.CreateTopupProduct(admin, planReq("年卡", 12, "vip", 500*CreditScale))
	if err != nil {
		t.Fatal(err)
	}
	private, err := s.TopupProducts(user)
	if err != nil || len(private) != 0 {
		t.Fatalf("sales default: %v %v", private, err)
	}
	if err := s.SetMembershipSales(admin, true); err != nil {
		t.Fatal(err)
	}
	cards, err := s.TopupProducts(user)
	if err != nil || len(cards) != 3 {
		t.Fatalf("available cards: %v %v", cards, err)
	}
	if cards[0].MembershipGroupName != "VIP 会员" {
		t.Fatalf("expected group display name on product, got %+v", cards[0])
	}

	// 使用真实易支付适配器生成收银台并查单，隔离的本地网关返回支付凭据。
	gateway := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.URL.Query().Get("out_trade_no")
		if r.URL.Path != "/api.php" || id == "" {
			http.Error(w, "unknown order", 400)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"code": 1, "status": 1, "trade_no": "trade-" + id, "out_trade_no": id, "money": "1.00"})
	}))
	defer gateway.Close()
	provider := paymentplugins.NewEpayProvider(gateway.Client())
	desc := provider.Descriptor()
	s.paymentRegistry, err = payment.NewRegistry(provider)
	if err != nil {
		t.Fatal(err)
	}
	s.pluginRuntime = &pluginRuntime{plugins: map[string]pluginRecord{desc.PluginID: {Metadata: protocol.Metadata{ID: desc.PluginID, Version: desc.PluginVersion}, Status: "enabled", Source: PluginOriginOfficial}}}
	config, err := json.Marshal(payment.Config{"pid": "local", "key": "test", "gateway": gateway.URL, "publicBaseUrl": "https://example.invalid", "submitMode": "submit", "payTypes": "alipay"})
	if err != nil {
		t.Fatal(err)
	}
	cipher, err := s.encryptSettingSecret(string(config))
	if err != nil {
		t.Fatal(err)
	}
	if err := s.repo.CreatePaymentProviderConfig(&model.PaymentProviderConfig{ID: "test-config", ProviderID: desc.ID, PluginID: desc.PluginID, PluginVersion: desc.PluginVersion, ConfigCipher: cipher, Enabled: true, CloseAfterMinutes: 30}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.PluginPlatformState{PluginID: desc.PluginID, Available: true}).Error; err != nil {
		t.Fatal(err)
	}
	buy := func(productID string) (*PaymentOrderView, error) {
		p, err := s.repo.TopupProduct(productID)
		if err != nil {
			return nil, err
		}
		policy, err := s.creditPolicy()
		if err != nil {
			return nil, err
		}
		resolveProductTerms(p, policy)
		return s.CreatePaymentOrder(t.Context(), user, CreatePaymentOrderRequest{ProductID: p.ID, ProviderID: desc.ID, IdempotencyKey: newID(), MembershipVersion: p.TermsVersion})
	}
	pay := func(order *PaymentOrderView) *PaymentOrderView {
		paid, err := s.QueryPaymentOrder(t.Context(), user, order.ID)
		if err != nil || paid.Status != model.PaymentOrderCredited || paid.MembershipStartsAt == nil || paid.MembershipEndsAt == nil {
			t.Fatalf("pay: %+v %v", paid, err)
		}
		return paid
	}
	first, err := buy(monthPlan.ID)
	if err != nil {
		t.Fatal(err)
	}
	first = pay(first)
	renew, err := buy(monthPlan.ID)
	if err != nil {
		t.Fatal(err)
	}
	renew = pay(renew)
	if !renew.MembershipStartsAt.Before(*first.MembershipEndsAt) || !renew.MembershipEndsAt.Equal(model.CreditMonth(*renew.MembershipStartsAt, 1)) {
		t.Fatalf("renewal did not start immediately: %+v", renew)
	}
	if _, err := s.UpdateTopupProduct(admin, yearPlan.ID, planReq("年卡", 12, "studio", 200*CreditScale)); err != nil {
		t.Fatal(err)
	}
	change, err := buy(yearPlan.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateTopupProduct(admin, yearPlan.ID, planReq("年卡", 12, "vip", 300*CreditScale)); err != nil {
		t.Fatal(err)
	}
	if err := s.SetMembershipSales(admin, false); err != nil {
		t.Fatal(err)
	}
	if _, err := buy(monthPlan.ID); err == nil {
		t.Fatal("sale after shutdown")
	}
	change = pay(change)
	if !change.MembershipStartsAt.Before(*renew.MembershipEndsAt) || change.MembershipGroup != "studio" || change.MembershipGroupName != "工作室版" || change.CreditsMicrocredits != 200*CreditScale || change.MembershipMonths != 12 || !change.MembershipEndsAt.Equal(model.CreditMonth(*change.MembershipStartsAt, 12)) {
		t.Fatalf("change snapshot: %+v", change)
	}
	// 重复确认从与通知、对账相同的完成入口进入。
	if _, err := s.applyPaymentResult(desc.ID, payment.Result{MerchantOrderNo: first.MerchantOrderNo, Paid: true, ProviderTradeNo: "trade-" + first.MerchantOrderNo, AmountFen: 100, Currency: "CNY"}); err != nil {
		t.Fatal(err)
	}
	actor, err := s.repo.User("user")
	if err != nil {
		t.Fatal(err)
	}
	if actor.UserGroup != "" || actor.MembershipUntil == nil || !actor.MembershipUntil.Equal(*change.MembershipEndsAt) {
		t.Fatalf("base group or expiry changed: %+v", actor)
	}
	status, err := s.MembershipStatus(actor)
	if err != nil || status.SalesEnabled || len(status.Periods) != 3 {
		t.Fatalf("schedule: %+v %v", status, err)
	}
	if status.BaseGroupName != "默认分组" || status.EffectiveGroup != "studio" || status.Periods[2].MembershipGroupName != "VIP 会员" || status.Periods[0].MembershipGroupName != "工作室版" {
		t.Fatalf("expected group display names on membership status: %+v", status)
	}
	if g := s.PublicUserGroupFor(actor); g == nil || g.Code != "studio" {
		t.Fatalf("session: %+v", g)
	}
	quote, err := s.QuoteChannelModel("user", ChannelModelQuoteRequest{ChannelID: "channel", ModelKey: "text-test", Intent: ModelRequestIntent{Capability: "text", Operation: "text_generation"}})
	if err != nil || quote.AmountMicrocredits != 80 {
		t.Fatalf("membership price: %+v %v", quote, err)
	}
	atSwitch, _, err := s.effectiveMembershipGroup(actor, *change.MembershipStartsAt)
	if err != nil || atSwitch.Code != "studio" {
		t.Fatalf("switch: %+v %v", atSwitch, err)
	}
	// 用管理员业务入口修改基础组，最后一张卡到期时取新基础组。
	base := "vip"
	if _, err := s.UpdateUser(admin, user.ID, UpdateUserRequest{UserGroup: &base}); err != nil {
		t.Fatal(err)
	}
	actor, err = s.repo.User(user.ID)
	if err != nil || actor.MembershipUntil == nil || !actor.MembershipUntil.Equal(*change.MembershipEndsAt) {
		t.Fatalf("lost paid entitlement: %+v %v", actor, err)
	}
	expired, end, err := s.effectiveMembershipGroup(actor, *change.MembershipEndsAt)
	if err != nil || expired.Code != base || end != nil {
		t.Fatalf("restore: %+v %v", expired, err)
	}
	var bonuses []model.CreditLedgerEntry
	if err := db.Where("type = ?", model.CreditLedgerMembershipBonus).Find(&bonuses).Error; err != nil || len(bonuses) != 3 {
		t.Fatalf("bonuses: %v %v", len(bonuses), err)
	}
	var totalPeriods, grantedPeriods, pendingPeriods int64
	if err := db.Model(&model.SubscriptionPeriod{}).Count(&totalPeriods).Error; err != nil || totalPeriods != 14 {
		t.Fatalf("total periods: %d %v", totalPeriods, err)
	}
	if err := db.Model(&model.SubscriptionPeriod{}).Where("granted_at IS NOT NULL").Count(&grantedPeriods).Error; err != nil || grantedPeriods != 3 {
		t.Fatalf("granted periods: %d %v", grantedPeriods, err)
	}
	if err := db.Model(&model.SubscriptionPeriod{}).Where("granted_at IS NULL").Count(&pendingPeriods).Error; err != nil || pendingPeriods != 11 {
		t.Fatalf("pending periods: %d %v", pendingPeriods, err)
	}
	var account model.CreditAccount
	if err := db.First(&account, "user_id = ?", "user").Error; err != nil || account.AvailableMicrocredits != 10000+1200*CreditScale {
		t.Fatalf("wallet: %+v %v", account, err)
	}
	if _, err := s.CreateTopupProduct(admin, TopupProductRequest{Name: "积分包", Kind: model.TopupProductKindCredits, Currency: "CNY", AmountFen: 100, CreditsMicrocredits: CreditScale, Enabled: true}); err != nil {
		t.Fatal(err)
	}
	products, err := s.TopupProducts(actor)
	if err != nil || len(products) != 1 || products[0].Kind != model.TopupProductKindCredits {
		t.Fatalf("independent packs: %v %v", products, err)
	}
	pack, err := s.CreatePaymentOrder(t.Context(), actor, CreatePaymentOrderRequest{ProductID: products[0].ID, ProviderID: desc.ID, IdempotencyKey: newID(), MembershipVersion: products[0].TermsVersion})
	if err != nil {
		t.Fatal(err)
	}
	settled, err := s.QueryPaymentOrder(t.Context(), actor, pack.ID)
	if err != nil || settled.Status != model.PaymentOrderCredited || settled.MembershipEndsAt != nil {
		t.Fatalf("pack: %+v %v", settled, err)
	}
}
