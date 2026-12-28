package handler

import (
	"github.com/gin-gonic/gin"
	"time"
	"yingce/backend/internal/service"
)

func registerVideoToolRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.GET("/public/video-tool-shortcuts", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		shortcuts, err := svc.GuestVideoToolShortcuts()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, shortcuts)
	})
	r.GET("/workbench/video-tools", func(c *gin.Context) {
		u, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		settings, err := svc.PublicVideoTools(u.ID)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, settings)
	})
	run := func(preview bool) gin.HandlerFunc {
		return func(c *gin.Context) {
			u, err := currentUser(c, svc)
			if err != nil {
				failService(c, err)
				return
			}
			policy, available := loadRuntimePolicy(c, svc)
			bucket := "tasks:"
			if preview {
				bucket = "video-quote:"
			}
			if !available || !enforceRateLimit(c, bucket+u.ID, policy.Request.TaskCreatePerMinute, time.Minute) {
				return
			}
			var req service.VideoToolRequest
			if err = decodeStrictJSON(c, &req, 32<<10); err != nil {
				failBind(c, err)
				return
			}
			value, err := svc.RunVideoTool(c.Request.Context(), u.ID, req, preview, TraceID(c), RequestID(c))
			if err != nil {
				failService(c, err)
				return
			}
			ok(c, value)
		}
	}
	r.POST("/workbench/video-tools/quote", run(true))
	r.POST("/workbench/video-tools/tasks", run(false))
	admin := r.Group("/admin/workbench/video-tools")
	admin.GET("", func(c *gin.Context) {
		u, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		result, err := svc.AdminVideoTools(u)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, result)
	})
	admin.PUT("", func(c *gin.Context) {
		u, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var settings service.VideoToolSettings
		if err = decodeStrictJSON(c, &settings, 16<<10); err != nil {
			failBind(c, err)
			return
		}
		if err = svc.SaveVideoTools(u, settings); err != nil {
			failService(c, err)
			return
		}
		ok(c, settings)
	})
	admin.POST("/import", func(c *gin.Context) {
		u, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			ChannelID string `json:"channelId"`
		}
		if err = decodeStrictJSON(c, &req, 4096); err != nil {
			failBind(c, err)
			return
		}
		added, err := svc.ImportVideoTools(u, req.ChannelID)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"added": added})
	})
}
