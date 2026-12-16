package database

import (
	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func migrateMembershipRedeemCodes(tx *gorm.DB) error {
	if !tx.Migrator().HasTable(&model.RedeemBatch{}) {
		if err := tx.AutoMigrate(&model.RedeemBatch{}); err != nil {
			return err
		}
	} else {
		for _, field := range []string{"Kind", "MembershipProductID", "MembershipProductName", "MembershipMonths", "MembershipGroup"} {
			if !tx.Migrator().HasColumn(&model.RedeemBatch{}, field) {
				if err := tx.Migrator().AddColumn(&model.RedeemBatch{}, field); err != nil {
					return err
				}
			}
		}
		if err := tx.Model(&model.RedeemBatch{}).Where("kind = '' OR kind IS NULL").UpdateColumn("kind", model.RedeemBatchKindCredits).Error; err != nil {
			return err
		}
		for _, field := range []string{"Kind", "MembershipProductID"} {
			if !tx.Migrator().HasIndex(&model.RedeemBatch{}, field) {
				if err := tx.Migrator().CreateIndex(&model.RedeemBatch{}, field); err != nil {
					return err
				}
			}
		}
	}

	if !tx.Migrator().HasTable(&model.RedeemCode{}) {
		if err := tx.AutoMigrate(&model.RedeemCode{}); err != nil {
			return err
		}
	} else {
		for _, field := range []string{"MembershipStartsAt", "MembershipEndsAt"} {
			if !tx.Migrator().HasColumn(&model.RedeemCode{}, field) {
				if err := tx.Migrator().AddColumn(&model.RedeemCode{}, field); err != nil {
					return err
				}
			}
		}
		if !tx.Migrator().HasIndex(&model.RedeemCode{}, "MembershipEndsAt") {
			if err := tx.Migrator().CreateIndex(&model.RedeemCode{}, "MembershipEndsAt"); err != nil {
				return err
			}
		}
	}

	if !tx.Migrator().HasTable(&model.SubscriptionPeriod{}) {
		return tx.AutoMigrate(&model.SubscriptionPeriod{})
	}
	if !tx.Migrator().HasColumn(&model.SubscriptionPeriod{}, "RedeemCodeID") {
		if err := tx.Migrator().AddColumn(&model.SubscriptionPeriod{}, "RedeemCodeID"); err != nil {
			return err
		}
	}
	if err := tx.Model(&model.SubscriptionPeriod{}).Where("redeem_code_id IS NULL").UpdateColumn("redeem_code_id", "").Error; err != nil {
		return err
	}
	if err := tx.Exec("DROP INDEX IF EXISTS idx_subscription_installment").Error; err != nil {
		return err
	}
	return tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_installment ON subscription_periods(payment_order_id, redeem_code_id, sequence)").Error
}
