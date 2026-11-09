package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/aiworkspace/backend/pkg/fastapi"
)

// ListAgents GET /api/agent/list
func ListAgents(c *gin.Context) {
	agents, err := service.AgentSvc.ListByUser(middleware.CurrentUserID(c))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, agents)
}

// GetAgent GET /api/agent/:id
func GetAgent(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	a, err := service.AgentSvc.GetOwned(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, a)
}

// AddAgent POST /api/agent/add
func AddAgent(c *gin.Context) {
	var a model.Agent
	if err := c.ShouldBindJSON(&a); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.AgentSvc.Create(&a, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, a)
}

// UpdateAgent PUT /api/agent/update
func UpdateAgent(c *gin.Context) {
	var a model.Agent
	if err := c.ShouldBindJSON(&a); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.AgentSvc.Update(&a, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "更新成功")
}

// DeleteAgent DELETE /api/agent/delete/:id
func DeleteAgent(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.AgentSvc.Delete(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "删除成功")
}

// RunAgent POST /api/agent/:id/run — 解析工具/MCP 规格后 POST 给 FastAPI 执行工具调用循环
func RunAgent(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		Input     string `json:"input"`
		SessionID string `json:"sessionId"`
		UseMemory bool   `json:"useMemory"`
	}
	if err = c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	userID := middleware.CurrentUserID(c)
	memoryContext := recallMemoryContext(c.Request.Context(), userID, req.Input, "agent", id, req.UseMemory)
	agent, err := service.AgentSvc.GetOwned(id, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	if !middleware.EnforceModelRateLimit(c, agent.Model) {
		return
	}
	start := time.Now()
	result, err := service.AgentSvc.Run(c.Request.Context(), id, userID, req.Input, req.SessionID, middleware.IsAdmin(c), memoryContext)
	modelName := ""
	if agent != nil {
		modelName = agent.Model
	}
	var usage conversationUsage
	if err == nil {
		if rawBytes, ok := result.(json.RawMessage); ok && len(rawBytes) > 0 {
			var payload struct {
				TokenUsage map[string]any `json:"token_usage"`
			}
			if json.Unmarshal(rawBytes, &payload) == nil && payload.TokenUsage != nil {
				usage.add(payload.TokenUsage)
			}
		}
	}
	recordLLMCall(c.Request.Context(), service.LLMCallInput{
		UserID:           userID,
		Module:           "agent",
		ModelName:        modelName,
		Provider:         service.ChatSvc.ResolveProvider(modelName),
		PromptTokens:     usage.prompt,
		CompletionTokens: usage.completion,
		UsageUnknown:     !usage.known(),
		LatencyMS:        time.Since(start).Milliseconds(),
		Status:           observabilityStatus(err, c.Request.Context()),
		ErrorMsg:         observabilityError(err, c.Request.Context()),
	})
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, result)
}

// RunAgentStream POST /api/agent/:id/run/stream — SSE 流式运行，逐步下发 think→act 轨迹。
// 复用 chat/rag 的 SSE 透传模式：service 负责归属校验与工具解析，handler 代理 FastAPI 流。
func RunAgentStream(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		Input     string `json:"input"`
		SessionID string `json:"sessionId"`
		UseMemory bool   `json:"useMemory"`
	}
	if err = c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}

	// 归属校验 + 工具解析在发送 SSE 头之前完成，越权/错误用普通 JSON 响应兜底
	userID := middleware.CurrentUserID(c)
	memoryContext := recallMemoryContext(c.Request.Context(), userID, req.Input, "agent", id, req.UseMemory)
	body, err := service.AgentSvc.BuildRunBody(id, userID, req.Input, req.SessionID, middleware.IsAdmin(c), memoryContext)
	if err != nil {
		handleBizError(c, err)
		return
	}
	modelName, _ := body["model"].(string)
	if !middleware.EnforceModelRateLimit(c, modelName) {
		return
	}
	streamRun, err := service.AgentSvc.StartStreamRun(id, userID, req.Input)
	if err != nil {
		common.ServerError(c, "创建 Agent 运行记录失败")
		return
	}

	prepareSSE(c)

	w := c.Writer
	flusher, canFlush := w.(http.Flusher)
	ctx := c.Request.Context()
	if len(memoryContext) > 0 {
		if memoryFrame, mErr := json.Marshal(map[string]any{"type": "memory", "memories": memoryContext}); mErr == nil {
			fmt.Fprintf(w, "data: %s\n\n", memoryFrame)
			if canFlush {
				flusher.Flush()
			}
		}
	}

	start := time.Now()
	answer := ""
	var partialAnswer strings.Builder
	var usage conversationUsage
	streamErr := fastapi.Client.Stream(ctx, "/agent/run/stream", body, func(line string) error {
		if strings.TrimSpace(line) == "" {
			return nil
		}
		// step / answer / error / [DONE] 帧统一透传，由前端 streamSSE.extract 分拣
		if strings.HasPrefix(line, "data: ") {
			rawLine := strings.TrimPrefix(line, "data: ")
			var payload map[string]any
			if json.Unmarshal([]byte(rawLine), &payload) == nil {
				frameType, _ := payload["type"].(string)
				switch frameType {
				case "answer":
					if out, ok := payload["output"].(string); ok {
						answer = out
					}
				case "step":
					if stepMap, ok := payload["step"].(map[string]any); ok {
						stepType, _ := stepMap["type"].(string)
						stepContent, _ := stepMap["content"].(string)
						if stepType == "llm" && stepContent != "" {
							partialAnswer.WriteString(stepContent)
						}
					}
				case "usage":
					usage.add(payload)
				}
			}
		}
		fmt.Fprintf(w, "%s\n\n", line)
		if canFlush {
			flusher.Flush()
		}
		return nil
	})
	if streamErr != nil && ctx.Err() == nil {
		zap.L().Error("Agent 流式调用失败", zap.Error(streamErr))
		errFrame, _ := json.Marshal(map[string]string{"error": streamErr.Error()})
		fmt.Fprintf(w, "data: %s\n\n", errFrame)
		if canFlush {
			flusher.Flush()
		}
	}
	runStatus := model.AgentRunStatusSuccess
	runError := ""
	if streamErr != nil || ctx.Err() != nil {
		runStatus = model.AgentRunStatusFailed
		if streamErr != nil {
			runError = streamErr.Error()
		} else {
			runError = ctx.Err().Error()
		}
	}
	if answer == "" {
		answer = partialAnswer.String()
	}
	persistCtx, persistCancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer persistCancel()
	if err := service.AgentSvc.FinishStreamRun(streamRun.ID, answer, runStatus, runError); err != nil {
		zap.L().Warn("保存 Agent 流式运行结果失败", zap.Int64("runId", streamRun.ID), zap.Error(err))
	}
	recordLLMCall(persistCtx, service.LLMCallInput{
		UserID:           userID,
		Module:           "agent",
		ModelName:        modelName,
		Provider:         service.ChatSvc.ResolveProvider(modelName),
		PromptTokens:     usage.prompt,
		CompletionTokens: usage.completion,
		UsageUnknown:     !usage.known(),
		LatencyMS:        time.Since(start).Milliseconds(),
		Status:           observabilityStatus(streamErr, ctx),
		ErrorMsg:         observabilityError(streamErr, ctx),
	})
}
