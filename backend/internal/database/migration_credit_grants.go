package database

import (
	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func migrateCreditGrants(tx *gorm.DB) error {
	for _, t := range []any{&model.TopupProduct{}, &model.PaymentOrder{}, &model.RedeemBatch{}} {
		fields := []string{"CreditExpiry"}
		switch t.(type) {
		case *model.TopupProduct:
			fields = append(fields, "ArchivedAt", "MembershipMonths", "PurchaseEligibility")
		case *model.PaymentOrder:
			fields = append(fields, "MembershipMonths", "PurchaseEligibility")
		}
		for _, name := range fields {
			if !tx.Migrator().HasColumn(t, name) {
				if err := tx.Migrator().AddColumn(t, name); err != nil {
					return err
				}
			}
		}
	}
	// Old goods were sold under a different contract. Existing orders retain
	// their original terms. Require an explicit re-list before the next sale.
	if err := tx.Model(&model.TopupProduct{}).Where("enabled = ? AND kind IN ?", true, []model.TopupProductKind{model.TopupProductKindMembership, model.TopupProductKindCredits, ""}).UpdateColumn("enabled", false).Error; err != nil {
		return err
	}
	return tx.AutoMigrate(&model.CreditGrant{}, &model.SubscriptionPeriod{}, &model.BillingCreditAllocation{})
}
