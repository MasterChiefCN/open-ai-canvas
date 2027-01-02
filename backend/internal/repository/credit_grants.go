package repository

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"yingce/backend/internal/model"
)

func grantPool(g model.CreditGrant) creditPool {
	switch g.Capability {
	case model.RedeemCapabilityImage:
		return poolImage
	case model.RedeemCapabilityVideo:
		return poolVideo
	}
	return poolGeneral
}

// Called in the same transaction as the existing ledger credit, holding the account lock.
func recordGrant(tx *gorm.DB, user, ref, source, label, capability string, amount int64, start, expires time.Time) error {
	if !expires.After(start) || amount <= 0 {
		return ErrBillingStateConflict
	}
	// A token settlement can overdraw general credits. The part of a new
	// grant that paid off debt has already been spent and must not expire again.
	available := amount
	if capability == "" || capability == model.RedeemCapabilityAll {
		var account model.CreditAccount
		if err := tx.Select("available_microcredits").Where("user_id = ?", user).Take(&account).Error; err != nil {
			return err
		}
		available = min(amount, max(0, account.AvailableMicrocredits))
	}
	bucket := sourceLegacy
	switch source {
	case "signup", "checkin", "referral", "membership":
		bucket = sourceGift
	case "credits":
		bucket = sourceTopup
	}
	return tx.Create(&model.CreditGrant{ID: newRepositoryID(), UserID: user, ReferenceKey: ref, Source: source, SourceBucket: uint8(bucket), Label: label, Capability: capability, AmountMicrocredits: amount, AvailableMicrocredits: available, StartsAt: start.UTC(), ExpiresAt: expires.UTC(), OriginalExpiresAt: expires.UTC()}).Error
}

func grantFromRule(tx *gorm.DB, user, ref, source, label, capability string, amount int64, rule string, now time.Time) error {
	if rule == "" {
		rule = model.CreditDefaults()[source]
	}
	end, err := model.CreditDeadline(rule, now, time.Time{})
	if err != nil {
		return err
	}
	return recordGrant(tx, user, ref, source, label, capability, amount, now, end)
}

func expireGrants(tx *gorm.DB, account *model.CreditAccount, now time.Time) error {
	var grants []model.CreditGrant
	if err := tx.Where("user_id = ? AND available_microcredits > 0 AND expires_at <= ?", account.UserID, now.UTC()).Order("expires_at, id").Find(&grants).Error; err != nil {
		return err
	}
	for _, g := range grants {
		n := g.AvailableMicrocredits
		var delta poolAllocation
		delta.addPart(grantPool(g), creditSource(g.SourceBucket), -n)
		after, err := applyAccountPoolDeltas(tx, model.BillingOrder{UserID: g.UserID, BillingAccountID: account.ID}, delta, poolAllocation{}, false, false)
		if err != nil {
			return err
		}
		*account = after
		if err := tx.Model(&g).Updates(map[string]any{"available_microcredits": 0, "expired_microcredits": gorm.Expr("expired_microcredits + ?", n)}).Error; err != nil {
			return err
		}
		ref := "expired:" + g.ID + ":" + newRepositoryID()
		if err := tx.Create(&model.CreditLedgerEntry{ID: newRepositoryID(), ReferenceKey: &ref, UserID: g.UserID, Type: model.CreditLedgerExpired, AmountMicrocredits: -n, AvailableDeltaMicrocredits: delta.General.total(), AvailableAfterMicrocredits: after.AvailableMicrocredits, ReservedAfterMicrocredits: after.ReservedMicrocredits, Note: g.Label + " · 到期清零", Scene: "credit_expiry"}).Error; err != nil {
			return err
		}
	}
	return nil
}

// Account row serializes worker, checkout, the first request in a period and manual edits.
func refreshLockedAccount(tx *gorm.DB, account *model.CreditAccount, now time.Time) error {
	if account.UserID == "" {
		return nil
	}
	if err := expireGrants(tx, account, now); err != nil {
		return err
	}
	var due []model.SubscriptionPeriod
	if err := tx.Where("user_id = ? AND granted_at IS NULL AND starts_at <= ?", account.UserID, now.UTC()).Order("starts_at").Find(&due).Error; err != nil {
		return err
	}
	if len(due) == 0 {
		return nil
	}
	for _, p := range due {
		ref := "installment:" + p.ID
		if err := creditMembershipInstallment(tx, p, ref, now); err != nil {
			return err
		}
		if err := recordGrant(tx, p.UserID, ref, "membership", p.ProductName, "", p.AmountMicrocredits, p.StartsAt, p.ExpiresAt); err != nil {
			return err
		}
		if err := tx.Model(&p).Update("granted_at", now).Error; err != nil {
			return err
		}
	}
	if err := tx.First(account, "user_id = ?", account.UserID).Error; err != nil {
		return err
	}
	return expireGrants(tx, account, now)
}

func lockPersonalAccount(tx *gorm.DB, user string) (model.CreditAccount, error) {
	var account model.CreditAccount
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&account, "user_id = ?", user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		if err = tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&model.CreditAccount{UserID: user}).Error; err != nil {
			return account, err
		}
		err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&account, "user_id = ?", user).Error
	}
	return account, err
}

func (r *Repository) refreshUserCredits(user string) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		a, err := lockPersonalAccount(tx, user)
		if err != nil {
			return err
		}
		return refreshLockedAccount(tx, &a, time.Now().UTC())
	})
}

func (r *Repository) RefreshDueCredits(users []string) error {
	if users != nil && len(users) == 0 {
		return nil
	}
	now := time.Now().UTC()
	unique := map[string]bool{}
	for _, q := range []*gorm.DB{
		r.db.Model(&model.SubscriptionPeriod{}).Where("granted_at IS NULL AND starts_at <= ?", now),
		r.db.Model(&model.CreditGrant{}).Where("available_microcredits > 0 AND expires_at <= ?", now),
	} {
		if users != nil {
			q = q.Where("user_id IN ?", users)
		} else {
			q = q.Limit(200)
		}
		var ids []string
		if err := q.Distinct("user_id").Pluck("user_id", &ids).Error; err != nil {
			return err
		}
		for _, id := range ids {
			unique[id] = true
		}
	}
	var failure error
	for id := range unique {
		if err := r.refreshUserCredits(id); err != nil {
			failure = err
		}
	}
	return failure
}

type CreditOutlook struct {
	NextChange *time.Time
	NextExpiry *time.Time
	NextAmount int64
	Expiring24 int64
	Expiring72 int64
}

// Next balance change or reminder boundary. Only unspent paid credits
// participate in the reminder. Other grants still schedule a balance refresh.
func (r *Repository) CreditOutlook(user string, now time.Time) (CreditOutlook, error) {
	var out CreditOutlook
	var grants []model.CreditGrant
	if err := r.db.Select("source,expires_at,available_microcredits").Where("user_id = ? AND available_microcredits > 0", user).Find(&grants).Error; err != nil {
		return out, err
	}
	consider := func(at time.Time) {
		if at.After(now) && (out.NextChange == nil || at.Before(*out.NextChange)) {
			out.NextChange = &at
		}
	}
	for _, g := range grants {
		consider(g.ExpiresAt)
		if g.ExpiresAt.After(now) {
			if out.NextExpiry == nil || g.ExpiresAt.Before(*out.NextExpiry) {
				out.NextExpiry = &g.ExpiresAt
				out.NextAmount = g.AvailableMicrocredits
			} else if g.ExpiresAt.Equal(*out.NextExpiry) {
				out.NextAmount += g.AvailableMicrocredits
			}
		}
		if (g.Source != "membership" && g.Source != "credits") || !g.ExpiresAt.After(now) {
			continue
		}
		consider(g.ExpiresAt.Add(-72 * time.Hour))
		consider(g.ExpiresAt.Add(-24 * time.Hour))
		switch remaining := g.ExpiresAt.Sub(now); {
		case remaining <= 24*time.Hour:
			out.Expiring24 += g.AvailableMicrocredits
		case remaining <= 72*time.Hour:
			out.Expiring72 += g.AvailableMicrocredits
		}
	}
	var period model.SubscriptionPeriod
	res := r.db.Select("starts_at").Where("user_id = ? AND granted_at IS NULL", user).Order("starts_at").Limit(1).Find(&period)
	if res.RowsAffected > 0 {
		consider(period.StartsAt)
	}
	return out, res.Error
}

type GrantPage struct {
	Upcoming []model.SubscriptionPeriod `json:"upcoming"`
	Grants   []model.CreditGrant        `json:"grants"`
	Total    int64                      `json:"total"`
	Next     *model.SubscriptionPeriod  `json:"next,omitempty"`
}

func (r *Repository) ListCreditGrants(user string, page, size int) (GrantPage, error) {
	out := GrantPage{Grants: []model.CreditGrant{}}
	if size <= 0 || size > 100 {
		size = 30
	}
	if page < 1 {
		page = 1
	}
	if err := r.RefreshDueCredits([]string{user}); err != nil {
		return out, err
	}
	q := r.db.Model(&model.CreditGrant{}).Where("user_id = ? AND (available_microcredits > 0 OR reserved_microcredits > 0)", user)
	if err := q.Count(&out.Total).Error; err != nil {
		return out, err
	}
	if int64(page-1) <= out.Total/int64(size) {
		if err := q.Order("expires_at, id").Offset((page - 1) * size).Limit(size).Find(&out.Grants).Error; err != nil {
			return out, err
		}
	}
	// 仅关联本页的已发批次，不把内部流水引用作为客户端协议。
	var ids []string
	for _, grant := range out.Grants {
		if id, ok := strings.CutPrefix(grant.ReferenceKey, "installment:"); ok {
			ids = append(ids, id)
		}
	}
	if len(ids) > 0 {
		var issued []model.SubscriptionPeriod
		if err := r.db.Where("user_id = ? AND id IN ?", user, ids).Find(&issued).Error; err != nil {
			return out, err
		}
		byRef := make(map[string]*model.SubscriptionPeriod, len(issued))
		for i := range issued {
			byRef["installment:"+issued[i].ID] = &issued[i]
		}
		for i := range out.Grants {
			out.Grants[i].Installment = byRef[out.Grants[i].ReferenceKey]
		}
	}

	// 每份仍在发放的订阅各取下一期，同一时刻的多笔发放也全部返回。
	next := r.db.Model(&model.SubscriptionPeriod{}).Select("payment_order_id, redeem_code_id, MIN(sequence) AS seq").
		Where("user_id = ? AND granted_at IS NULL", user).Group("payment_order_id, redeem_code_id")
	err := r.db.Table("subscription_periods AS p").Select("p.*").
		Joins("JOIN (?) AS n ON p.payment_order_id = n.payment_order_id AND p.redeem_code_id = n.redeem_code_id AND p.sequence = n.seq", next).
		Where("p.user_id = ? AND p.granted_at IS NULL", user).Order("p.starts_at, p.id").Find(&out.Upcoming).Error
	if len(out.Upcoming) > 0 {
		out.Next = &out.Upcoming[0]
	}
	return out, err
}

func (r *Repository) SetCreditExpiry(user, id, actor, reason string, version int64, end time.Time) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if _, err := lockPersonalAccount(tx, user); err != nil {
			return err
		}
		now := time.Now().UTC()
		var g model.CreditGrant
		if err := tx.Where("id = ? AND user_id = ?", id, user).First(&g).Error; err != nil {
			return err
		}
		if !end.After(now) || !g.ExpiresAt.After(now) || g.Version != version || g.AvailableMicrocredits+g.ReservedMicrocredits <= 0 {
			return ErrBillingStateConflict
		}
		before := g.ExpiresAt
		if err := tx.Model(&g).Updates(map[string]any{"expires_at": end.UTC(), "version": version + 1}).Error; err != nil {
			return err
		}
		data, _ := json.Marshal(map[string]any{"grantId": id, "userId": user, "before": before, "after": end, "reason": reason})
		return tx.Create(&model.AdminAuditEvent{ID: newRepositoryID(), ActorUserID: actor, Action: "credit_grant.expiry", TargetType: "user", TargetID: user, Summary: "修改积分到期时间", MetadataJSON: string(data)}).Error
	})
}
