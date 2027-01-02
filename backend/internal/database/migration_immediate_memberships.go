package database

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func migrateImmediateMemberships(tx *gorm.DB) error {
	if err := ensureColumns(tx, &model.UserGroup{}, "MembershipPriority"); err != nil {
		return err
	}
	// 只初始化标准分组编码。后续调整展示徽章、排序或价格均不会改变优先级。
	for _, code := range []string{"vip", "svip"} {
		if err := tx.Model(&model.UserGroup{}).Where("code = ? AND membership_priority = 0", code).UpdateColumn("membership_priority", model.DefaultMembershipPriority(code)).Error; err != nil {
			return err
		}
	}
	return startQueuedMemberships(tx, time.Now().UTC().Truncate(time.Microsecond))
}

type queuedMembership struct {
	ID, UserID, CreditExpiry             string
	Months, Days                         int
	Amount                               int64
	MembershipStartsAt, MembershipEndsAt time.Time
}

// 仅按整张卡的开始时间选取。已生效年卡的未来月份不属于排队订单。
// 保留每期主键，交给账户刷新和后台任务以原幂等键发放到期的首期。
func startQueuedMemberships(tx *gorm.DB, now time.Time) error {
	affected := make(map[string]bool)
	for _, redeem := range []bool{false, true} {
		query := tx.Model(&model.PaymentOrder{}).
			Select("id, user_id, membership_months AS months, membership_days AS days, credits_microcredits AS amount, credit_expiry, membership_starts_at, membership_ends_at").
			Where("product_kind = ? AND status = ? AND membership_starts_at > ?", model.TopupProductKindMembership, model.PaymentOrderCredited, now).Order("id")
		if redeem {
			query = tx.Table("redeem_codes AS c").Joins("JOIN redeem_batches AS b ON b.id = c.batch_id").
				Select("c.id, c.redeemed_by AS user_id, b.membership_months AS months, b.amount_microcredits AS amount, b.credit_expiry, c.membership_starts_at, c.membership_ends_at").
				Where("b.kind = ? AND c.status = ? AND c.membership_starts_at > ?", model.RedeemBatchKindMembership, model.RedeemCodeRedeemed, now).Order("c.id")
		}
		for {
			var rows []queuedMembership
			if err := query.Limit(200).Scan(&rows).Error; err != nil {
				return err
			}
			for _, row := range rows {
				if err := row.activate(tx, now, redeem); err != nil {
					return fmt.Errorf("调整待生效会员 %s: %w", row.ID, err)
				}
				affected[row.UserID] = true
			}
			if len(rows) < 200 {
				break
			}
		}
	}
	for user := range affected {
		var last model.MembershipPeriod
		paid := tx.Model(&model.PaymentOrder{}).Select("membership_ends_at").
			Where("user_id = ? AND product_kind = ? AND status = ?", user, model.TopupProductKindMembership, model.PaymentOrderCredited)
		codes := tx.Table("redeem_codes AS c").Select("c.membership_ends_at").Joins("JOIN redeem_batches AS b ON b.id = c.batch_id").
			Where("c.redeemed_by = ? AND c.status = ? AND b.kind = ?", user, model.RedeemCodeRedeemed, model.RedeemBatchKindMembership)
		if err := tx.Table("(? UNION ALL ?) AS m", paid, codes).Where("membership_ends_at > ?", now).Order("membership_ends_at DESC").Take(&last).Error; err != nil {
			return err
		}
		result := tx.Table("users").Where("id = ?", user).UpdateColumn("membership_until", last.MembershipEndsAt)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return fmt.Errorf("找不到会员用户 %s", user)
		}
	}
	return nil
}

func (q queuedMembership) activate(tx *gorm.DB, now time.Time, redeem bool) error {
	if q.UserID == "" || q.Months < 0 || q.Months > 120 || q.Amount < 0 || (q.Months == 0 && (redeem || q.Days < 1 || q.Days > 365)) {
		return fmt.Errorf("会员订单参数异常")
	}
	end := now.AddDate(0, 0, q.Days)
	target, orderID, codeID := "payment_order", q.ID, ""
	source := tx.Model(&model.PaymentOrder{})
	if redeem {
		target, orderID, codeID = "redeem_code", "", q.ID
		source = tx.Model(&model.RedeemCode{})
	}
	if q.Months > 0 {
		end = model.CreditMonth(now, q.Months)
	}
	// 按天计的老卡已经一次性赠分，零积分兑换卡也没有月度发放计划。
	if q.Months > 0 && q.Amount > 0 {
		var periods []model.SubscriptionPeriod
		if err := tx.Where("payment_order_id = ? AND redeem_code_id = ?", orderID, codeID).Order("sequence").Find(&periods).Error; err != nil {
			return err
		}
		if len(periods) != q.Months {
			return fmt.Errorf("会员期数不符")
		}
		rule := q.CreditExpiry
		if rule == "" && redeem {
			rule = "period"
		}
		for i, p := range periods {
			if p.Sequence != i+1 || p.UserID != q.UserID || p.GrantedAt != nil || p.AmountMicrocredits != q.Amount {
				return fmt.Errorf("会员期次异常或已发放")
			}
			if err := p.SetWindow(now, rule); err != nil {
				return err
			}
			res := tx.Model(&p).Where("granted_at IS NULL").UpdateColumns(map[string]any{"starts_at": p.StartsAt, "ends_at": p.EndsAt, "expires_at": p.ExpiresAt})
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				return fmt.Errorf("会员期次已变更")
			}
		}
	}
	result := source.Where("id = ? AND membership_starts_at > ?", q.ID, now).UpdateColumns(map[string]any{"membership_starts_at": now, "membership_ends_at": end})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return fmt.Errorf("会员状态已变更")
	}
	data, err := json.Marshal(map[string]any{"userId": q.UserID, "oldStart": q.MembershipStartsAt, "oldEnd": q.MembershipEndsAt, "start": now, "end": end})
	if err != nil {
		return err
	}
	return tx.Create(&model.AdminAuditEvent{ID: uuid.NewString(), Action: "membership.activate_queued", TargetType: target, TargetID: q.ID, Summary: "排队会员改为立即生效并重新计算有效期", MetadataJSON: string(data)}).Error
}
