package handler

import (
	"crypto/subtle"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"yingce/backend/internal/model"
	"yingce/backend/internal/service"
)

const wechatPayStateCookie = "__Host-yingce-wechat-pay-state"

func paymentClient(c *gin.Context) service.PaymentClient {
	c.Header("Cache-Control", "private, no-store")
	return service.PaymentClient{
		RequestedScene: c.Query("scene"), UserAgent: c.Request.UserAgent(), SessionCookie: sessionCookie(c),
	}
}

func registerWechatPaymentRoutes(r *gin.RouterGroup, svc *service.Service) {
	group := r.Group("/payments/wechat/auth")
	group.Use(func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Header("Referrer-Policy", "no-referrer")
		c.Next()
	})
	group.GET("/status", withUser(svc, func(c *gin.Context, user *model.User) {
		authorized, err := svc.WechatPaymentAuthorized(c.Request.Context(), user, paymentClient(c))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"authorized": authorized})
	}))
	group.GET("/start", withUser(svc, func(c *gin.Context, user *model.User) {
		if c.GetHeader("Sec-Fetch-Site") == "cross-site" {
			failService(c, service.Forbidden("请从本站发起微信支付授权"))
			return
		}
		if !enforceRateLimit(c, "wechat-pay-start:"+user.ID, 15, time.Minute) {
			return
		}
		target, state, err := svc.BeginWechatPayment(user, paymentClient(c), c.Query("next"))
		if err != nil {
			failService(c, err)
			return
		}
		setWechatCookie(c, wechatPayStateCookie, state, 600)
		c.Redirect(http.StatusFound, target)
	}))
	group.GET("/callback", withUser(svc, func(c *gin.Context, user *model.User) {
		state := c.Query("state")
		if state == "" || subtle.ConstantTimeCompare([]byte(state), []byte(wechatCookieValue(c, wechatPayStateCookie))) != 1 {
			failService(c, service.Forbidden("微信支付授权已失效，请重新发起"))
			return
		}
		setWechatCookie(c, wechatPayStateCookie, "", -1)
		target, err := svc.CompleteWechatPayment(c.Request.Context(), user, paymentClient(c), state, c.Query("code"))
		if err != nil {
			failService(c, err)
			return
		}
		c.Redirect(http.StatusFound, target)
	}))
}
