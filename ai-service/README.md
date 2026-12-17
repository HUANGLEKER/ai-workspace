# AI Runtime 使用与维护

[项目目录](../docs/README.md) · [编码约束](AGENTS.md)

Python/FastAPI 承担模型、解析、检索、Memory、Agent/Team、Workflow 和评测执行，不直接访问 MySQL。路由入口为 [app/api/router.py](app/api/router.py)，请求/响应在 [app/models](app/models/)，模型与用量逻辑在 [app/llm](app/llm/)。

## 配置与启动

Python 3.13+，依赖由 [pyproject.toml](pyproject.toml) 与 uv.lock 冻结。仅在不存在时从 [.env.example](.env.example) 创建 `.env`，填写实际 LLM/Embedding 配置并核对 Redis、Chroma、MinIO 地址和凭据。Compose 使用服务名覆盖部分地址，但不会自动同步所有存储密钥。

默认使用[阿里云 PyPI 镜像](https://mirrors.aliyun.com/pypi/simple)。本地 `UV_DEFAULT_INDEX` 或 `UV_INDEX_URL` 可能覆盖项目设置。运行 `uv lock --check` 前请确认这些变量未指定其他镜像，避免后续 `uv run` 改写锁文件。

在本目录执行：

```bash
uv sync --frozen
uv run python main.py
```

直接运行默认在本机 loopback:8001；生产 Compose 的 loopback 与 nginx 共享容器网络命名空间。宿主机 Runtime 与 Docker 代理不是同一个 loopback，不能混搭后假定能连通。整栈联调用 [部署指南](../docs/operations/deployment.md)。

## 模块与边界

- chat/rag：输出 token 与旁路帧；sources 在首个 token 前，引用 metadata 完整保留。
- embedding/ocr/vectorstore/graphstore：下载、解析、切片和索引；校验 embedding 配置后才更新索引，删除处理向量与关键词两端。
- memory：向量候选按用户/scope 过滤，最终状态由 Gateway/MySQL 复核。
- agent：执行已解析工具与成员，Team 有步骤预算和真实失败状态。
- workflow：可靠 operation 与旧同步评测请求分开；Gateway 保存 checkpoint 和审批，不重放未知副作用。
- evaluation：执行 Go 传入的目标快照，失败用例不计成功；目标与 judge 用量分别记录，缺失为 null。

模型 provider 使用请求配置与 run_context，不能把一个请求的凭据泄漏到另一个请求。外部工具/网页属于不可信内容，保持 URL、超时、大小与表达式限制。

## 健康检查与验证

GET /health/live 仅表示应用存活；GET /health/ready 按 [app/health.py](app/health.py) 检查必需配置，**不是远端 provider、向量库或对象存储的实时连通测试**。ready 不通过时日志只定位缺失字段，不打印密钥。

```bash
uv sync --frozen
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

[CI](../.github/workflows/ci.yml) 使用 Python 3.13，依次执行 frozen 同步、完整 unittest 和应用导入检查。测试使用 mock 替代外部模型、工具和存储，避免产生真实费用或写入用户数据。

索引失败先查 embedding 凭据与活动版本；TLS 失败查 [代理运维](../ai-runtime-proxy/README.md)；可选检索增强降级与主 LLM 失败分别处理，不吞掉主流程错误。


## 安全边界与用量（2026-10）

用户配置的 HTTP 工具、工作流 HTTP/Webhook 与 SSE MCP 只允许公网目标，内网/loopback/保留 IP 被拒绝，DNS 固定连接且保留 HTTPS 校验。需要内部资源时使用 Gateway 授权的 RAG/Agent 节点；不要填写内部 Runtime URL。工作流不会委托 stdio MCP。

代码节点使用受限 AST 表达式：常量、JSON 变量、索引、比较、条件、基础算术及 len/min/max/sum/str/int/float/bool/list/dict/sorted/fail；禁止属性访问、任意调用、幂、推导式，结果最多 16384 项/字符，数值最多 256 bit。retry 为 0—10 次。模型必须启用，API 地址和密钥必须同时配置；密钥仅随内部执行请求传递。

Memory 抽取使用公开 camelCase 请求（兼容原 snake_case），可选 model 只引用注册模型；llm_config 从浏览器传入会被拒绝。该接口执行用户分钟、每日额度和模型限流。

Chat 的 `max_tokens` 只作用于当前请求的每轮模型调用，不改变共享客户端。Chat/RAG 每个 provider 轮次发送一帧 usage，未采集的字段保留 null。RAG 评测会累计完整帧，任一轮用量不完整时该用例总量为 null。调用日志 promptTokens/completionTokens/totalTokens/cost 及消息 tokenCount 可空。成本汇总的 unknownCalls 表示用量未采集调用数，汇总仅包含已知部分。

既有数据库按版本依次应用 000015_nullable_llm_usage 和 000016_conversation_reply_link，详见[迁移说明](../ai-workspace-backend/migrations/README.md)。

## 执行与索引约束

审批只允许由可靠运行的顶层节点处理。同步执行预检整张图，retry 内禁用 approval 和 wait。Agent SSE 的缺失 usage 以 null 表达，错误帧不包含 provider 异常详情。

Supervisor 可解析普通 JSON 和 Markdown 代码块内的 JSON。路由仍限于 Gateway 提供的成员，每次协调与执行都计入步骤预算。

启用 OCR 时，`deepseek-ai/DeepSeek-OCR` 使用 `Free OCR.` 指令提取图片文字，避免通用提示词导致街景照片返回空文本。路牌箭头等方向信息需对照原图核实。

空切片在清理索引前失败。Meilisearch 的 id 是 kb_id、NUL 分隔符和原 chunk_id 的 SHA-256 十六进制摘要，业务 chunk_id 保持不变。历史缺失关键词索引的活动文档可经 Gateway 重新构建，可能产生 OCR 和 Embedding 费用。Chroma 优先分批取 top_k 并检查实际命中版本，未发布版本挤占旧版候选时按有效 ID 补查。

Chroma 只从当前有效版本的命中读取实体和关系。RRF 融合相同切片时从另一路补齐缺失字段。Meilisearch 请求使用 `MEILISEARCH_TIMEOUT`。删除整库、文档或文档版本时同步尝试清理 Neo4j 索引，可选图索引清理失败会记录警告。

使用 SiliconFlow 官方域名时，Embedding 客户端直接提交文本并请求浮点向量，无需下载 OpenAI 分词表。文档切片和查询文本需符合所选模型的长度限制。
