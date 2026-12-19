package handler

import (
	"net/http"

	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

func RegisterFeatureAvailabilityRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.GET("/public/welcome", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		setting, err := svc.FeatureAvailability()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"welcomeEnabled": setting.WelcomeEnabled})
	})

	r.GET("/public/home-hall", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		setting, err := svc.FeatureAvailability()
		if err != nil {
			failService(c, err)
			return
		}
		// 只公开首页和侧栏的展示开关，不返回管理员信息或完整功能配置。
		ok(c, gin.H{
			"homeHallMode":              setting.HomeHallMode,
			"inspirationSourcesVisible": setting.InspirationSourcesVisible,
			"imageWorkbenchEnabled":     setting.ImageWorkbenchEnabled,
			"videoWorkbenchEnabled":     setting.VideoWorkbenchEnabled,
			"shortDramaEnabled":         setting.ShortDramaEnabled,
			"pluginCenterEnabled":       setting.PluginCenterEnabled,
			"taskCenterEnabled":         setting.TaskCenterEnabled,
			"teamsEnabled":              setting.TeamsEnabled,
			"ecommerceEnabled":          setting.EcommerceEnabled,
			"creditsEnabled":            setting.CreditsEnabled,
		})
	})

	r.GET("/public/tutorial", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		setting, err := svc.FeatureAvailability()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"url": setting.PublicTutorialURL()})
	})

	r.GET("/features", func(c *gin.Context) {
		if _, err := currentUser(c, svc); err != nil {
			failService(c, err)
			return
		}
		setting, err := svc.FeatureAvailability()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"features": setting})
	})

	r.GET("/admin/settings/features", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		setting, err := svc.AdminFeatureAvailability(user)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"features": setting})
	})

	r.PATCH("/admin/settings/features", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		current, err := svc.AdminFeatureAvailability(user)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
		req := current.FeatureAvailability
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		setting, err := svc.UpdateFeatureAvailability(user, req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"features": setting})
	})
}

// 功能守卫先校验登录态再判断开放状态，避免关闭功能时改变未登录请求的认证语义。
func RequireFeature(svc *service.Service, feature string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if _, err := currentUser(c, svc); err != nil {
			failService(c, err)
			c.Abort()
			return
		}
		if err := svc.RequireFeature(feature); err != nil {
			failService(c, err)
			c.Abort()
			return
		}
		c.Next()
	}
}
