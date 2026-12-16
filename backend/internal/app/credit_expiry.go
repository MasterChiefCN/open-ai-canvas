package app

import (
	"errors"
	"strings"
	"time"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func checkExpiry(source, rule string, defaults bool) error {
	start := time.Now()
	var end time.Time
	if source == "membership" {
		end = model.CreditMonth(start, 1)
		if rule != "period" && !strings.HasPrefix(rule, "days:") && !strings.HasPrefix(rule, "cap:") {
			return BadAuthRequest("会员积分请选择账期结束或指定天数")
		}
	}
	if strings.HasPrefix(rule, "until:") && (defaults || source == "signup" || source == "checkin" || source == "referral") {
		return BadAuthRequest("固定截止日期仅用于指定商品或发放批次")
	}
	if _, err := model.CreditDeadline(rule, start, end); err != nil {
		return BadAuthRequest(err.Error())
	}
	return nil
}

func (s *Service) grantRule(source, rule string) (string, error) {
	if rule == "" {
		p, err := s.creditPolicy()
		if err != nil {
			return "", err
		}
		rule = p.Expiry[source]
	}
	return rule, checkExpiry(source, rule, false)
}

func (s *Service) CreditGrants(actor *model.User, user string, page, size int) (repository.GrantPage, error) {
	if actor == nil {
		return repository.GrantPage{}, Unauthorized("请先登录")
	}
	if user != "" {
		if err := s.RequireAdmin(actor); err != nil {
			return repository.GrantPage{}, err
		}
	} else {
		user = actor.ID
	}
	if err := s.RequireFeature(FeatureCredits); err != nil {
		return repository.GrantPage{}, err
	}
	return s.repo.ListCreditGrants(user, page, size)
}

func (s *Service) ChangeGrantExpiry(actor *model.User, user, id, reason string, version int64, end time.Time) error {
	if err := s.RequireAdmin(actor); err != nil {
		return err
	}
	reason = strings.TrimSpace(reason)
	if !end.After(time.Now()) || end.UTC().Year() > 9999 || reason == "" || len([]rune(reason)) > 500 {
		return BadAuthRequest("请选择未来时间并填写调整原因（最多 500 字）")
	}
	err := s.repo.SetCreditExpiry(user, id, actor.ID, reason, version, end)
	if errors.Is(err, repository.ErrBillingStateConflict) {
		return BadAuthRequest("积分已过期、已用完或时效已变更，请刷新")
	}
	return err
}
