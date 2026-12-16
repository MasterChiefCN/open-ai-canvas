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

func validateProductGroup(tx *gorm.DB, p *model.TopupProduct) error {
	code := p.MembershipGroup
	if group, ok := strings.CutPrefix(p.PurchaseEligibility, "group:"); ok {
		code = group
	}
	if code == "" {
		return nil
	}
	var g model.UserGroup
	err := tx.Select("id").Clauses(clause.Locking{Strength: "SHARE"}).Where("code = ?", code).Take(&g).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrMembershipGroupMissing
	}
	return err
}

// Called with the product locked, after checking the idempotency key.
func verifyCheckoutTerms(tx *gorm.DB, p model.TopupProduct, o *model.PaymentOrder, now time.Time) error {
	if p.Kind == "" {
		p.Kind = model.TopupProductKindCredits
	}
	if p.Kind != o.ProductKind || p.Name != o.ProductName || p.MembershipTerms != o.MembershipTerms || p.AmountFen != o.AmountFen || p.Currency != o.Currency || p.CreditsMicrocredits != o.CreditsMicrocredits || p.StorageBytes != o.StorageBytes || p.StorageDurationDays != o.StorageDurationDays {
		return ErrTopupUnavailable
	}
	if p.Kind == model.TopupProductKindStorage {
		return nil
	}
	if p.CreditExpiry == "" {
		var policy struct {
			Expiry map[string]string `json:"expiry"`
		}
		policy.Expiry = model.CreditDefaults()
		var setting model.SystemSetting
		err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Where("key = ?", "credit_policy").Take(&setting).Error
		if err == nil {
			if err = json.Unmarshal([]byte(setting.ValueJSON), &policy); err != nil {
				return err
			}
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		p.CreditExpiry = policy.Expiry[string(p.Kind)]
	}
	if p.Kind == model.TopupProductKindCredits && p.PurchaseEligibility == "" {
		p.PurchaseEligibility = "member"
	}
	if strings.HasPrefix(p.CreditExpiry, "until:") {
		end, err := model.CreditDeadline(p.CreditExpiry, now, time.Time{})
		if err != nil || !end.After(o.ExpiresAt) {
			return ErrTopupUnavailable
		}
	}
	if p.CreditTerms != o.CreditTerms {
		return ErrTopupUnavailable
	}
	if p.Kind != model.TopupProductKindCredits || p.PurchaseEligibility == "all" {
		return nil
	}
	var period model.PaymentOrder
	err := tx.Select("membership_group").Where("user_id = ? AND product_kind = ? AND status = ? AND membership_starts_at <= ? AND membership_ends_at > ?", o.UserID, model.TopupProductKindMembership, model.PaymentOrderCredited, now.UTC(), now.UTC()).Take(&period).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if p.PurchaseEligibility == "member" {
		if err != nil {
			return ErrTopupUnavailable
		}
		return nil
	}
	code := period.MembershipGroup
	if err != nil {
		var user model.User
		if err := tx.Select("user_group").First(&user, "id = ?", o.UserID).Error; err != nil {
			return err
		}
		code = user.UserGroup
		if code == "" {
			code = model.DefaultUserGroupCode
		}
	}
	if p.PurchaseEligibility != "group:"+code {
		return ErrTopupUnavailable
	}
	return nil
}

func (r *Repository) DeleteProduct(id, actor string) (bool, error) {
	archived := false
	err := r.db.Transaction(func(tx *gorm.DB) error {
		var p model.TopupProduct
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&p, "id = ? AND archived_at IS NULL", id).Error; err != nil {
			return err
		}
		var n int64
		if err := tx.Model(&model.PaymentOrder{}).Where("product_id = ?", id).Count(&n).Error; err != nil {
			return err
		}
		archived = n > 0
		if archived {
			if err := tx.Model(&p).Updates(map[string]any{"enabled": false, "archived_at": time.Now(), "updated_by": actor}).Error; err != nil {
				return err
			}
		} else if err := tx.Delete(&p).Error; err != nil {
			return err
		}
		data, _ := json.Marshal(map[string]any{"name": p.Name, "archived": archived})
		return tx.Create(&model.AdminAuditEvent{ID: newRepositoryID(), ActorUserID: actor, Action: "topup_product.delete", TargetType: "topup_product", TargetID: id, Summary: "删除商品", MetadataJSON: string(data)}).Error
	})
	return archived, err
}
