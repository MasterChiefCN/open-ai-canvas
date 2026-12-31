package app

import (
	"slices"
	"strings"

	"yingce/backend/internal/payment"
)

const (
	desktopScene = "desktop"
	mobileScene  = "mobile_browser"
	wechatScene  = "wechat_browser"
)

// 仅由 HTTP 层填充。场景决定收银台展示，微信支付还必须验证同一会话的公众号授权。
type PaymentClient struct {
	RequestedScene string
	UserAgent      string
	SessionCookie  string
}

func (c PaymentClient) scene() (string, error) {
	ua := strings.ToLower(c.UserAgent)
	scene := desktopScene
	mobile := strings.Contains(ua, "android") || strings.Contains(ua, "harmonyos") ||
		strings.Contains(ua, "iphone") || strings.Contains(ua, "ipad") || strings.Contains(ua, "ipod") ||
		(strings.Contains(ua, "macintosh") && strings.Contains(ua, "mobile/"))
	if mobile && !strings.Contains(ua, "windowswechat") && !strings.Contains(ua, "macwechat") {
		scene = mobileScene
		if strings.Contains(ua, "micromessenger") {
			scene = wechatScene
		}
	}
	switch c.RequestedScene {
	case "":
		return scene, nil
	case desktopScene, mobileScene, wechatScene:
		if c.RequestedScene != scene {
			return "", Forbidden("支付场景与当前浏览器不匹配")
		}
	default:
		return "", BadAuthRequest("不支持的支付场景")
	}
	return scene, nil
}

func paymentScenes(d payment.Descriptor) []string {
	if len(d.SupportedScenes) == 0 {
		return []string{desktopScene}
	}
	return d.SupportedScenes
}

func supportsPaymentScene(d payment.Descriptor, scene string) bool {
	if scene == wechatScene || d.ID == PaymentProviderWeChatJSAPI || d.CheckoutMode == "jsapi" {
		return scene == wechatScene && d.ID == PaymentProviderWeChatJSAPI && d.PluginID == PaymentPluginWeChatJSAPI && d.CheckoutMode == "jsapi" && slices.Contains(d.SupportedScenes, scene)
	}
	return slices.Contains(paymentScenes(d), scene)
}

func (s *Service) checkoutProvider(client PaymentClient, id string) (payment.Provider, error) {
	scene, err := client.scene()
	if err != nil {
		return nil, err
	}
	provider, ok := s.paymentRegistry.Get(id)
	if !ok {
		return nil, BadAuthRequest("未知支付渠道")
	}
	if !supportsPaymentScene(provider.Descriptor(), scene) {
		return nil, Forbidden("当前环境不支持此支付方式")
	}
	return provider, nil
}

// 历史账目跨端可见，付款凭据仅可在适用环境取得。
func (s *Service) FilterPaymentCheckout(client PaymentClient, order *PaymentOrderView) {
	scene, err := client.scene()
	// 旧扫码订单可能没有渠道标识，只在桌面保留原有二维码。
	if err == nil && scene == desktopScene && order.ProviderID == "" && order.Checkout.Mode == "qr_code" {
		return
	}
	provider, found := s.paymentRegistry.Get(order.ProviderID)
	if err != nil || !found || !supportsPaymentScene(provider.Descriptor(), scene) {
		order.Checkout = PaymentCheckoutView{}
	}
}
