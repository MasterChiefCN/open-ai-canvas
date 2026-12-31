package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
	"yingce/backend/internal/auth"
	"yingce/backend/internal/model"
	"yingce/backend/internal/payment"
)

const wechatGrantProvider = "wechat_pay_grant"

func validateWechatPaymentConfig(values payment.Config) error {
	if !strings.HasPrefix(values["appId"], "wx") || len(values["appId"]) > 80 || strings.ContainsAny(values["appId"], " \r\n\t") || values["mpAppSecret"] == "" {
		return BadAuthRequest("请填写公众号 AppID 和 AppSecret")
	}
	for _, key := range []string{"h5BaseUrl", "publicBaseUrl"} {
		if !strings.HasPrefix(values[key], "https://") || validatePaymentPublicBaseURL(values[key]) != nil || strings.ContainsAny(values[key], "?#\\") {
			return BadAuthRequest("微信 JSAPI 的 H5 网站和服务器公网地址必须为 HTTPS 根地址")
		}
	}
	return nil
}

func (s *Service) wechatPaymentContext(actor *model.User, client PaymentClient) (*model.AuthSession, auth.WechatPaymentConfig, error) {
	var cfg auth.WechatPaymentConfig
	provider, err := s.checkoutProvider(client, PaymentProviderWeChatJSAPI)
	if err != nil {
		return nil, cfg, err
	}
	view, config, err := s.paymentProviderView(provider.Descriptor())
	if err != nil {
		return nil, cfg, err
	}
	if config == nil || !view.Enabled || !view.Configured {
		return nil, cfg, Forbidden("微信 JSAPI 支付未启用")
	}
	values, err := s.decryptPaymentConfig(config)
	if err != nil {
		return nil, cfg, err
	}
	if err := validateWechatPaymentConfig(values); err != nil {
		return nil, cfg, err
	}
	cfg = auth.WechatPaymentConfig{
		AppID: values["appId"], Secret: values["mpAppSecret"], H5BaseURL: strings.TrimRight(values["h5BaseUrl"], "/"),
	}
	session, err := s.authDomain().WechatPaymentSession(actor, client.SessionCookie)
	return session, cfg, err
}

func (s *Service) BeginWechatPayment(actor *model.User, client PaymentClient, next string) (string, string, error) {
	session, cfg, err := s.wechatPaymentContext(actor, client)
	if err != nil {
		return "", "", err
	}
	return s.authDomain().BeginWechatPayment(session, cfg, next)
}

func wechatGrantKey(session *model.AuthSession, appID string) string {
	return auth.HashToken("wechat:pay:openid:" + appID + ":" + session.UserID + ":" + session.ID)
}

func (s *Service) CompleteWechatPayment(ctx context.Context, actor *model.User, client PaymentClient, state, code string) (string, error) {
	session, cfg, err := s.wechatPaymentContext(actor, client)
	if err != nil {
		return "", err
	}
	openID, next, err := s.authDomain().CompleteWechatPayment(ctx, session, cfg, state, code)
	if err != nil {
		return "", err
	}
	key := wechatGrantKey(session, cfg.AppID)
	ciphertext, err := s.encryptSettingSecret(key + ":" + openID)
	if err != nil {
		return "", err
	}
	ttl := min(2*time.Hour, time.Until(session.ExpiresAt))
	if ttl <= 0 {
		return "", Unauthorized("登录状态已失效")
	}
	if cache := s.coordinator.Redis(); cache != nil {
		err = cache.Set(ctx, "wechat:pay:openid:"+key, ciphertext, ttl).Err()
	} else {
		err = s.repo.WithContext(ctx).SavePaymentAuthorization(&model.OAuthState{
			ID: newID(), Provider: wechatGrantProvider, StateHash: key,
			ProfileJSON: ciphertext, ExpiresAt: time.Now().Add(ttl),
		})
	}
	if err != nil {
		return "", err
	}
	return next, nil
}

func (s *Service) wechatOpenID(ctx context.Context, session *model.AuthSession, appID string) (string, error) {
	key := wechatGrantKey(session, appID)
	var ciphertext string
	if client := s.coordinator.Redis(); client != nil {
		value, err := client.Get(ctx, "wechat:pay:openid:"+key).Result()
		if errors.Is(err, redis.Nil) {
			return "", nil
		}
		if err != nil {
			return "", err
		}
		ciphertext = value
	} else {
		record, err := s.repo.WithContext(ctx).PendingOAuthState(wechatGrantProvider, key)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		if err != nil {
			return "", err
		}
		ciphertext = record.ProfileJSON
	}
	if !strings.HasPrefix(ciphertext, encryptedSettingPrefix) {
		return "", Forbidden("微信支付授权无效")
	}
	plain, err := s.decryptSettingSecret(ciphertext)
	if err != nil {
		return "", err
	}
	openID, ok := strings.CutPrefix(plain, key+":")
	if !ok || openID == "" {
		return "", Forbidden("微信支付授权与当前会话不匹配")
	}
	return openID, nil
}

func (s *Service) WechatPaymentAuthorized(ctx context.Context, actor *model.User, client PaymentClient) (bool, error) {
	session, cfg, err := s.wechatPaymentContext(actor, client)
	if err != nil {
		return false, err
	}
	openID, err := s.wechatOpenID(ctx, session, cfg.AppID)
	return openID != "", err
}

func (s *Service) requireWechatPayer(ctx context.Context, actor *model.User, client PaymentClient, appID string) (string, error) {
	// 继续付款和幂等重试也要遵循当前渠道开关，查单和入账仍使用原配置。
	session, cfg, err := s.wechatPaymentContext(actor, client)
	if err != nil {
		return "", err
	}
	if cfg.AppID != appID {
		return "", Forbidden("当前公众号与订单不匹配")
	}
	openID, err := s.wechatOpenID(ctx, session, appID)
	if err != nil {
		return "", err
	}
	if openID == "" {
		e := Forbidden("请先在微信内完成支付授权")
		e.Reason = "wechat_payment_authorization_required"
		return "", e
	}
	return openID, nil
}
