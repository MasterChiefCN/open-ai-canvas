package repository

import (
	"errors"
	"slices"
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

func (r *Repository) MembershipPeriods(userID string, now time.Time) ([]model.MembershipPeriod, error) {
	rows := []model.MembershipPeriod{}
	cutoff := now.UTC()
	if err := r.db.Model(&model.PaymentOrder{}).Select("product_name, membership_group, membership_starts_at, membership_ends_at").
		Where("user_id = ? AND product_kind = ? AND status = ? AND membership_ends_at > ?", userID, model.TopupProductKindMembership, model.PaymentOrderCredited, cutoff).
		Order("membership_starts_at").Scan(&rows).Error; err != nil {
		return nil, err
	}
	var redeemed []model.MembershipPeriod
	if err := r.db.Table("redeem_codes").
		Select("redeem_batches.membership_product_name AS product_name, redeem_batches.membership_group AS membership_group, redeem_codes.membership_starts_at, redeem_codes.membership_ends_at").
		Joins("JOIN redeem_batches ON redeem_batches.id = redeem_codes.batch_id").
		Where("redeem_codes.redeemed_by = ? AND redeem_codes.status = ? AND redeem_batches.kind = ? AND redeem_codes.membership_ends_at > ?", userID, model.RedeemCodeRedeemed, model.RedeemBatchKindMembership, cutoff).
		Order("redeem_codes.membership_starts_at").Scan(&redeemed).Error; err != nil {
		return nil, err
	}
	rows = append(rows, redeemed...)
	slices.SortFunc(rows, func(a, b model.MembershipPeriod) int {
		if a.MembershipStartsAt.Before(b.MembershipStartsAt) {
			return -1
		}
		if a.MembershipStartsAt.After(b.MembershipStartsAt) {
			return 1
		}
		return 0
	})
	return rows, nil
}

func activeMembershipPeriodTx(tx *gorm.DB, userID string, now time.Time) (string, *time.Time, error) {
	at := now.UTC()
	var result model.PaymentOrder
	err := tx.Select("membership_group, membership_ends_at").Where("user_id = ? AND product_kind = ? AND status = ? AND membership_starts_at <= ? AND membership_ends_at > ?",
		userID, model.TopupProductKindMembership, model.PaymentOrderCredited, at, at).Take(&result).Error
	if err == nil {
		return result.MembershipGroup, result.MembershipEndsAt, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return "", nil, err
	}
	var redeemed struct {
		MembershipGroup  string
		MembershipEndsAt *time.Time
	}
	err = tx.Table("redeem_codes").
		Select("redeem_batches.membership_group AS membership_group, redeem_codes.membership_ends_at AS membership_ends_at").
		Joins("JOIN redeem_batches ON redeem_batches.id = redeem_codes.batch_id").
		Where("redeem_codes.redeemed_by = ? AND redeem_codes.status = ? AND redeem_batches.kind = ? AND redeem_codes.membership_starts_at <= ? AND redeem_codes.membership_ends_at > ?",
			userID, model.RedeemCodeRedeemed, model.RedeemBatchKindMembership, at, at).
		Take(&redeemed).Error
	if err != nil {
		return "", nil, err
	}
	return redeemed.MembershipGroup, redeemed.MembershipEndsAt, nil
}

func (r *Repository) ActiveMembershipPeriod(userID string, now time.Time) (*model.PaymentOrder, error) {
	group, end, err := activeMembershipPeriodTx(r.db, userID, now)
	if err != nil {
		return nil, err
	}
	return &model.PaymentOrder{MembershipTerms: model.MembershipTerms{MembershipGroup: group}, MembershipEndsAt: end}, nil
}

// 以账号行串行化来自不同订单的发放。每张卡独占一段 [start,end)，按实际到账顺序衔接。
func grantMembership(tx *gorm.DB, order *model.PaymentOrder, now time.Time) error {
	if order.MembershipGroup == "" || (order.MembershipMonths == 0 && (order.MembershipDays <= 0 || order.MembershipDays > 365)) || order.MembershipMonths < 0 || order.MembershipMonths > 120 || order.CreditsMicrocredits < 0 {
		return ErrPaymentOrderStateConflict
	}
	var user model.User
	if err := tx.Select("id", "membership_until").Clauses(clause.Locking{Strength: "UPDATE"}).First(&user, "id = ?", order.UserID).Error; err != nil {
		return err
	}
	start := now.UTC()
	if user.MembershipUntil != nil && user.MembershipUntil.After(start) {
		start = user.MembershipUntil.UTC()
	}
	end := start.AddDate(0, 0, order.MembershipDays)
	if order.MembershipMonths > 0 {
		if order.CreditsMicrocredits <= 0 {
			return ErrPaymentOrderStateConflict
		}
		end = model.CreditMonth(start, order.MembershipMonths)
		periods := make([]model.SubscriptionPeriod, 0, order.MembershipMonths)
		for i := 0; i < order.MembershipMonths; i++ {
			from, to := model.CreditMonth(start, i), model.CreditMonth(start, i+1)
			deadline, err := model.CreditDeadline(order.CreditExpiry, from, to)
			if err != nil {
				return err
			}
			periods = append(periods, model.SubscriptionPeriod{ID: newRepositoryID(), UserID: order.UserID, PaymentOrderID: order.ID, Sequence: i + 1, ProductName: order.ProductName, AmountMicrocredits: order.CreditsMicrocredits, StartsAt: from, EndsAt: to, ExpiresAt: deadline})
		}
		if err := tx.CreateInBatches(&periods, 50).Error; err != nil {
			return err
		}
		account, err := lockPersonalAccount(tx, order.UserID)
		if err != nil {
			return err
		}
		if err := refreshLockedAccount(tx, &account, now); err != nil {
			return err
		}
	}
	if err := tx.Model(order).Updates(map[string]any{"membership_starts_at": start, "membership_ends_at": end}).Error; err != nil {
		return err
	}
	return tx.Table("users").Where("id = ?", order.UserID).Update("membership_until", end).Error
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
	// 未核销且未过期的会员兑换码，或仍在生效/排期中的已核销会员兑换码仍引用该分组。
	err := tx.Table("redeem_codes").
		Joins("JOIN redeem_batches ON redeem_batches.id = redeem_codes.batch_id").
		Where("redeem_batches.kind = ? AND redeem_batches.membership_group = ? AND ((redeem_codes.status = ? AND (redeem_codes.expires_at IS NULL OR redeem_codes.expires_at > ?)) OR (redeem_codes.status = ? AND redeem_codes.membership_ends_at > ?))",
			model.RedeemBatchKindMembership, code, model.RedeemCodeUnused, now, model.RedeemCodeRedeemed, now).
		Count(&count).Error
	return count > 0, err
}
