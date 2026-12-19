# FastAPI AI 服务：多阶段构建，固定 Python 3.14.11-slim-trixie 与 uv 0.14.0 digest
# 运行时不携带 uv，直接调用已冻结安装的 /app/.venv/bin/python 并以非 root 用户运行
FROM ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f AS uv_bin

FROM python:3.14.11-slim-trixie@sha256:f3d1b3b11fed1a3d1fc88077167677b3114ae18b002b46649edb6ea67b7a756f AS builder
COPY --from=uv_bin /uv /bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PYTHON=/usr/local/bin/python3.14

# 先装依赖层（仅清单变化时才重建）
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-install-project --no-dev
COPY . .
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev

FROM python:3.14.11-slim-trixie@sha256:f3d1b3b11fed1a3d1fc88077167677b3114ae18b002b46649edb6ea67b7a756f AS runtime
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --home-dir /app --no-create-home --shell /usr/sbin/nologin app
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/app/.venv/bin:$PATH" \
    TMPDIR=/tmp
COPY --from=builder --chown=app:app /app/.venv /app/.venv
COPY --from=builder --chown=app:app /app/app /app/app
COPY --from=builder --chown=app:app /app/main.py /app/main.py
USER app
EXPOSE 8001
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD ["/app/.venv/bin/python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health/live', timeout=2)"]
# 配置由 compose env_file / environment 注入（pydantic BaseSettings 读取环境变量）
CMD ["/app/.venv/bin/python", "main.py"]
