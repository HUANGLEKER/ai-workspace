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

修改脚本时同步两种平台入口、契约检查和 SDK README，保持默认规范路径一致。脚本不应读取真实凭据或把运行日志写入仓库。
