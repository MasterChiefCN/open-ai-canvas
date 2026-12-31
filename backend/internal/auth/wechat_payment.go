package auth

import (
	"context"
	"net/url"
	"strings"
	"time"

	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

const wechatPayStateProvider = "wechat_pay"

type WechatPaymentConfig struct {
	AppID     string
	Secret    string
	H5BaseURL string
}

func (s *Service) WechatPaymentSession(actor *model.User, cookie string) (*model.AuthSession, error) {
	_, session, err := s.profileSession(actor, cookie)
	return session, err
}

// 支付授权只识别当前微信付款人，不创建、切换或绑定站内账号。
func (s *Service) BeginWechatPayment(session *model.AuthSession, config WechatPaymentConfig, next string) (string, string, error) {
	if next == "" {
		next = "/"
	}
	u, err := url.Parse(next)
	if err != nil || len(next) > 2048 || !strings.HasPrefix(next, "/") || u.IsAbs() || u.Host != "" ||
		strings.HasPrefix(u.Path, "//") || strings.ContainsAny(u.Path, "\\\r\n") || strings.HasPrefix(u.Path, "/api/") {
		return "", "", kernel.BadAuthRequest("请提供有效的 H5 站内返回路径")
	}
	state := RandomToken()
	record := &model.OAuthState{
		ID: kernel.NewID(), Provider: wechatPayStateProvider, Purpose: "payment",
		StateHash: HashToken(state), ClientID: config.AppID, ReauthUserID: session.UserID,
		ReauthSessionID: session.ID, NextPath: u.String(), ExpiresAt: time.Now().Add(10 * time.Minute),
	}
	if err := s.repo.CreateOAuthState(record); err != nil {
		return "", "", err
	}
	query := url.Values{
		"appid": {config.AppID}, "response_type": {"code"}, "scope": {"snsapi_base"}, "state": {state},
		"redirect_uri": {config.H5BaseURL + "/api/payments/wechat/auth/callback"},
	}
	return "https://open.weixin.qq.com/connect/oauth2/authorize?" + query.Encode() + "#wechat_redirect", state, nil
}

func (s *Service) CompleteWechatPayment(ctx context.Context, session *model.AuthSession, config WechatPaymentConfig, state, code string) (string, string, error) {
	if len(state) != 64 || strings.TrimSpace(code) == "" || len(code) > 512 {
		return "", "", kernel.BadAuthRequest("微信支付授权参数无效")
	}
	record, err := s.repo.ConsumeOAuthState(wechatPayStateProvider, HashToken(state))
	if err != nil || record.Purpose != "payment" || record.ClientID != config.AppID || record.ReauthSessionID != session.ID || record.ReauthUserID != session.UserID {
		return "", "", kernel.Forbidden("微信支付授权已失效或与当前会话不匹配")
	}
	var token struct {
		OpenID string `json:"openid"`
	}
	if err := s.wechatGet(ctx, "/sns/oauth2/access_token", url.Values{
		"appid": {config.AppID}, "secret": {config.Secret}, "code": {code}, "grant_type": {"authorization_code"},
	}, &token); err != nil {
		return "", "", err
	}
	if token.OpenID == "" || len(token.OpenID) > 128 || strings.ContainsAny(token.OpenID, " \r\n\t") {
		return "", "", kernel.NewAppError(502, "微信未返回有效的支付身份")
	}
	return token.OpenID, config.H5BaseURL + record.NextPath, nil
}
