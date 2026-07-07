# Sprint 14 Enterprise OCR / Graph RAG Upgrade

Date: 2026-07-07

## Goal

Complete the enterprise-grade OCR and graph database path for Sprint 14 without making heavy dependencies mandatory for the default local stack.

## Scope

- Add an optional OCR provider layer for scanned PDFs and images.
- Add an optional Neo4j graph store and graph retrieval path.
- Keep MySQL `kb_entity` / `kb_relation` as the durable metadata source managed by Go.
- Keep OCR, Neo4j, and Graph RAG disabled by default and fail-open when unavailable.
- Sync upload allowlists and documentation.

## Implementation

- `ai-service/app/ocr/` adds OCR block normalization and `source_kind=ocr` loaded segments.
- `ai-service/app/graphstore/` adds Neo4j best-effort upsert and graph source mapping.
- `ai-service/app/embedding/service.py` appends OCR segments and syncs graph facts after embedding.
- `ai-service/app/rag/graph.py` adds a parallel graph recall node.
- `docker-compose.infra.yml` adds Neo4j under the `graph` profile.
- Backend/frontend upload allowlists now include OCR image formats.

## Verification

- `python -m unittest tests.test_enterprise_rag`

Additional repo-wide verification should run before commit:

- `go test ./...`
- `go vet ./...`
- `pnpm run openapi:check`
- `pnpm exec vue-tsc --noEmit`
- `pnpm test`
- `pnpm build`
