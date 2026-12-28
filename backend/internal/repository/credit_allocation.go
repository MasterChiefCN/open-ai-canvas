package repository

import (
	"math"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func (a *poolAllocation) addPart(p creditPool, source creditSource, amount int64) {
	switch p {
	case poolGeneral:
		a.General.add(source, amount)
	case poolImage:
		a.Image += amount
	case poolVideo:
		a.Video += amount
	}
}

// 未记录逐笔冻结明细的旧订单及团队订单，按原池顺序和来源拆分。
func (a poolAllocation) parts(pools []creditPool) []model.BillingCreditAllocation {
	var parts []model.BillingCreditAllocation
	add := func(p creditPool, source creditSource, n int64) {
		if n > 0 {
			parts = append(parts, model.BillingCreditAllocation{Pool: uint8(p), SourceBucket: uint8(source), Reserved: n})
		}
	}
	for _, p := range pools {
		switch p {
		case poolGeneral:
			for _, source := range generalSourceOrder {
				add(p, source, a.General.get(source))
			}
		case poolImage:
			add(p, 0, a.Image)
		case poolVideo:
			add(p, 0, a.Video)
		}
	}
	return parts
}

// The existing account still owns the total. Timed grants are a subset of it;
// only the residual can be spent as an untracked historical balance.
func takeCredits(tx *gorm.DB, account *model.CreditAccount, order model.BillingOrder, n int64, freeze bool) (poolAllocation, int64, error) {
	pools := billingPoolOrder(order)
	if order.TeamID != "" {
		alloc, rem := allocateFromPools(*account, pools, n)
		return alloc, rem, nil
	}
	now := time.Now().UTC()
	var total poolAllocation
	if err := refreshLockedAccount(tx, account, now); err != nil {
		return total, n, err
	}
	var grants []model.CreditGrant
	if err := tx.Where("user_id = ? AND available_microcredits > 0 AND starts_at <= ? AND expires_at > ?", order.UserID, now, now).
		Order("expires_at, CASE WHEN capability IN ('image','video') THEN 0 ELSE 1 END, CASE source WHEN 'credits' THEN 2 WHEN 'membership' THEN 1 ELSE 0 END, starts_at, id").Find(&grants).Error; err != nil {
		return total, n, err
	}
	remaining := *account
	var parts []model.BillingCreditAllocation
	add := func(p creditPool, source creditSource, id string, x int64) {
		if x <= 0 {
			return
		}
		part := model.BillingCreditAllocation{BillingOrderID: order.ID, Pool: uint8(p), GrantID: id, SourceBucket: uint8(source)}
		if freeze {
			part.Reserved = x
		} else {
			part.Charged = x
		}
		if order.ID != "" {
			parts = append(parts, part)
		}
		total.addPart(p, source, x)
		n -= x
	}
	for _, g := range grants {
		if n <= 0 {
			break
		}
		p := grantPool(g)
		source := creditSource(g.SourceBucket)
		x := min(n, g.AvailableMicrocredits)
		switch p {
		case poolGeneral:
			reserved := generalReservedSplit(*account).get(source)
			if reserved < 0 {
				continue
			}
			x = min(x, remaining.AvailableMicrocredits, generalAvailableSplit(remaining).get(source), math.MaxInt64-reserved-total.General.get(source))
		case poolImage, poolVideo:
			allowed := false
			for _, pool := range pools {
				allowed = allowed || pool == p
			}
			if !allowed {
				continue
			}
			_, left := allocateFromPools(remaining, []creditPool{p}, x)
			x -= left
		}
		if x <= 0 {
			continue
		}
		changes := map[string]any{"available_microcredits": g.AvailableMicrocredits - x}
		if freeze {
			changes["reserved_microcredits"] = g.ReservedMicrocredits + x
		}
		if err := tx.Model(&g).Updates(changes).Error; err != nil {
			return total, n, err
		}
		add(p, source, g.ID, x)
		remaining.AvailableMicrocredits = account.AvailableMicrocredits - total.General.total()
		remaining.GiftAvailableMicrocredits = account.GiftAvailableMicrocredits - total.General.Gift
		remaining.TopupAvailableMicrocredits = account.TopupAvailableMicrocredits - total.General.Topup
		remaining.ImageAvailableMicrocredits = account.ImageAvailableMicrocredits - total.Image
		remaining.VideoAvailableMicrocredits = account.VideoAvailableMicrocredits - total.Video
		remaining.GiftReservedMicrocredits = account.GiftReservedMicrocredits + total.General.Gift
		remaining.TopupReservedMicrocredits = account.TopupReservedMicrocredits + total.General.Topup
		remaining.ReservedMicrocredits = account.ReservedMicrocredits + total.General.total()
		remaining.ImageReservedMicrocredits = account.ImageReservedMicrocredits + total.Image
		remaining.VideoReservedMicrocredits = account.VideoReservedMicrocredits + total.Video
	}
	residual, _ := allocateFromPools(remaining, pools, n)
	for _, part := range residual.parts(pools) {
		add(creditPool(part.Pool), creditSource(part.SourceBucket), "", part.Reserved)
	}
	if len(parts) > 0 {
		if err := tx.CreateInBatches(&parts, 80).Error; err != nil {
			return total, n, err
		}
	}
	return total, n, nil
}

// Retain the earliest reservations, release the tail, and settle in original
// allocation order. Older orders without rows keep their original pool split.
func resolveCreditHolds(tx *gorm.DB, order model.BillingOrder, held poolAllocation, keep, charge int64) (poolAllocation, poolAllocation, error) {
	var parts []model.BillingCreditAllocation
	var retained, used poolAllocation
	if order.TeamID == "" {
		if err := tx.Where("billing_order_id = ? AND reserved > 0", order.ID).Order("id").Find(&parts).Error; err != nil {
			return retained, used, err
		}
	}
	missing := held
	for _, part := range parts {
		missing.addPart(creditPool(part.Pool), creditSource(part.SourceBucket), -part.Reserved)
	}
	// A reservation created before migration precedes any later adjustment.
	if missing.Image < 0 || missing.Video < 0 || missing.General.Gift < 0 || missing.General.Topup < 0 || missing.General.Legacy < 0 {
		return retained, used, ErrBillingStateConflict
	}
	parts = append(missing.parts(billingPoolOrder(order)), parts...)
	for _, part := range parts {
		p := creditPool(part.Pool)
		stay := min(keep, part.Reserved)
		paid := min(charge, part.Reserved-stay)
		keep -= stay
		charge -= paid
		retained.addPart(p, creditSource(part.SourceBucket), stay)
		used.addPart(p, creditSource(part.SourceBucket), paid)
		released := part.Reserved - stay - paid
		if part.ID == 0 || stay == part.Reserved {
			continue
		}
		if part.GrantID != "" {
			res := tx.Model(&model.CreditGrant{}).Where("id = ? AND user_id = ? AND reserved_microcredits >= ?", part.GrantID, order.UserID, part.Reserved-stay).Updates(map[string]any{
				"reserved_microcredits":  gorm.Expr("reserved_microcredits - ?", part.Reserved-stay),
				"available_microcredits": gorm.Expr("available_microcredits + ?", released)})
			if res.Error != nil {
				return retained, used, res.Error
			}
			if res.RowsAffected != 1 {
				return retained, used, ErrBillingStateConflict
			}
		}
		if err := tx.Model(&part).Updates(map[string]any{"reserved": stay, "charged": part.Charged + paid, "released": part.Released + released}).Error; err != nil {
			return retained, used, err
		}
	}
	if keep != 0 || charge != 0 {
		return retained, used, ErrBillingStateConflict
	}
	return retained, used, nil
}

func afterCreditRelease(tx *gorm.DB, a model.CreditAccount, err error) (model.CreditAccount, error) {
	if err == nil && a.UserID != "" {
		err = expireGrants(tx, &a, time.Now().UTC())
	}
	return a, err
}
