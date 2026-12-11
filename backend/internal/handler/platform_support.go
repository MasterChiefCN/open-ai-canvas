package handler

import (
	"net/http"

	"yingce/backend/internal/service"

	"github.com/gin-gonic/gin"
)

func RegisterPlatformSupportRoutes(r *gin.RouterGroup, svc *service.Service) {
	noStore := func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
	}
	public := r.Group("/public/platform-support", noStore)
	public.GET("", func(c *gin.Context) {
		enabled, err := svc.PublicPlatformSupportEnabled()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"enabled": enabled})
	})
	public.GET("/qr-code", func(c *gin.Context) {
		mimeType, data, err := svc.PublicPlatformSupportQRCode()
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("X-Content-Type-Options", "nosniff")
		c.Data(http.StatusOK, mimeType, data)
	})

	admin := r.Group("/admin/settings/features/platform-support", noStore)
	admin.GET("", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		value, err := svc.AdminPlatformSupport(actor)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, value)
	})
	admin.PUT("", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err == nil {
			err = svc.RequireAdmin(actor)
		}
		if err != nil {
			failService(c, err)
			return
		}
		// Allow base64 expansion and the JSON envelope around the image.
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, service.PlatformSupportQRCodeMaxBytes*4/3+1024)
		var req struct {
			Enabled       *bool   `json:"enabled" binding:"required"`
			QRCodeDataURL *string `json:"qrCodeDataUrl" binding:"required"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		value, err := svc.UpdatePlatformSupport(actor, service.PlatformSupportSetting{Enabled: *req.Enabled, QRCodeDataURL: *req.QRCodeDataURL})
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, value)
	})
}
