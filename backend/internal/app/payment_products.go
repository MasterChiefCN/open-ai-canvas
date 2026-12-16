// 充值商品：前台可购买的积分档位、存储空间档位与管理端增改。

package app

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func (s *Service) TopupProducts(actor *model.User) ([]model.TopupProduct, error) {
	if actor == nil {
		return nil, Unauthorized("请先登录")
	}
	creditsEnabled, err := s.FeatureEnabled(FeatureCredits)
	if err != nil {
		return nil, err
	}
	products, err := s.repo.TopupProducts(false)
	if err != nil {
		return nil, err
	}
	// 积分功能关闭时只隐藏积分商品，存储空间商品照常售卖。
	visible := make([]model.TopupProduct, 0, len(products))
	policy, err := s.creditPolicy()
	if err != nil {
		return nil, err
	}
	var membershipEnabled *bool
	for _, product := range products {
		if product.Kind == model.TopupProductKindMembership {
			if product.MembershipMonths == 0 {
				continue
			}
			if membershipEnabled == nil {
				enabled, err := s.membershipSalesEnabled()
				if err != nil {
					return nil, err
				}
				membershipEnabled = &enabled
			}
			if !*membershipEnabled || (!creditsEnabled && product.CreditsMicrocredits > 0) {
				continue
			}
		}
		if topupProductKind(product.Kind) == model.TopupProductKindCredits && !creditsEnabled {
			continue
		}
		resolveProductTerms(&product, policy)
		if product.Kind != model.TopupProductKindStorage && checkExpiry(string(product.Kind), product.EffectiveExpiry, false) != nil {
			continue
		}
		if product.PurchaseEligibility == "member" && (actor.MembershipUntil == nil || !actor.MembershipUntil.After(time.Now())) {
			continue
		}
		if strings.HasPrefix(product.PurchaseEligibility, "group:") {
			group, _, err := s.effectiveMembershipGroup(actor, time.Now())
			if err != nil {
				return nil, err
			}
			if group.Code != strings.TrimPrefix(product.PurchaseEligibility, "group:") {
				continue
			}
		}
		visible = append(visible, product)
	}
	settings, err := s.paymentSettings()
	if err != nil {
		return nil, err
	}
	sortTopupProductsByCurrency(visible, settings.DefaultCurrency)
	decorated := decorateTopupProducts(visible, time.Now())
	s.fillTopupProductGroupNames(decorated)
	return decorated, nil
}

func (s *Service) AdminTopupProducts(actor *model.User, archived ...bool) ([]model.TopupProduct, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	products, err := s.repo.TopupProducts(true, archived...)
	if err != nil {
		return nil, err
	}
	policy, err := s.creditPolicy()
	if err != nil {
		return nil, err
	}
	for i := range products {
		resolveProductTerms(&products[i], policy)
	}
	decorated := decorateTopupProducts(products, time.Now())
	s.fillTopupProductGroupNames(decorated)
	return decorated, nil
}

func (s *Service) fillTopupProductGroupNames(products []model.TopupProduct) {
	hasGroup := false
	for i := range products {
		if strings.TrimSpace(products[i].MembershipGroup) != "" {
			hasGroup = true
			break
		}
	}
	if !hasGroup {
		return
	}
	names := s.userGroupNameMap()
	for i := range products {
		products[i].MembershipGroupName = lookupUserGroupName(names, products[i].MembershipGroup)
	}
}

func decorateTopupProducts(products []model.TopupProduct, now time.Time) []model.TopupProduct {
	for index := range products {
		product := &products[index]
		product.Kind = topupProductKind(product.Kind)
		if product.SaleStrategy == "" {
			product.SaleStrategy = model.TopupSaleStrategyUnlimited
		}
		product.CanPurchase = product.Enabled
		product.SaleStatus = "on_sale"
		if !product.Enabled {
			product.CanPurchase = false
			product.SaleStatus = "disabled"
		} else if product.SaleStrategy == model.TopupSaleStrategyInventory && product.StockRemaining <= 0 {
			product.CanPurchase = false
			product.SaleStatus = "sold_out"
		} else if product.SaleStrategy == model.TopupSaleStrategyTimed {
			if product.SaleStartAt != nil && now.Before(*product.SaleStartAt) {
				product.CanPurchase = false
				product.SaleStatus = "upcoming"
			} else if product.SaleEndAt != nil && !now.Before(*product.SaleEndAt) {
				product.CanPurchase = false
				product.SaleStatus = "ended"
			}
		}
	}
	return products
}

func (s *Service) CreateTopupProduct(actor *model.User, request TopupProductRequest) (*model.TopupProduct, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	if strings.TrimSpace(request.Currency) == "" {
		settings, settingsErr := s.paymentSettings()
		if settingsErr != nil {
			return nil, settingsErr
		}
		request.Currency = settings.DefaultCurrency
	}
	product, err := topupProductFromRequest(newID(), actor.ID, request, 0, 0)
	if err != nil {
		return nil, err
	}
	if err := s.repo.CreateTopupProduct(product); err != nil {
		if errors.Is(err, repository.ErrMembershipGroupMissing) {
			return nil, BadAuthRequest("用户分组不存在，请刷新后重新选择")
		}
		return nil, err
	}
	if err := s.appendAdminAudit(actor, "topup_product.create", "topup_product", product.ID, "创建充值商品", map[string]any{"terms": product.CreditTerms, "membershipGroup": product.MembershipGroup, "kind": product.Kind, "amountFen": product.AmountFen, "currency": product.Currency, "creditsMicrocredits": product.CreditsMicrocredits, "storageBytes": product.StorageBytes, "storageDurationDays": product.StorageDurationDays, "saleStrategy": product.SaleStrategy}); err != nil {
		return nil, err
	}
	if strings.TrimSpace(product.MembershipGroup) != "" {
		product.MembershipGroupName = lookupUserGroupName(s.userGroupNameMap(), product.MembershipGroup)
	}
	return product, nil
}

func (s *Service) UpdateTopupProduct(actor *model.User, id string, request TopupProductRequest) (*model.TopupProduct, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return nil, err
	}
	id = strings.TrimSpace(id)
	var previous model.TopupProduct
	var product *model.TopupProduct
	// 已售数量必须在锁住商品行之后计算，否则会覆盖并发下单扣减或关单退回的库存。
	err := s.repo.UpdateTopupProduct(id, func(existing *model.TopupProduct) (*model.TopupProduct, error) {
		// 类型决定发放的权益，已上架商品不允许改类型，避免历史订单与后台列表含义错位。
		if topupProductKind(request.Kind) != topupProductKind(existing.Kind) {
			return nil, BadAuthRequest("商品类型创建后不能修改，请新建商品")
		}
		if strings.TrimSpace(request.Currency) == "" {
			request.Currency = firstNonEmpty(existing.Currency, model.PriceCurrencyCNY)
		}
		previous = *existing
		consumed := existing.StockTotal - existing.StockRemaining
		if existing.SaleStrategy != model.TopupSaleStrategyInventory {
			consumed = 0
		}
		built, buildErr := topupProductFromRequest(id, actor.ID, request, existing.StockTotal, consumed)
		if buildErr != nil {
			return nil, buildErr
		}
		product = built
		return built, nil
	})
	if errors.Is(err, repository.ErrMembershipGroupMissing) {
		return nil, BadAuthRequest("用户分组不存在，请刷新后重新选择")
	}
	if err != nil {
		return nil, err
	}
	if err := s.appendAdminAudit(actor, "topup_product.update", "topup_product", product.ID, "更新充值商品", map[string]any{"before": previous, "after": product}); err != nil {
		return nil, err
	}
	updated, err := s.repo.TopupProduct(product.ID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(updated.MembershipGroup) != "" {
		updated.MembershipGroupName = lookupUserGroupName(s.userGroupNameMap(), updated.MembershipGroup)
	}
	return updated, nil
}

func topupProductFromRequest(id, actorID string, request TopupProductRequest, stockArgs ...int64) (*model.TopupProduct, error) {
	var consumed int64
	if len(stockArgs) > 1 {
		consumed = stockArgs[1]
	}
	name := strings.TrimSpace(request.Name)
	if name == "" || len([]rune(name)) > 120 {
		return nil, BadAuthRequest("充值商品名称不能为空且不能超过 120 个字符")
	}
	currency, err := normalizePaymentCurrency(request.Currency)
	if err != nil {
		return nil, err
	}
	// AmountFen 是货币最小单位（分 / 美分），两种货币上限都是 100 万主单位。
	if request.AmountFen <= 0 || request.AmountFen > 100_000_000 {
		return nil, BadAuthRequest("充值金额必须为 0.01 至 1,000,000 " + currency)
	}
	kind := topupProductKind(request.Kind)
	if request.Kind != "" && request.Kind != model.TopupProductKindCredits && request.Kind != model.TopupProductKindStorage && request.Kind != model.TopupProductKindMembership {
		return nil, BadAuthRequest("商品类型无效")
	}
	if kind == model.TopupProductKindStorage {
		request.CreditTerms = model.CreditTerms{}
		request.MembershipGroup = ""
	} else {
		if request.CreditExpiry != "" && request.Enabled {
			if err := checkExpiry(string(kind), request.CreditExpiry, false); err != nil {
				return nil, err
			}
		}
		if kind == model.TopupProductKindMembership {
			request.MembershipGroup = strings.TrimSpace(request.MembershipGroup)
			if request.MembershipMonths < 1 || request.MembershipMonths > 120 || request.MembershipGroup == "" {
				return nil, BadAuthRequest("请选择会员组并填写 1–120 个月")
			}
			request.PurchaseEligibility = ""
		} else {
			request.MembershipMonths = 0
			request.MembershipGroup = ""
			e := request.PurchaseEligibility
			if e == "" {
				request.PurchaseEligibility = "member"
			} else if e != "member" && e != "all" && (!strings.HasPrefix(e, "group:") || len(e) <= 6) {
				return nil, BadAuthRequest("购买资格无效")
			}
		}
	}
	switch kind {
	case model.TopupProductKindStorage:
		if request.CreditsMicrocredits != 0 {
			return nil, BadAuthRequest("存储空间商品不能同时发放积分")
		}
		if err := validStorageGrantSize(request.StorageBytes, request.StorageDurationDays); err != nil {
			return nil, err
		}
	default:
		if request.StorageBytes != 0 || request.StorageDurationDays != 0 {
			return nil, BadAuthRequest("积分商品不能设置存储空间")
		}
		if request.CreditsMicrocredits <= 0 || request.CreditsMicrocredits > maxTopupCreditsMicrocredits {
			return nil, BadAuthRequest("充值积分必须为 0.000001 至 10 亿积分")
		}
	}
	strategy := request.SaleStrategy
	if strategy == "" {
		strategy = model.TopupSaleStrategyUnlimited
	}
	if strategy != model.TopupSaleStrategyUnlimited && strategy != model.TopupSaleStrategyPeriodic && strategy != model.TopupSaleStrategyInventory && strategy != model.TopupSaleStrategyTimed {
		return nil, BadAuthRequest("上架策略无效")
	}
	if strategy == model.TopupSaleStrategyPeriodic && (request.PeriodDays <= 0 || request.PeriodDays > 3650 || request.PeriodPurchaseLimit <= 0 || request.PeriodPurchaseLimit > 100000) {
		return nil, BadAuthRequest("周期性商品需设置有效的周期天数和购买次数")
	}
	if strategy == model.TopupSaleStrategyInventory && request.StockTotal <= 0 {
		return nil, BadAuthRequest("库存性商品库存必须大于 0")
	}
	if strategy == model.TopupSaleStrategyTimed && (request.SaleStartAt == nil || request.SaleEndAt == nil || !request.SaleEndAt.After(*request.SaleStartAt)) {
		return nil, BadAuthRequest("限时商品必须设置有效的发售和结束时间")
	}
	stockRemaining := int64(0)
	if strategy == model.TopupSaleStrategyInventory {
		if consumed < 0 {
			consumed = 0
		}
		if request.StockTotal < consumed {
			return nil, BadAuthRequest(fmt.Sprintf("库存不能低于已售数量（至少 %d）", consumed))
		}
		stockRemaining = request.StockTotal - consumed
	}
	return &model.TopupProduct{
		CreditTerms: request.CreditTerms, MembershipTerms: model.MembershipTerms{MembershipGroup: request.MembershipGroup},
		ID: id, Name: name, Description: truncateRunes(strings.TrimSpace(request.Description), 500),
		Kind: kind, AmountFen: request.AmountFen, Currency: currency, CreditsMicrocredits: request.CreditsMicrocredits,
		StorageBytes: request.StorageBytes, StorageDurationDays: request.StorageDurationDays,
		Enabled: request.Enabled, SortOrder: request.SortOrder, SaleStrategy: strategy,
		PeriodDays: request.PeriodDays, PeriodPurchaseLimit: request.PeriodPurchaseLimit,
		StockTotal: request.StockTotal, StockRemaining: stockRemaining,
		SaleStartAt: request.SaleStartAt, SaleEndAt: request.SaleEndAt,
		CreatedBy: actorID, UpdatedBy: actorID,
	}, nil
}

func resolveProductTerms(p *model.TopupProduct, policy CreditPolicy) {
	if p.Kind == model.TopupProductKindStorage {
		return
	}
	p.Kind = topupProductKind(p.Kind)
	if p.Kind == model.TopupProductKindCredits && p.PurchaseEligibility == "" {
		p.PurchaseEligibility = "member"
	}
	p.EffectiveExpiry = p.CreditExpiry
	if p.EffectiveExpiry == "" {
		p.EffectiveExpiry = policy.Expiry[string(p.Kind)]
	}
	snapshot := *p
	snapshot.StockRemaining = 0
	snapshot.UpdatedAt = time.Time{}
	snapshot.TermsVersion = ""
	snapshot.MembershipGroupName = ""
	data, _ := json.Marshal(snapshot)
	p.TermsVersion = fmt.Sprintf("%x", sha256.Sum256(data))
}

func (s *Service) SetProductEnabled(actor *model.User, id string, enabled bool) error {
	if err := s.RequireAdmin(actor); err != nil {
		return err
	}
	err := s.repo.UpdateTopupProduct(id, func(p *model.TopupProduct) (*model.TopupProduct, error) {
		if enabled {
			if (p.Kind == model.TopupProductKindMembership && p.MembershipMonths == 0) || (p.Kind == model.TopupProductKindCredits && p.PurchaseEligibility == "") {
				return nil, BadAuthRequest("请先编辑旧商品并确认权益和购买资格")
			}
			if p.CreditExpiry != "" {
				if err := checkExpiry(string(p.Kind), p.CreditExpiry, false); err != nil {
					return nil, err
				}
			}
		}
		p.Enabled = enabled
		p.UpdatedBy = actor.ID
		return p, nil
	})
	if err != nil {
		return err
	}
	return s.appendAdminAudit(actor, "topup_product.enabled", "topup_product", id, "修改商品上架状态", map[string]any{"enabled": enabled})
}

func (s *Service) DeleteProduct(actor *model.User, id string) (bool, error) {
	if err := s.RequireAdmin(actor); err != nil {
		return false, err
	}
	return s.repo.DeleteProduct(id, actor.ID)
}
