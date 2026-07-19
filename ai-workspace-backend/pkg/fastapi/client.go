// Package fastapi 提供与 Python FastAPI AI 服务通信的 HTTP 客户端。
// 对应 Spring Boot workspace-framework 的 FastApiClient，封装三种调用模式：
//   - PostForData: 一次性 JSON 请求（Agent/Workflow 运行）
//   - Send:        带超时的 fire-and-forget（嵌入构建/删除）
//   - Stream:      SSE 逐行回调（Chat/RAG 流式代理）
package fastapi

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/propagation"

	"github.com/aiworkspace/backend/internal/config"
	"github.com/aiworkspace/backend/pkg/reqid"
)

// standardResp 是 FastAPI 统一响应结构，与 Python 侧 utils/response.py 对应
type standardResp struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
}

// Error 是 Go→FastAPI 内部契约的结构化错误，便于上层用 errors.As
// 区分 HTTP、业务 code 与底层传输错误。
type Error struct {
	Path       string
	StatusCode int
	Code       int
	Message    string
	Body       string
	RequestID  string
	Err        error
}

func (e *Error) Error() string {
	if e == nil {
		return ""
	}
	if e.Err != nil {
		return fmt.Sprintf("FastAPI %s 调用失败: %v", e.Path, e.Err)
	}
	if e.StatusCode > 0 {
		if e.RequestID != "" {
			return fmt.Sprintf("FastAPI %s 返回 HTTP %d（request_id=%s）", e.Path, e.StatusCode, e.RequestID)
		}
		return fmt.Sprintf("FastAPI %s 返回 HTTP %d", e.Path, e.StatusCode)
	}
	return fmt.Sprintf("FastAPI %s 返回业务错误 [%d]: %s", e.Path, e.Code, e.Message)
}

func (e *Error) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Err
}

// Client 是全局 FastAPI 客户端单例
var Client *fastapiClient

type fastapiClient struct {
	baseURL    string
	httpClient *http.Client
	// SSE 流使用更长的超时，对应 Spring Boot streamTimeout 180s
	streamClient *http.Client
}

// Init 根据配置初始化客户端单例，复用连接池减少 TCP 握手开销。
func Init(cfg config.FastAPIConfig) {
	transport := &http.Transport{
		MaxIdleConns:        100,
		MaxIdleConnsPerHost: 20,
		IdleConnTimeout:     90 * time.Second,
	}
	timeout := time.Duration(cfg.Timeout) * time.Second
	// SSE 流用独立 transport：只限制「首字节响应头」时间，不对整条流设绝对超时。
	// http.Client.Timeout 是绝对值，会在中途打断长流（如 agent 多轮工具调用）；
	// 流式场景改由请求 ctx 取消（浏览器断连即取消），配合 FastAPI 侧 keepalive 帧防代理空闲超时。
	streamTransport := &http.Transport{
		MaxIdleConns:          100,
		MaxIdleConnsPerHost:   20,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: 60 * time.Second, // 上游迟迟不返回响应头则放弃
	}
	Client = &fastapiClient{
		baseURL: cfg.BaseURL,
		httpClient: &http.Client{
			Transport: transport,
			Timeout:   timeout,
		},
		// 无绝对超时：长流靠 ctx 取消 + keepalive 帧维持
		streamClient: &http.Client{
			Transport: streamTransport,
		},
	}
}

// PostForData 发起一次性 JSON POST，解包 data 字段后返回原始 JSON。
// 适用于 Agent/Workflow 运行等需要完整响应体的场景。
func (c *fastapiClient) PostForData(ctx context.Context, path string, body any) (json.RawMessage, error) {
	resp, err := c.doPost(ctx, c.httpClient, path, body)
	return c.decodeDataResponse(path, resp, err)
}

// PostForDataWithTimeout 与 PostForData 相同，但允许调用方为长耗时任务设置独立超时。
func (c *fastapiClient) PostForDataWithTimeout(ctx context.Context, path string, body any, timeout time.Duration) (json.RawMessage, error) {
	client := &http.Client{
		Transport: c.httpClient.Transport,
		Timeout:   timeout,
	}
	resp, err := c.doPost(ctx, client, path, body)
	return c.decodeDataResponse(path, resp, err)
}

func (c *fastapiClient) decodeDataResponse(path string, resp *http.Response, err error) (json.RawMessage, error) {
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var result standardResp
	if err = json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("解析 FastAPI 响应失败: %w", err)
	}
	if result.Code != 200 {
		return nil, &Error{Path: path, Code: result.Code, Message: result.Message}
	}
	return result.Data, nil
}

// Send 发起带自定义超时的 JSON POST，仅关注是否成功，不读取响应体。
// 适用于嵌入构建等耗时较长但无需回传数据的操作。
func (c *fastapiClient) Send(ctx context.Context, path string, body any, timeout time.Duration) error {
	return c.SendMethod(ctx, http.MethodPost, path, body, timeout)
}

// SendMethod 同 Send，但允许指定 HTTP 方法。
// FastAPI 的 /embedding/delete 注册为 DELETE 路由，用 POST 调用会返回 405。
func (c *fastapiClient) SendMethod(ctx context.Context, method, path string, body any, timeout time.Duration) error {
	client := &http.Client{
		Transport: c.httpClient.Transport,
		Timeout:   timeout,
	}
	resp, err := c.doJSON(ctx, client, method, path, body)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	var result standardResp
	if err = json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return fmt.Errorf("解析 FastAPI 响应失败: %w", err)
	}
	if result.Code != 200 {
		return &Error{Path: path, Code: result.Code, Message: result.Message}
	}
	return nil
}

// Stream 发起 SSE POST 请求，逐行调用 onLine 回调转发给上层调用者。
// 调用方通过 ctx 取消可中止流；onLine 中调用方应将行内容写入 gin.ResponseWriter 并 Flush。
// 空行（SSE 帧分隔符）会被跳过，保证回调仅接收 "data: ..." 格式的有效行。
func (c *fastapiClient) Stream(ctx context.Context, path string, body any, onLine func(line string) error) error {
	data, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("序列化请求体失败: %w", err)
	}
	resp, err := c.doJSONOnce(ctx, c.streamClient, http.MethodPost, path, data)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	scanner := bufio.NewScanner(resp.Body)
	// 单行最大 512KB，防止超长 token 流撑爆默认缓冲区（默认 64KB）
	scanner.Buffer(make([]byte, 512*1024), 512*1024)

	for scanner.Scan() {
		line := scanner.Text()
		if strings.TrimSpace(line) == "" {
			// SSE 帧之间的空行是协议分隔符，跳过
			continue
		}
		if err = onLine(line); err != nil {
			return err
		}
		// 检查 ctx 是否已被取消（客户端断连），避免继续读取浪费资源
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}
	}
	return scanner.Err()
}

// doPost 构造并执行 HTTP POST 请求，统一设置 Content-Type 头。
func (c *fastapiClient) doPost(ctx context.Context, client *http.Client, path string, body any) (*http.Response, error) {
	return c.doJSON(ctx, client, http.MethodPost, path, body)
}

// doJSON 构造并执行携带 JSON 请求体的 HTTP 请求。
func (c *fastapiClient) doJSON(ctx context.Context, client *http.Client, method, path string, body any) (*http.Response, error) {
	data, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("序列化请求体失败: %w", err)
	}

	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		resp, err := c.doJSONOnce(ctx, client, method, path, data)
		if !shouldRetryFastAPI(resp, err) {
			return resp, err
		}
		if resp != nil && resp.Body != nil {
			_, _ = io.Copy(io.Discard, resp.Body)
			_ = resp.Body.Close()
		}
		lastErr = err
	}
	if lastErr != nil {
		return nil, lastErr
	}
	return c.doJSONOnce(ctx, client, method, path, data)
}

func (c *fastapiClient) doJSONOnce(ctx context.Context, client *http.Client, method, path string, data []byte) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("构造请求失败: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	// 链路追踪：请求 ID 随调用透传到 FastAPI，三服务日志可按 rid 串联
	if rid := reqid.From(ctx); rid != "" {
		req.Header.Set(reqid.Header, rid)
	}
	// OpenTelemetry：把当前 span 的 W3C traceparent 注入出站请求头，
	// FastAPI 侧自动埋点据此续接同一条 trace（未启用追踪时全局传播器为 no-op，无副作用）。
	otel.GetTextMapPropagator().Inject(ctx, propagation.HeaderCarrier(req.Header))

	resp, err := client.Do(req)
	if err != nil {
		return nil, &Error{Path: path, Err: err}
	}
	if resp.StatusCode >= 400 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64*1024))
		resp.Body.Close()
		return nil, &Error{Path: path, StatusCode: resp.StatusCode, RequestID: resp.Header.Get(reqid.Header)}
	}
	return resp, nil
}

func shouldRetryFastAPI(resp *http.Response, err error) bool {
	if err != nil {
		var apiErr *Error
		if errors.As(err, &apiErr) {
			return apiErr.StatusCode == http.StatusBadGateway ||
				apiErr.StatusCode == http.StatusServiceUnavailable ||
				apiErr.StatusCode == http.StatusGatewayTimeout
		}
		return true
	}
	if resp == nil {
		return false
	}
	return resp.StatusCode == http.StatusBadGateway ||
		resp.StatusCode == http.StatusServiceUnavailable ||
		resp.StatusCode == http.StatusGatewayTimeout
}

// HealthCheck 探测 FastAPI 服务健康状态，用于 /api/monitor/health
func (c *fastapiClient) HealthCheck() (bool, int64, error) {
	start := time.Now()
	req, _ := http.NewRequest(http.MethodGet, c.baseURL+"/health", nil)
	resp, err := c.httpClient.Do(req)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		return false, latency, err
	}
	defer resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 400, latency, nil
}

// BaseURL 返回当前配置的 FastAPI 基础 URL，供 Monitor 服务使用
func (c *fastapiClient) BaseURL() string { return c.baseURL }
