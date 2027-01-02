package model

import (
	"errors"
	"strconv"
	"strings"
	"time"
)

const CreditLedgerExpired CreditLedgerType = "expired"

var CreditZone = time.FixedZone("Asia/Shanghai", 8*3600)

func CreditDefaults() map[string]string {
	return map[string]string{"signup": "days:7", "checkin": "day", "membership": "period", "credits": "days:30", "activity": "days:7", "referral": "days:30", "redeem": "days:30", "admin": "days:7"}
}

// CreditTerms is copied to the order after resolving inherited expiry rules.
// Empty terms on existing orders retain the original payment contract.
type CreditTerms struct {
	MembershipMonths    int    `json:"membershipMonths" gorm:"not null;default:0"`
	CreditExpiry        string `json:"creditExpiry" gorm:"size:80;not null;default:''"`
	PurchaseEligibility string `json:"purchaseEligibility" gorm:"size:64;not null;default:''"`
}

type SubscriptionPeriod struct {
	ID                 string     `gorm:"primaryKey;size:36" json:"id"`
	UserID             string     `gorm:"index;size:36" json:"-"`
	PaymentOrderID     string     `gorm:"uniqueIndex:idx_subscription_installment,priority:1;size:36" json:"paymentOrderId"`
	RedeemCodeID       string     `gorm:"uniqueIndex:idx_subscription_installment,priority:2;size:36;not null;default:''" json:"redeemCodeId,omitempty"`
	Sequence           int        `gorm:"uniqueIndex:idx_subscription_installment,priority:3" json:"sequence"`
	ProductName        string     `json:"productName"`
	AmountMicrocredits int64      `json:"amountMicrocredits"`
	StartsAt           time.Time  `gorm:"index" json:"startsAt"`
	EndsAt             time.Time  `json:"endsAt"`
	ExpiresAt          time.Time  `json:"expiresAt"`
	GrantedAt          *time.Time `gorm:"index" json:"grantedAt"`
}

type CreditGrant struct {
	Installment           *SubscriptionPeriod `gorm:"-" json:"installment,omitempty"`
	ID                    string              `gorm:"primaryKey;size:36" json:"id"`
	UserID                string              `gorm:"index:idx_user_grant_expiry;size:36" json:"-"`
	ReferenceKey          string              `gorm:"uniqueIndex;size:200" json:"-"`
	Source                string              `json:"source"`
	SourceBucket          uint8               `gorm:"not null;default:0" json:"-"`
	Label                 string              `json:"label"`
	Capability            string              `json:"capability"`
	AmountMicrocredits    int64               `json:"amountMicrocredits"`
	AvailableMicrocredits int64               `json:"availableMicrocredits"`
	ReservedMicrocredits  int64               `json:"reservedMicrocredits"`
	ExpiredMicrocredits   int64               `json:"expiredMicrocredits"`
	StartsAt              time.Time           `json:"startsAt"`
	OriginalExpiresAt     time.Time           `json:"originalExpiresAt"`
	ExpiresAt             time.Time           `gorm:"index:idx_user_grant_expiry;index" json:"expiresAt"`
	Version               int64               `json:"version"`
}

// A blank GrantID denotes a pre-migration balance. Sequence preserves freeze order.
type BillingCreditAllocation struct {
	ID             int64  `gorm:"primaryKey;autoIncrement"`
	BillingOrderID string `gorm:"index;size:36"`
	GrantID        string `gorm:"size:36"`
	Pool           uint8
	SourceBucket   uint8 `gorm:"not null;default:0"`
	Reserved       int64
	Charged        int64
	Released       int64
}

// SetWindow 基于同一订阅起点计算每期边界，避免短月改变后续发放日。
func (p *SubscriptionPeriod) SetWindow(start time.Time, rule string) error {
	if p.Sequence < 1 || p.Sequence > 120 {
		return errors.New("无效的会员期次")
	}
	p.StartsAt = CreditMonth(start, p.Sequence-1)
	p.EndsAt = CreditMonth(start, p.Sequence)
	end, err := CreditDeadline(rule, p.StartsAt, p.EndsAt)
	if err != nil {
		return err
	}
	p.ExpiresAt = end
	return nil
}

func CreditMonth(start time.Time, offset int) time.Time {
	t := start.In(CreditZone)
	first := time.Date(t.Year(), t.Month()+time.Month(offset), 1, t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), CreditZone)
	last := first.AddDate(0, 1, -1).Day()
	return first.AddDate(0, 0, min(t.Day(), last)-1).UTC()
}

func CreditDeadline(rule string, start, end time.Time) (time.Time, error) {
	var deadline time.Time
	mode, value, _ := strings.Cut(rule, ":")
	switch {
	case rule == "day":
		t := start.In(CreditZone)
		deadline = time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, CreditZone)
	case rule == "period":
		deadline = end
	case mode == "until":
		deadline, _ = time.Parse(time.RFC3339Nano, value)
	case mode == "days" || mode == "hours" || mode == "cap":
		n, err := strconv.Atoi(value)
		if err != nil || n < 1 || n > 3650 {
			return time.Time{}, errors.New("积分有效时长需为 1–3650 的整数")
		}
		unit := 24 * time.Hour
		if mode == "hours" {
			unit = time.Hour
		}
		deadline = start.Add(time.Duration(n) * unit)
		if mode == "cap" && deadline.After(end) {
			deadline = end
		}
	}
	if !deadline.After(start) {
		return time.Time{}, errors.New("请设置有效的积分到期时间")
	}
	return deadline.UTC(), nil
}
