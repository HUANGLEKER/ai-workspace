# Sprint 14 Enterprise RAG Implementation Plan

## Goal

Complete Sprint 14 as three sequential increments without another confirmation checkpoint:

1. 14A Precision Citations: persist and return page/sheet/offset/token metadata for RAG chunks, and expose citation fields in source panels.
2. 14B Table QA: make spreadsheet ingestion table-aware so RAG can answer sheet/table questions with structured chunks.
3. 14C Graph RAG: extract lightweight entities/relations during indexing and persist graph metadata for later graph-aware retrieval and UI surfacing.

## Current Baseline

- FastAPI embedding currently splits plain document text and writes only `document_id`, `file_name`, `chunk_index`, and `chunk_id` to ChromaDB/MeiliSearch.
- RAG source documents currently expose `document_id`, `file_name`, `content`, `score`, `chunk_id`, `rerank_score`, `cited`, and `source_type`.
- Go backend owns MySQL and async embedding orchestration. FastAPI must not read MySQL, so new chunk/entity metadata must be returned from `/embedding/build` and persisted by Go.
- Frontend source panel can already render sources; it needs richer source fields and compact citation display.

## Implementation Steps

### 14A Precision Citations

1. Add tests first.
   - FastAPI unit tests for segment loading, chunk metadata generation, and `SourceDocument` citation fields.
   - Go service test proving `/embedding/build` chunk metadata response is persisted and old success behavior remains intact.
2. FastAPI data model.
   - Add `ChunkMetadata`, `GraphEntity`, and `GraphRelation` response models under `app/models/embedding.py`.
   - Extend `SourceDocument` with `page_no`, `sheet_name`, `section_title`, `start_offset`, `end_offset`, `token_count`, `quote`, `entities`, and `relations`.
3. FastAPI indexing metadata.
   - Replace plain `list[str]` loading with `LoadedSegment` objects carrying source metadata.
   - Generate stable chunk metadata for every split chunk.
   - Store metadata in ChromaDB metadatas and MeiliSearch documents.
4. RAG recall.
   - Map ChromaDB and MeiliSearch metadata into `SourceDocument`.
   - Keep backward compatibility with existing indexes that do not have new fields.
5. Go persistence.
   - Add `kb_chunk_metadata` model and migration.
   - Update KB service FastAPI client path to use `PostForData` for `/embedding/build`, decode returned chunk metadata, and persist after successful indexing.
   - Update `ai-workspace/sql/init.sql`.
6. Frontend source panel.
   - Extend `RagSource` types.
   - Render citation labels such as `p.3`, `Sheet1`, and chunk offsets when present.

### 14B Table QA

1. Add tests first for spreadsheet/table segment loading.
2. Update FastAPI Excel loader to emit one table-aware segment per sheet/table with:
   - `source_kind = "table"`
   - `sheet_name`
   - column names and row count metadata
   - markdown-style table text suitable for embedding and LLM context
3. Preserve existing `.xls/.xlsx` document whitelist behavior and fallback failure handling.
4. Surface table metadata through RAG sources and frontend labels.

### 14C Graph RAG

1. Add tests first for deterministic entity/relation extraction from chunk content.
2. Add lightweight graph extraction during indexing:
   - entity mentions from structured headings, table headers, and repeated capitalized/mixed-language terms
   - relations linking entities to `document_id`, `chunk_id`, and optionally table sheet names
3. Persist graph metadata:
   - Add `kb_entity` and `kb_relation` models and migrations.
   - Return graph metadata from `/embedding/build`; Go persists it after chunk metadata.
4. Include graph metadata in ChromaDB/MeiliSearch metadata and RAG sources for downstream graph-aware retrieval.

## Verification

Run the following before claiming completion:

- `go test ./...`
- `go vet ./...`
- `uv run python -m unittest discover tests`
- `pnpm exec vue-tsc --noEmit`
- `pnpm test`
- `pnpm build`

If the full suite is slow or blocked by environment issues, run the most targeted tests first and report exact blocked commands.
