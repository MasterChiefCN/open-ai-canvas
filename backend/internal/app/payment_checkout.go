package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"yingce/backend/internal/auth"
	"yingce/backend/internal/model"
	"yingce/backend/internal/payment"
)

func payerFingerprint(order *model.PaymentOrder, openID string) string {
	return auth.HashToken(order.ID + ":" + order.ProviderConfigID + ":" + openID)
}

func (s *Service) issuePaymentCheckout(ctx context.Context, provider payment.Provider, values payment.Config, order *model.PaymentOrder, req payment.CreateRequest) (payment.Checkout, error) {
	checkout, err := provider.CreateOrder(ctx, values, req)
	if err != nil {
		return payment.Checkout{}, err
	}
	if order.CheckoutMode != "jsapi" && checkout.Mode != "jsapi" {
		return checkout, nil
	}
	var params payment.JSAPIParams
	if order.ProviderID != PaymentProviderWeChatJSAPI || order.CheckoutMode != "jsapi" || checkout.Mode != "jsapi" || req.PayerOpenID == "" ||
		json.Unmarshal([]byte(checkout.Value), &params) != nil || params.AppID != values["appId"] || params.SignType != "RSA" ||
		params.NonceStr == "" || params.TimeStamp == "" || params.PaySign == "" || !strings.HasPrefix(params.Package, "prepay_id=") ||
		len(params.Package) <= len("prepay_id=") || !checkout.ExpiresAt.After(time.Now()) || checkout.ExpiresAt.After(order.ExpiresAt) {
		return payment.Checkout{}, errors.New("微信 JSAPI 收银台响应无效")
	}
	encrypted, err := s.encryptSettingSecret(checkout.Value)
	if err != nil {
		return payment.Checkout{}, err
	}
	checkout.Value = payerFingerprint(order, req.PayerOpenID) + ":" + encrypted
	return checkout, nil
}

func (s *Service) readJSAPICheckout(order *model.PaymentOrder, openID string) (*payment.JSAPIParams, error) {
	fingerprint, encrypted, _ := strings.Cut(order.CheckoutValue, ":")
	if fingerprint != payerFingerprint(order, openID) {
		return nil, Forbidden("请使用创建订单时的微信账号继续支付")
	}
	if order.Status != model.PaymentOrderPending || order.CheckoutExpiresAt == nil || !order.CheckoutExpiresAt.After(time.Now()) {
		return nil, nil
	}
	if !strings.HasPrefix(encrypted, encryptedSettingPrefix) {
		return nil, errors.New("微信支付凭据无效")
	}
	raw, err := s.decryptSettingSecret(encrypted)
	if err != nil {
		return nil, err
	}
	var params payment.JSAPIParams
	if err := json.Unmarshal([]byte(raw), &params); err != nil {
		return nil, err
	}
	return &params, nil
}

// 仅下单（含幂等重试）与刷新收银台时返回调起参数；普通订单和管理视图不解密。
func (s *Service) checkoutResponse(order *model.PaymentOrder, openID string) (*PaymentOrderView, error) {
	view := s.paymentOrderView(*order)
	if order.CheckoutMode != "jsapi" || order.Status != model.PaymentOrderPending || !order.ExpiresAt.After(time.Now()) {
		return &view, nil
	}
	params, err := s.readJSAPICheckout(order, openID)
	if err != nil {
		return nil, err
	}
	view.Checkout.JSAPI = params
	return &view, nil
}
