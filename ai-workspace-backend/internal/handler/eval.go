package handler

import (
	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/gin-gonic/gin"
)

func PageEvalDataset(c *gin.Context) {
	query := repository.EvalDatasetQuery{
		PageNum:  parseIntDefault(c.Query("page"), 1),
		PageSize: parseIntDefault(c.Query("size"), 10),
		Keyword:  c.Query("keyword"),
	}
	res, err := service.EvalSvc.PageDataset(middleware.CurrentUserID(c), query)
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, res)
}

func AddEvalDataset(c *gin.Context) {
	var req model.EvalDataset
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.EvalSvc.CreateDataset(&req, middleware.CurrentUserID(c)); err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, req)
}

func PageEvalCase(c *gin.Context) {
	datasetID := int64(parseIntDefault(c.Query("datasetId"), 0))
	if datasetID == 0 {
		common.BadRequest(c, "datasetId is required")
		return
	}
	pageNum := parseIntDefault(c.Query("page"), 1)
	pageSize := parseIntDefault(c.Query("size"), 10)

	res, err := service.EvalSvc.PageCases(datasetID, middleware.CurrentUserID(c), pageNum, pageSize)
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, res)
}

func AddEvalCase(c *gin.Context) {
	var req model.EvalCase
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.EvalSvc.CreateCase(&req, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, req)
}

func PageEvalExperiment(c *gin.Context) {
	query := repository.EvalExperimentQuery{
		PageNum:   parseIntDefault(c.Query("page"), 1),
		PageSize:  parseIntDefault(c.Query("size"), 10),
		DatasetID: int64(parseIntDefault(c.Query("datasetId"), 0)),
	}
	res, err := service.EvalSvc.PageExperiment(middleware.CurrentUserID(c), query)
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, res)
}

func GetEvalExperimentReport(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	exp, results, err := service.EvalSvc.GetExperimentReport(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, gin.H{"experiment": exp, "results": results})
}

func CompareEvalExperiment(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		BaselineExperimentID int64 `json:"baselineExperimentId"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if req.BaselineExperimentID == 0 {
		common.BadRequest(c, "baselineExperimentId is required")
		return
	}
	res, err := service.EvalSvc.CompareExperiments(id, req.BaselineExperimentID, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, res)
}

func RunEvalExperiment(c *gin.Context) {
	var req model.EvalExperiment
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	userID := middleware.CurrentUserID(c)
	models, err := service.EvalSvc.ResolveExperimentModels(c.Request.Context(), &req, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	if !middleware.EnforceModelRateLimits(c, models) {
		return
	}
	exp, err := service.EvalSvc.RunExperiment(c.Request.Context(), &req, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, exp)
}
