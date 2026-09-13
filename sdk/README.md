# AI Workspace SDK

Sprint 16C uses OpenAPI as the SDK source of truth.

Generate clients from the repository root:

```bash
./scripts/generate-sdk.sh
```

Windows PowerShell:

```powershell
.\scripts\generate-sdk.ps1
```

Generated clients are written to `sdk/generated/typescript` and `sdk/generated/python`.

Conversation and evaluation contract updates (2026-09-13):

- Chat/RAG regeneration sends `regenerateMessageId` with `sessionId`. The server rewinds the target assistant turn and later history, and reuses the saved question once. A new send requires `content` (Chat) or `question` (RAG).
- SSE `message_ids` supplies persisted `userId` and `assistantId` before completion, including a persisted partial answer before an error. Clients must tolerate metadata frames. Delete uses the corresponding session/message DELETE path.
- Team results contain `status` and `errorMsg`; HTTP/business success alone does not imply execution success.
- Evaluation `summary`, `metrics` and `tokenUsage` remain JSON-encoded strings. Unknown usage is JSON null, and comparison `tokenDelta` is nullable. Judge usage is recorded separately. Never coerce missing usage to zero.
- Evaluation overrides are limited to `top_k`, `temperature`, `model`, `judge_model`, and `enable_web_search`. Target definitions, active index versions, tool configurations and provider credentials are resolved by the Gateway.
