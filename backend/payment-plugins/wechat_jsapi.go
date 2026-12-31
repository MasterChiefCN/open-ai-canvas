package paymentplugins

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	paymentsdk "yingce/backend/payment-sdk"
)

func NewWeChatJSAPIProvider(client *http.Client, baseURL string) *WeChatProvider {
	p := NewWeChatProvider(client, baseURL)
	p.jsapi = true
	return p
}

func (p *WeChatProvider) createJSAPI(ctx context.Context, config Config, req CreateRequest, payload map[string]any) (Checkout, error) {
	now := p.now()
	if strings.TrimSpace(req.PayerOpenID) == "" || !req.ExpiresAt.After(now) {
		return Checkout{}, errors.New("微信支付授权或订单已过期")
	}
	// 同一订单刷新时只重签有效的预支付会话，不延长其有效期。
	prepayID, expires := req.PrepayID, req.ExpiresAt
	if prepayID != "" && req.PrepayExpiresAt != nil && req.PrepayExpiresAt.After(now) {
		if req.PrepayExpiresAt.Before(expires) {
			expires = *req.PrepayExpiresAt
		}
	} else {
		payload["payer"] = map[string]string{"openid": req.PayerOpenID}
		var response struct {
			PrepayID string `json:"prepay_id"`
		}
		if err := p.do(ctx, config, http.MethodPost, "/v3/pay/transactions/jsapi", payload, &response); err != nil {
			return Checkout{}, err
		}
		prepayID = strings.TrimSpace(response.PrepayID)
		if prepayID == "" {
			return Checkout{}, errors.New("微信 JSAPI 下单未返回 prepay_id")
		}
		if limit := now.Add(wechatCheckoutLifetime); limit.Before(expires) {
			expires = limit
		}
	}
	key, err := parseRSAPrivateKey(config["merchantPrivateKey"])
	if err != nil {
		return Checkout{}, err
	}
	params := paymentsdk.JSAPIParams{
		AppID: config["appId"], TimeStamp: strconv.FormatInt(p.now().Unix(), 10),
		NonceStr: randomHex(16), Package: "prepay_id=" + prepayID, SignType: "RSA",
	}
	message := strings.Join([]string{params.AppID, params.TimeStamp, params.NonceStr, params.Package, ""}, "\n")
	params.PaySign, err = rsaSHA256Sign(key, []byte(message))
	if err != nil {
		return Checkout{}, err
	}
	value, err := json.Marshal(params)
	if err != nil {
		return Checkout{}, err
	}
	return Checkout{Mode: "jsapi", Value: string(value), ExpiresAt: expires}, nil
}
