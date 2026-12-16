package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"yingce/backend/internal/service"
)

func registerMembershipRoutes(api, admin *gin.RouterGroup, svc *service.Service) {
	api.GET("/payments/membership", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		state, err := svc.MembershipStatus(user)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, state)
	})
	admin.PUT("/membership/sales", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var in struct {
			Enabled *bool `json:"enabled" binding:"required"`
		}
		if err := c.ShouldBindJSON(&in); err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		if err := svc.SetMembershipSales(user, *in.Enabled); err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"enabled": *in.Enabled})
	})
}
