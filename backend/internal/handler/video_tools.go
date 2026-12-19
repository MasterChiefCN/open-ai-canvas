package handler

import (
	"github.com/gin-gonic/gin"
	"net/http"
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
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 32<<10)
			var req service.VideoToolRequest
			if err = decodeWorkbenchJSON(c, &req); err != nil {
				fail(c, http.StatusBadRequest, err)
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
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
		var settings service.VideoToolSettings
		if err = decodeWorkbenchJSON(c, &settings); err != nil {
			fail(c, http.StatusBadRequest, err)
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
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
		var req struct {
			ChannelID string `json:"channelId"`
		}
		if err = decodeWorkbenchJSON(c, &req); err != nil {
			fail(c, http.StatusBadRequest, err)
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
