package repository

import (
	"gorm.io/gorm"
	"time"
	"yingce/backend/internal/model"
)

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
	var room poolAllocation
	for _, p := range pools {
		room.set(p, max(0, accountAvailableByPool(*account, p)))
	}
	var parts []model.BillingCreditAllocation
	add := func(p creditPool, id string, x int64) {
		if x <= 0 {
			return
		}
		part := model.BillingCreditAllocation{BillingOrderID: order.ID, Pool: uint8(p), GrantID: id}
		if freeze {
			part.Reserved = x
		} else {
			part.Charged = x
		}
		if order.ID != "" {
			parts = append(parts, part)
		}
		total.add(p, x)
		room.add(p, -x)
		n -= x
	}
	for _, g := range grants {
		if n <= 0 {
			break
		}
		p := grantPool(g)
		x := min(n, room.get(p), g.AvailableMicrocredits)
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
		add(p, g.ID, x)
	}
	for _, p := range pools {
		add(p, "", min(n, room.get(p)))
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
		missing.add(creditPool(part.Pool), -part.Reserved)
	}
	// A reservation created before migration precedes any later adjustment.
	for i := len(billingPoolOrder(order)) - 1; i >= 0; i-- {
		p := billingPoolOrder(order)[i]
		if x := missing.get(p); x > 0 {
			parts = append([]model.BillingCreditAllocation{{Pool: uint8(p), Reserved: x}}, parts...)
		}
	}
	for _, part := range parts {
		p := creditPool(part.Pool)
		stay := min(keep, part.Reserved)
		paid := min(charge, part.Reserved-stay)
		keep -= stay
		charge -= paid
		retained.add(p, stay)
		used.add(p, paid)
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
