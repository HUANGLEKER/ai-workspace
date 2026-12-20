# Go 后端多阶段构建：固定基础镜像 digest、BuildKit 缓存与非 root 运行时
FROM golang:1.27.5-alpine3.24@sha256:73ccbb50bd7aee45389a12248d61e76f144a841429551fd6208201b535b09868 AS build
WORKDIR /src
# 先拷贝依赖清单以复用模块下载缓存层
COPY go.mod go.sum ./
ARG GOPROXY=https://proxy.golang.org,direct
RUN --mount=type=cache,target=/go/pkg/mod \
    GOPROXY="$GOPROXY" go mod download
COPY . .
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/server ./cmd/server

FROM alpine:3.24.4@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf
# ca-certificates：出站 HTTPS（LLM 提供方）；tzdata：日志时区；wget：healthcheck 与 mTLS ready 探测
RUN apk upgrade --no-cache \
    && apk add --no-cache ca-certificates tzdata wget \
    && addgroup -S -g 10001 app \
    && adduser -S -D -H -u 10001 -G app app
WORKDIR /app
COPY --from=build --chown=app:app /out/server ./server
# 默认配置（本机开发用）；容器编排时由 compose 挂载 config.docker.yaml 覆盖
COPY --chown=app:app config.yaml ./config.yaml
RUN mkdir -p /app/logs && chown -R app:app /app/logs
USER app
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD wget -Y off -q -O /dev/null http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["./server", "-config", "config.yaml"]
