# Gateway 镜像构建代理

Gateway Dockerfile 支持构建参数 `GOPROXY`，默认 `https://proxy.golang.org,direct`。默认代理下载失败时，可从仓库根目录使用本机已验证的代理重建：

```powershell
docker compose -p aiworkspace -f docker-compose.app.yml -f docker-compose.infra.yml build --build-arg GOPROXY=https://goproxy.cn,direct backend
```

该参数仅用于构建阶段。保留 go.sum 校验与 Go 默认校验服务，不改变应用运行配置。
