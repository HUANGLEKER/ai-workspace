# AI Runtime 使用与维护

[项目目录](../docs/README.md) · [编码约束](AGENTS.md)

Python/FastAPI 承担模型、解析、检索、Memory、Agent/Team、Workflow 和评测执行，不直接访问 MySQL。路由入口为 [app/api/router.py](app/api/router.py)，请求/响应在 [app/models](app/models/)，模型与用量逻辑在 [app/llm](app/llm/)。

## 配置与启动

Python 3.13+，依赖由 [pyproject.toml](pyproject.toml) 与 uv.lock 冻结。仅在不存在时从 [.env.example](.env.example) 创建 `.env`，填写实际 LLM/Embedding 配置并核对 Redis、Chroma、MinIO 地址和凭据。Compose 使用服务名覆盖部分地址，但不会自动同步所有存储密钥。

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

CI 当前只执行 frozen 同步与导入冒烟，不运行完整 unittest，开发验收仍需显式执行测试。测试应 mock 外部模型/工具/存储，避免产生真实费用或写入用户数据。

索引失败先查 embedding 凭据与活动版本；TLS 失败查 [代理运维](../ai-runtime-proxy/README.md)；可选检索增强降级与主 LLM 失败分别处理，不吞掉主流程错误。
