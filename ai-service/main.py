"""FastAPI AI 服务入口。

负责装配 FastAPI 应用：注册 CORS 中间件、挂载所有业务路由、设置全局异常处理，
并暴露健康检查端点。该服务由 Go 网关通过 HTTPS/mTLS 内部调用，
统一处理所有 LLM 相关交互（Chat / RAG / Embedding / Agent / Workflow）。
"""
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app import health
from app.api.router import api_router
from app.config.settings import settings
from app.observability import REQUEST_ID_HEADER, request_id_var, setup_logging
from app.tracing import setup_tracing

setup_logging()

logger = logging.getLogger("ai-service")

@asynccontextmanager
async def lifespan(_app: FastAPI):
    from app.vectorstore.pgvector_repository import close_pgvector_pool, open_pgvector_pool

    await open_pgvector_pool(settings)
    try:
        yield
    finally:
        await close_pgvector_pool()


app = FastAPI(
    title="AI Workspace Service",
    description="FastAPI AI Service — Chat / RAG / Embedding / Agent / Workflow",
    version="1.0.0",
    lifespan=lifespan,
)

# 分布式链路追踪（OpenTelemetry）：续接 Go 网关透传的 traceparent，串联全链路。
# 未配置 tracing_endpoint 时为 no-op。
setup_tracing(app)

# 请求 ID 贯穿（P2-1）：取 Go 后端透传的 X-Request-ID 存入 contextvar，
# 本请求内所有日志自动携带 rid；响应头回显便于排障
@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    rid = request.headers.get(REQUEST_ID_HEADER, "-")
    token = request_id_var.set(rid)
    try:
        response = await call_next(request)
    finally:
        request_id_var.reset(token)
    response.headers[REQUEST_ID_HEADER] = rid
    return response


# 注册 CORS 中间件
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    # 携带凭证（credentials）不能与通配符 origin 组合（浏览器会拒绝），
    # 且本服务通过请求头而非 Cookie 鉴权，故关闭凭证。
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 挂载聚合路由（Chat / Embedding / RAG / Agent / Workflow）
app.include_router(api_router)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """请求体校验失败处理：记录日志并返回 422 与详细错误。"""
    logger.error("Validation error on %s %s: %s", request.method, request.url.path, exc.errors())
    return JSONResponse(status_code=422, content={"detail": exc.errors()})


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """全局兜底异常处理：记录堆栈并以统一包装格式返回 500。"""
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"code": 500, "message": str(exc), "data": None},
    )


@app.get("/health/live", tags=["Health"])
async def live_health():
    return {"code": 200, "message": "ok"}


@app.get("/health/ready", tags=["Health"])
async def ready_health():
    ready, reason = await health.runtime_ready_async()
    if not ready:
        logger.warning("Runtime readiness check failed: %s", reason)
        return JSONResponse(
            status_code=503,
            content={"code": 503, "message": "runtime is not ready"},
        )
    return {"code": 200, "message": "ready"}


if __name__ == "__main__":
    # 以 uvicorn 运行；开发环境（app_debug=True）开启自动重载
    import uvicorn
    uvicorn.run("main:app", host=settings.app_host, port=settings.app_port, reload=settings.app_debug)
