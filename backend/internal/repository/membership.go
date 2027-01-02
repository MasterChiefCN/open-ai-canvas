package repository

import (
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"yingce/backend/internal/model"
)

var ErrMembershipGroupMissing = errors.New("membership group missing")

func (r *Repository) SaveMembershipCard(product *model.TopupProduct) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var group model.UserGroup
		err := tx.Select("id").Clauses(clause.Locking{Strength: "SHARE"}).Where("code = ?", product.MembershipGroup).Take(&group).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrMembershipGroupMissing
		}
		if err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "id"}},
			DoUpdates: clause.AssignmentColumns([]string{"amount_fen", "currency", "credits_microcredits", "enabled", "membership_group", "updated_by", "updated_at"}),
		}).Create(product).Error
	})
}

// 会员列表、会话及结账资格共用排序。相同等级取最晚到期的权益，完全相同再用稳定标识打破平局。
func activeMemberships(tx *gorm.DB, userID string, now time.Time) *gorm.DB {
	at := now.UTC()
	paid := tx.Model(&model.PaymentOrder{}).
		Select("id, product_id, product_name, membership_group, membership_starts_at, membership_ends_at, 'payment' AS source").
		Where("user_id = ? AND product_kind = ? AND status = ? AND membership_starts_at <= ? AND membership_ends_at > ?", userID, model.TopupProductKindMembership, model.PaymentOrderCredited, at, at)
	redeemed := tx.Table("redeem_codes AS c").
		Select("c.id, b.membership_product_id, b.membership_product_name, b.membership_group, c.membership_starts_at, c.membership_ends_at, 'redeem' AS source").
		Joins("JOIN redeem_batches AS b ON b.id = c.batch_id").
		Where("c.redeemed_by = ? AND c.status = ? AND b.kind = ? AND c.membership_starts_at <= ? AND c.membership_ends_at > ?", userID, model.RedeemCodeRedeemed, model.RedeemBatchKindMembership, at, at)
	return tx.Table("(? UNION ALL ?) AS m", paid, redeemed).Select("m.*").
		Joins("LEFT JOIN user_groups AS g ON g.code = m.membership_group").
		Order("COALESCE(g.membership_priority, 0) DESC, m.membership_ends_at DESC, m.membership_group, m.source, m.id")
}

func (r *Repository) MembershipPeriods(userID string, now time.Time) ([]model.MembershipPeriod, error) {
	rows := []model.MembershipPeriod{}
	err := activeMemberships(r.db, userID, now).Scan(&rows).Error
	return rows, err
}

func activeMembershipPeriodTx(tx *gorm.DB, userID string, now time.Time) (string, *time.Time, error) {
	var result model.MembershipPeriod
	if err := activeMemberships(tx, userID, now).Take(&result).Error; err != nil {
		return "", nil, err
	}
	return result.MembershipGroup, &result.MembershipEndsAt, nil
}

func (r *Repository) ActiveMembershipPeriod(userID string, now time.Time) (*model.PaymentOrder, error) {
	group, end, err := activeMembershipPeriodTx(r.db, userID, now)
	if err != nil {
		return nil, err
	}
	return &model.PaymentOrder{MembershipTerms: model.MembershipTerms{MembershipGroup: group}, MembershipEndsAt: end}, nil
}

// 支付和兑换均先锁用户，再锁个人账户。每份订阅按自身到账时间起算。
func activateMembership(tx *gorm.DB, account *model.CreditAccount, first *model.SubscriptionPeriod, months int, rule string) error {
	periods := make([]model.SubscriptionPeriod, 0, months)
	start := first.StartsAt
	for i := 0; i < months; i++ {
		period := *first
		period.ID, period.Sequence = newRepositoryID(), i+1
		if err := period.SetWindow(start, rule); err != nil {
			return err
		}
		periods = append(periods, period)
	}
	if err := tx.CreateInBatches(&periods, 50).Error; err != nil {
		return err
	}
	*first = periods[0]
	return refreshLockedAccount(tx, account, start)
}

func extendMembershipUntil(tx *gorm.DB, userID string, end time.Time) error {
	return tx.Table("users").Where("id = ? AND (membership_until IS NULL OR membership_until < ?)", userID, end).Update("membership_until", end).Error
}

func grantMembership(tx *gorm.DB, order *model.PaymentOrder, now time.Time) error {
	if order.MembershipGroup == "" || (order.MembershipMonths == 0 && (order.MembershipDays <= 0 || order.MembershipDays > 365)) || order.MembershipMonths < 0 || order.MembershipMonths > 120 || order.CreditsMicrocredits < 0 {
		return ErrPaymentOrderStateConflict
	}
	var user model.User
	if err := tx.Select("id").Clauses(clause.Locking{Strength: "UPDATE"}).First(&user, "id = ?", order.UserID).Error; err != nil {
		return err
	}
	start := now.UTC()
	end := start.AddDate(0, 0, order.MembershipDays)
	if order.MembershipMonths > 0 {
		if order.CreditsMicrocredits <= 0 {
			return ErrPaymentOrderStateConflict
		}
		end = model.CreditMonth(start, order.MembershipMonths)
		account, err := lockPersonalAccount(tx, order.UserID)
		if err != nil {
			return err
		}
		first := model.SubscriptionPeriod{UserID: order.UserID, PaymentOrderID: order.ID, ProductName: order.ProductName, AmountMicrocredits: order.CreditsMicrocredits, StartsAt: start}
		if err := activateMembership(tx, &account, &first, order.MembershipMonths, order.CreditExpiry); err != nil {
			return err
		}
	}
	if err := tx.Model(order).Updates(map[string]any{"membership_starts_at": start, "membership_ends_at": end}).Error; err != nil {
		return err
	}
	return extendMembershipUntil(tx, order.UserID, end)
}

func membershipReferencesGroup(tx *gorm.DB, code string) (bool, error) {
	var count int64
	if err := tx.Model(&model.TopupProduct{}).Where("archived_at IS NULL AND (membership_group = ? OR purchase_eligibility = ?)", code, "group:"+code).Count(&count).Error; err != nil || count > 0 {
		return count > 0, err
	}
	now := time.Now().UTC()
	// 渠道可能迟到补单，未发放订单仍需兑现下单时的分组。
	if err := tx.Model(&model.PaymentOrder{}).Where("membership_group = ? AND (status <> ? OR membership_ends_at > ?)", code, model.PaymentOrderCredited, now).Count(&count).Error; err != nil || count > 0 {
		return count > 0, err
	}
	// 未核销且未过期的会员兑换码，或仍在生效中的已核销会员兑换码仍引用该分组。
	err := tx.Table("redeem_codes").
		Joins("JOIN redeem_batches ON redeem_batches.id = redeem_codes.batch_id").
		Where("redeem_batches.kind = ? AND redeem_batches.membership_group = ? AND ((redeem_codes.status = ? AND (redeem_codes.expires_at IS NULL OR redeem_codes.expires_at > ?)) OR (redeem_codes.status = ? AND redeem_codes.membership_ends_at > ?))",
			model.RedeemBatchKindMembership, code, model.RedeemCodeUnused, now, model.RedeemCodeRedeemed, now).
		Count(&count).Error
	return count > 0, err
}
