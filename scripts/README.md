# 开发脚本

[文档目录](../docs/README.md) · [OpenAPI](../openapi/README.md) · [SDK](../sdk/README.md)

脚本均从仓库根目录运行。

| 脚本 | 输入与输出 | 说明 |
|---|---|---|
| [check-openapi-contract.mjs](check-openapi-contract.mjs) | 规范、两份 SDK 生成脚本；输出检查结果 | Node 22，检查既定契约子集和本地引用，不连接业务服务 |
| [generate-sdk.ps1](generate-sdk.ps1) | -Spec、-OutDir；默认 sdk/generated | Windows PowerShell，生成 TypeScript fetch 与 Python |
| [generate-sdk.sh](generate-sdk.sh) | 第 1 参数规范、第 2 参数输出目录 | Bash，set -euo pipefail；生成相同客户端 |

```powershell
node scripts/check-openapi-contract.mjs
.\scripts\generate-sdk.ps1 -Spec openapi/ai-workspace.v1.yaml -OutDir sdk/generated
```

生成依赖 npx、OpenAPI Generator CLI 所需 Java 环境及网络。当前脚本没有固定 generator 版本，记录实际工具版本和产物差异；不要宣称不同时间生成必然逐字一致。

PowerShell 脚本目前连续运行两次 npx，调用者需核对两种生成的实际退出状态和产物，不能只以最后一行成功判定全部生成通过。不要在已有人工修改产物上盲目覆盖。

修改脚本时同步两种平台入口、契约检查和 SDK README，保持默认规范路径一致。SDK 和契约脚本不应读取真实凭据或把运行日志写入仓库；Docker 验收脚本的隔离凭据使用与清理见下节。


2026-10 更新：新增 000015_nullable_llm_usage，保留已有数据并允许 llm_call_log 的 token/cost 与 chat_message、rag_message 的 token_count 为 NULL。部署前核对迁移版本、备份并显式升级；不要重跑 init.sql。down 将 NULL 转为零，会丢失“未采集”语义。公开日志与消息字段可空，成本汇总增加 unknownCalls；SDK/客户端必须保留 null，不能转成零。Memory 抽取禁止公共 llm_config，工作流嵌套资源与凭据只在内部执行请求传递。


## Docker 安全修复验收

合并回归还会创建临时签名端点，检查两种签名头、歧义拒绝、跨头去重和不同事件的运行 ID。Chat 重新生成后校验数据库中的问题关联与消息数，RAG 校验来源顺序和问题关联，成本汇总校验输入输出合计及兼容字段。临时端点和事件会随本轮用户一起清理。

`uv run --no-project --with playwright python scripts/docker-security-acceptance.py` 从仓库根目录执行，需要已有 `aiworkspace` 容器及本机 Edge。脚本只在内存读取容器 JWT 配置，创建两个隔离临时用户，通过 Web nginx 调用真实 Gateway/Runtime 与已配置模型，验证可靠工作流、权限、安全拦截、Chat/RAG SSE 顺序、用量与落库及浏览器桌面/移动页面。会产生少量真实模型调用费用。缺失用量显示测试使用临时 NULL 日志夹具，不冒充真实提供方返回；不会改动已有模型配置。`finally` 按本次创建的用户 ID 清理测试资源，审计记录保留。若进程被强制终止，需按该轮的 `review_` 用户核查遗留资源，禁止全库清理。页面截图保存在系统临时目录；调用记录测试使用默认本地日期范围，检查跨时区日期边界。脚本不验收上传、OCR、全站可访问性。
