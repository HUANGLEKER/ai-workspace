package handler

import (
	"github.com/gin-gonic/gin"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
)

func ListPlugins(c *gin.Context) {
	plugins, err := service.PluginSvc.ListByUser(middleware.CurrentUserID(c))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, plugins)
}

func GetPlugin(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	plugin, err := service.PluginSvc.GetOwned(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, plugin)
}

func ImportPlugin(c *gin.Context) {
	var manifest model.PluginManifest
	if err := c.ShouldBindJSON(&manifest); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	plugin, err := service.PluginSvc.ImportManifest(middleware.CurrentUserID(c), manifest)
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, plugin)
}

func DeletePlugin(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err := service.PluginSvc.Delete(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "删除成功")
}
