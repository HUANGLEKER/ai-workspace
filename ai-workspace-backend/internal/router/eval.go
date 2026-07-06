package router

import (
	"github.com/aiworkspace/backend/internal/handler"
	"github.com/gin-gonic/gin"
)

func registerEvalRoutes(r *gin.RouterGroup) {
	eval := r.Group("/eval")
	{
		eval.GET("/dataset/page", handler.PageEvalDataset)
		eval.POST("/dataset/add", handler.AddEvalDataset)

		eval.GET("/case/page", handler.PageEvalCase)
		eval.POST("/case/add", handler.AddEvalCase)

		eval.GET("/experiment/page", handler.PageEvalExperiment)
		eval.GET("/experiment/:id/report", handler.GetEvalExperimentReport)
		eval.POST("/experiment/:id/compare", handler.CompareEvalExperiment)
		eval.POST("/experiment/run", handler.RunEvalExperiment)
	}
}
