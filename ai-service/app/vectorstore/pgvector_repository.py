"""PostgreSQL 18 + pgvector 1.0.0 async vector repository.

Uses psycopg 3 + psycopg_pool.AsyncConnectionPool + pgvector.psycopg directly
(no SQLAlchemy, asyncpg, or langchain-postgres). Every pooled connection
registers the pgvector type adapter via ``register_vector_async``.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import logging
import math
from typing import Any
from urllib.parse import urlsplit

import numpy as np

from app.config.settings import Settings, settings
from app.models.memory import MemoryReference
from app.models.rag import SourceDocument

logger = logging.getLogger("ai-service")


def _normalize_vector(values: list[float] | tuple[float, ...] | np.ndarray) -> np.ndarray:
    """Validate and convert an embedding vector to a 1-D finite float32 numpy array."""
    arr = np.asarray(values, dtype=np.float32)
    if arr.ndim != 1 or arr.size == 0:
        raise ValueError("embedding vector must be a non-empty 1-D sequence")
    if not np.all(np.isfinite(arr)):
        raise ValueError("embedding vector contains non-finite values (NaN/Inf)")
    if not np.any(arr):
        raise ValueError("cosine embedding must have nonzero norm")
    return arr


def resolve_embedding_provider(current_settings: Settings = settings) -> str:
    """Derive a stable provider identifier from the resolved embedding API base."""
    base = current_settings.resolved_embedding_api_base.strip()
    if not base:
        return "default"
    endpoint = urlsplit(base)
    host = endpoint.hostname
    if not host:
        raise ValueError("embedding API base must have a hostname")
    path = endpoint.path.rstrip("/")
    # Preserve existing IDs for the canonical HTTPS /v1 deployment.
    if endpoint.scheme == "https" and endpoint.port in (None, 443) and path == "/v1" and not endpoint.query:
        return host
    deployment = json.dumps([endpoint.scheme, host, endpoint.port, path, endpoint.query])
    return f"{host}-{hashlib.sha256(deployment.encode()).hexdigest()}"


def resolve_embedding_space_id(
    dimensions: int,
    *,
    current_settings: Settings = settings,
    provider: str | None = None,
    model: str | None = None,
    model_revision: str = "",
    preprocessing_version: str | None = None,
) -> str:
    """Build a canonical embedding space ID to prevent mixing incompatible vectors."""
    if current_settings.pgvector_space_id.strip():
        return current_settings.pgvector_space_id.strip()
    resolved_provider = (provider or resolve_embedding_provider(current_settings)).strip().lower()
    resolved_model = (model or current_settings.embedding_model).strip()
    resolved_preproc = (preprocessing_version or current_settings.pgvector_preprocessing_version).strip() or "v1"
    rev_part = f"@{model_revision.strip()}" if model_revision.strip() else ""
    return f"{resolved_provider}:{resolved_model}{rev_part}:d{int(dimensions)}:{resolved_preproc}"


@dataclass(slots=True)
class ChunkRecord:
    """Chunk payload persisted into ``vector_store.kb_chunks``."""

    chunk_index: int
    chunk_id: str
    content: str
    embedding: list[float]
    metadata: dict[str, Any]


def _parse_entities(value: Any) -> list[str]:
    if not value:
        return []
    if isinstance(value, list):
        return [str(item) for item in value if str(item).strip()]
    return [item.strip() for item in str(value).split(",") if item.strip()]


def _parse_relations(value: Any) -> list[dict[str, Any]]:
    if not value:
        return []
    if isinstance(value, list):
        return [dict(item) for item in value if isinstance(item, dict)]
    return []


def _meta_dict(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            return {}
    return {}


class PgVectorRepository:
    """Async repository for KB chunks and Memory vectors backed by pgvector."""

    def __init__(
        self,
        dsn: str,
        *,
        min_size: int = 2,
        max_size: int = 8,
        pool_timeout: float = 10.0,
    ) -> None:
        self._dsn = dsn
        self._min_size = max(1, min_size)
        self._max_size = max(self._min_size, max_size)
        self._pool_timeout = pool_timeout
        self._pool: Any = None

    @property
    def is_open(self) -> bool:
        return self._pool is not None

    async def open(self) -> None:
        if self._pool is not None:
            return
        if not self._dsn.strip():
            raise ValueError("PGVECTOR_DSN is required for pgvector")
        from pgvector.psycopg import register_vector_async
        from psycopg_pool import AsyncConnectionPool

        async def _configure_connection(conn) -> None:
            await register_vector_async(conn)
            if not conn.autocommit:
                await conn.commit()

        pool = AsyncConnectionPool(
            conninfo=self._dsn,
            min_size=self._min_size,
            max_size=self._max_size,
            timeout=self._pool_timeout,
            open=False,
            configure=_configure_connection,
        )
        await pool.open(wait=True, timeout=self._pool_timeout)
        self._pool = pool

    async def close(self) -> None:
        if self._pool is not None:
            pool = self._pool
            self._pool = None
            await pool.close()

    def _require_pool(self) -> Any:
        if self._pool is None:
            raise RuntimeError("PgVectorRepository pool is not open")
        return self._pool

    async def ping(self) -> bool:
        """Verify vector tables and runtime grants."""
        pool = self._require_pool()
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute("""
                    SELECT bool_and(
                        has_table_privilege(tbl, 'SELECT')
                        AND has_table_privilege(tbl, 'INSERT')
                        AND (tbl = 'vector_store.embedding_spaces'
                             OR (has_table_privilege(tbl, 'UPDATE')
                                 AND has_table_privilege(tbl, 'DELETE')))
                    )
                    FROM unnest(ARRAY['vector_store.embedding_spaces',
                                      'vector_store.kb_chunks',
                                      'vector_store.memory_vectors',
                                      'vector_store.memory_revisions']) AS t(tbl)
                """)
                row = await cur.fetchone()
                return row is not None and row[0] == 1

    async def _ensure_embedding_space(
        self,
        cur: Any,
        *,
        space_id: str,
        provider: str,
        model: str,
        dimensions: int,
        model_revision: str = "",
        distance_metric: str = "cosine",
        normalization: str = "none",
        preprocessing_version: str = "v1",
    ) -> None:
        await cur.execute(
            """
            INSERT INTO vector_store.embedding_spaces (
                space_id, provider, model, model_revision, dimensions,
                distance_metric, normalization, preprocessing_version
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (space_id) DO NOTHING
            """,
            (
                space_id,
                provider,
                model,
                model_revision,
                dimensions,
                distance_metric,
                normalization,
                preprocessing_version,
            ),
        )
        await self._check_space(cur, space_id, dimensions, provider, model, model_revision,
                                distance_metric, normalization, preprocessing_version)

    async def _check_space(self, cur, space_id, dimensions, provider, model,
                           revision, metric, normalization, preprocessing):
        await cur.execute(
            """SELECT dimensions, provider, model, model_revision, distance_metric,
                      normalization, preprocessing_version
               FROM vector_store.embedding_spaces WHERE space_id = %s""", (space_id,))
        row = await cur.fetchone()
        if row is None:
            logger.warning("Embedding space %s has not been indexed", space_id)
            return False
        if row != (dimensions, provider, model, revision, metric, normalization, preprocessing):
            raise ValueError(f"incompatible embedding space {space_id!r}")
        return True

    async def upsert_chunks(
        self,
        *,
        space_id: str,
        provider: str,
        model: str,
        kb_id: str,
        document_id: str,
        content_version: int,
        operation_id: str,
        fencing_token: int,
        chunks: list[ChunkRecord],
        model_revision: str = "",
        normalization: str = "none",
        preprocessing_version: str = "v1",
    ) -> int:
        """Idempotently upsert document version chunks with monotonic fencing_token guard."""
        if not chunks:
            return 0
        normalized = [_normalize_vector(chunk.embedding) for chunk in chunks]
        dimensions = int(normalized[0].size)
        for vec in normalized[1:]:
            if int(vec.size) != dimensions:
                raise ValueError("all chunk embeddings in a batch must share the same dimension")

        pool = self._require_pool()
        updated = 0
        async with pool.connection() as conn:
            async with conn.transaction():
                async with conn.cursor() as cur:
                    await self._ensure_embedding_space(
                        cur,
                        space_id=space_id,
                        provider=provider,
                        model=model,
                        dimensions=dimensions,
                        model_revision=model_revision,
                        normalization=normalization,
                        preprocessing_version=preprocessing_version,
                    )
                    # Serialize all batches for a document version, including unseen tail indices.
                    key = (space_id, kb_id, document_id, content_version)
                    await cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
                                      (json.dumps(key),))
                    await cur.execute("""
                        SELECT max(fencing_token) FROM vector_store.kb_chunks
                        WHERE space_id=%s AND kb_id=%s AND document_id=%s AND content_version=%s
                    """, key)
                    highest = (await cur.fetchone())[0]
                    if highest is not None and highest > fencing_token:
                        return 0
                    if highest is not None and highest < fencing_token:
                        await cur.execute("""
                            DELETE FROM vector_store.kb_chunks
                            WHERE space_id=%s AND kb_id=%s AND document_id=%s AND content_version=%s
                              AND fencing_token < %s
                        """, (*key, fencing_token))
                    for chunk, vec in zip(chunks, normalized, strict=True):
                        await cur.execute(
                            """
                            INSERT INTO vector_store.kb_chunks (
                                space_id, kb_id, document_id, content_version, chunk_index,
                                chunk_id, operation_id, fencing_token, content, embedding,
                                metadata, created_at, updated_at
                            )
                            VALUES (
                                %s, %s, %s, %s, %s,
                                %s, %s, %s, %s, %s,
                                %s::jsonb, NOW(), NOW()
                            )
                            ON CONFLICT (space_id, kb_id, document_id, content_version, chunk_index)
                            DO UPDATE SET
                                chunk_id = EXCLUDED.chunk_id,
                                operation_id = EXCLUDED.operation_id,
                                fencing_token = EXCLUDED.fencing_token,
                                content = EXCLUDED.content,
                                embedding = EXCLUDED.embedding,
                                metadata = EXCLUDED.metadata,
                                updated_at = NOW()
                            WHERE vector_store.kb_chunks.fencing_token <= EXCLUDED.fencing_token
                            """,
                            (
                                space_id,
                                kb_id,
                                document_id,
                                content_version,
                                chunk.chunk_index,
                                chunk.chunk_id,
                                operation_id,
                                fencing_token,
                                chunk.content,
                                vec,
                                json.dumps(chunk.metadata, ensure_ascii=False),
                            ),
                        )
                        updated += cur.rowcount or 0
        return updated

    async def query_active_versions(
        self,
        kb_id: str,
        query_embedding: list[float],
        active_versions: dict[str, int],
        top_k: int,
        *,
        space_id: str | None = None,
        current_settings: Settings | None = None,
    ) -> list[SourceDocument]:
        """Query only Gateway-authorized (document_id, content_version) chunks by cosine similarity."""
        if not active_versions or top_k <= 0:
            return []
        query_vec = _normalize_vector(query_embedding)
        dimensions = int(query_vec.size)
        doc_ids = [str(doc_id) for doc_id in active_versions.keys()]
        versions = [int(ver) for ver in active_versions.values()]

        conditions = [
            "c.kb_id = %s",
            "vector_dims(c.embedding) = %s",
        ]
        params: list[Any] = [query_vec, doc_ids, versions, kb_id, dimensions]
        if space_id:
            conditions.append("c.space_id = %s")
            params.append(space_id)
        params.extend([query_vec, int(top_k)])

        sql = f"""
            SELECT
                c.document_id,
                c.chunk_id,
                c.content,
                c.metadata,
                (c.embedding <=> %s) AS cosine_distance
            FROM vector_store.kb_chunks AS c
            JOIN unnest(%s::text[], %s::int[]) AS active(document_id, content_version)
              ON c.document_id = active.document_id
             AND c.content_version = active.content_version
            WHERE {" AND ".join(conditions)}
            ORDER BY c.embedding::vector({dimensions}) <=> %s ASC
            LIMIT %s
        """

        pool = self._require_pool()
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                if current_settings and space_id and not await self._check_space(
                    cur, space_id, dimensions, resolve_embedding_provider(current_settings),
                    current_settings.embedding_model, "", "cosine", "none",
                    current_settings.pgvector_preprocessing_version,
                ):
                    return []
                # A generic prepared plan cannot prove a space-specific partial predicate.
                await cur.execute(sql, tuple(params), prepare=False)
                rows = await cur.fetchall()

        sources: list[SourceDocument] = []
        for document_id, chunk_id, content, raw_meta, cosine_distance in rows:
            meta = _meta_dict(raw_meta)
            distance = float(cosine_distance) if cosine_distance is not None else 1.0
            if not math.isfinite(distance):
                continue
            sources.append(
                SourceDocument(
                    document_id=str(document_id),
                    file_name=str(meta.get("file_name") or ""),
                    content=str(content),
                    score=round(1.0 - distance, 4),
                    chunk_id=str(chunk_id or meta.get("chunk_id") or ""),
                    page_no=meta.get("page_no"),
                    sheet_name=meta.get("sheet_name"),
                    section_title=meta.get("section_title"),
                    start_offset=meta.get("start_offset"),
                    end_offset=meta.get("end_offset"),
                    token_count=meta.get("token_count"),
                    quote=meta.get("quote"),
                    source_kind=str(meta.get("source_kind") or "text"),
                    entities=_parse_entities(meta.get("entities")),
                    relations=_parse_relations(meta.get("relations")),
                )
            )
        return sources

    async def delete_document(self, kb_id: str, document_id: str) -> int:
        pool = self._require_pool()
        async with pool.connection() as conn:
            async with conn.transaction():
                async with conn.cursor() as cur:
                    await cur.execute(
                        "DELETE FROM vector_store.kb_chunks WHERE kb_id = %s AND document_id = %s",
                        (kb_id, document_id),
                    )
                    return cur.rowcount or 0

    async def delete_document_version(
        self,
        kb_id: str,
        document_id: str,
        content_version: int,
    ) -> int:
        pool = self._require_pool()
        async with pool.connection() as conn:
            async with conn.transaction():
                async with conn.cursor() as cur:
                    await cur.execute(
                        """
                        DELETE FROM vector_store.kb_chunks
                        WHERE kb_id = %s AND document_id = %s AND content_version = %s
                        """,
                        (kb_id, document_id, int(content_version)),
                    )
                    return cur.rowcount or 0

    async def delete_knowledge_base(self, kb_id: str) -> int:
        pool = self._require_pool()
        async with pool.connection() as conn:
            async with conn.transaction():
                async with conn.cursor() as cur:
                    await cur.execute(
                        "DELETE FROM vector_store.kb_chunks WHERE kb_id = %s",
                        (kb_id,),
                    )
                    return cur.rowcount or 0

    async def upsert_memory(
        self,
        *,
        space_id: str,
        provider: str,
        model: str,
        memory_id: int,
        user_id: int,
        scope_type: str,
        scope_id: int,
        memory_type: str,
        status: int,
        title: str,
        content: str,
        embedding: list[float],
        metadata: dict[str, Any] | None = None,
        model_revision: str = "",
        normalization: str = "none",
        preprocessing_version: str = "v1",
        revision: int = 1,
    ) -> bool:
        vec = _normalize_vector(embedding)
        dimensions = int(vec.size)
        rev = int(revision)
        pool = self._require_pool()
        async with pool.connection() as conn:
            async with conn.transaction():
                async with conn.cursor() as cur:
                    await cur.execute(
                        """
                        INSERT INTO vector_store.memory_revisions (
                            user_id, memory_id, revision, deleted, updated_at
                        )
                        VALUES (%s, %s, %s, FALSE, NOW())
                        ON CONFLICT (user_id, memory_id) DO NOTHING
                        """,
                        (int(user_id), int(memory_id), rev),
                    )
                    await cur.execute(
                        """
                        SELECT revision, deleted
                        FROM vector_store.memory_revisions
                        WHERE user_id = %s AND memory_id = %s
                        FOR UPDATE
                        """,
                        (int(user_id), int(memory_id)),
                    )
                    state = await cur.fetchone()
                    if state is not None:
                        current_rev, current_deleted = int(state[0]), bool(state[1])
                        if current_rev > rev or (current_rev == rev and current_deleted):
                            return False
                    await cur.execute(
                        """
                        UPDATE vector_store.memory_revisions
                        SET revision = %s, deleted = FALSE, updated_at = NOW()
                        WHERE user_id = %s AND memory_id = %s
                        """,
                        (rev, int(user_id), int(memory_id)),
                    )
                    await self._ensure_embedding_space(
                        cur,
                        space_id=space_id,
                        provider=provider,
                        model=model,
                        dimensions=dimensions,
                        model_revision=model_revision,
                        normalization=normalization,
                        preprocessing_version=preprocessing_version,
                    )
                    await cur.execute(
                        """
                        INSERT INTO vector_store.memory_vectors (
                            space_id, memory_id, user_id, scope_type, scope_id,
                            memory_type, status, title, content, embedding, metadata,
                            revision, updated_at
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, NOW())
                        ON CONFLICT (space_id, memory_id)
                        DO UPDATE SET
                            user_id = EXCLUDED.user_id,
                            scope_type = EXCLUDED.scope_type,
                            scope_id = EXCLUDED.scope_id,
                            memory_type = EXCLUDED.memory_type,
                            status = EXCLUDED.status,
                            title = EXCLUDED.title,
                            content = EXCLUDED.content,
                            embedding = EXCLUDED.embedding,
                            metadata = EXCLUDED.metadata,
                            revision = EXCLUDED.revision,
                            updated_at = NOW()
                        WHERE vector_store.memory_vectors.revision <= EXCLUDED.revision
                        """,
                        (
                            space_id,
                            int(memory_id),
                            int(user_id),
                            scope_type,
                            int(scope_id or 0),
                            memory_type,
                            int(status),
                            title or "",
                            content,
                            vec,
                            json.dumps(metadata or {}, ensure_ascii=False),
                            rev,
                        ),
                    )
                    await cur.execute(
                        """
                        DELETE FROM vector_store.memory_vectors
                        WHERE user_id = %s AND memory_id = %s
                          AND space_id <> %s AND revision < %s
                        """,
                        (int(user_id), int(memory_id), space_id, rev),
                    )
                    return True

    async def search_memory(
        self,
        *,
        user_id: int,
        query_embedding: list[float],
        top_k: int,
        status: int = 1,
        scope_type: str | None = None,
        scope_id: int | None = None,
        memory_type: str | None = None,
        include_global: bool = False,
        space_id: str | None = None,
        current_settings: Settings | None = None,
    ) -> list[MemoryReference]:
        """Search memories strictly scoped to user_id, status, scope, and optional type."""
        if top_k <= 0:
            return []
        query_vec = _normalize_vector(query_embedding)
        dimensions = int(query_vec.size)

        clauses = ["user_id = %s", "status = %s", "vector_dims(embedding) = %s"]
        params: list[Any] = [query_vec, int(user_id), int(status), dimensions]
        if space_id:
            clauses.append("space_id = %s")
            params.append(space_id)

        scope_clauses: list[str] = []
        scope_params: list[Any] = []
        if scope_type:
            scope_clauses.append("scope_type = %s")
            scope_params.append(scope_type)
        if scope_id:
            scope_clauses.append("scope_id = %s")
            scope_params.append(int(scope_id))

        if scope_clauses and include_global:
            inner = " AND ".join(scope_clauses)
            clauses.append(f"(scope_type = 'global' OR ({inner}))")
            params.extend(scope_params)
        elif scope_clauses:
            clauses.extend(scope_clauses)
            params.extend(scope_params)

        if memory_type:
            clauses.append("memory_type = %s")
            params.append(memory_type)

        params.extend([query_vec, int(top_k)])
        sql = f"""
            SELECT
                memory_id,
                memory_type,
                scope_type,
                scope_id,
                title,
                content,
                (embedding <=> %s) AS cosine_distance
            FROM vector_store.memory_vectors
            WHERE {" AND ".join(clauses)}
            ORDER BY embedding::vector({dimensions}) <=> %s ASC
            LIMIT %s
        """

        pool = self._require_pool()
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                if current_settings and space_id and not await self._check_space(
                    cur, space_id, dimensions, resolve_embedding_provider(current_settings),
                    current_settings.embedding_model, "", "cosine", "none",
                    current_settings.pgvector_preprocessing_version,
                ):
                    return []
                # A generic prepared plan cannot prove a space-specific partial predicate.
                await cur.execute(sql, tuple(params), prepare=False)
                rows = await cur.fetchall()

        memories: list[MemoryReference] = []
        for memory_id, mem_type, mem_scope_type, mem_scope_id, title, content, cosine_distance in rows:
            distance = float(cosine_distance) if cosine_distance is not None else 1.0
            if not math.isfinite(distance):
                continue
            memories.append(
                MemoryReference(
                    memory_id=int(memory_id),
                    memory_type=str(mem_type or "preference"),
                    scope_type=str(mem_scope_type or "global"),
                    scope_id=int(mem_scope_id or 0),
                    title=str(title or ""),
                    content=str(content),
                    score=max(0.0, 1.0 - distance),
                )
            )
        return memories

    async def delete_memory(
        self,
        memory_id: int,
        *,
        user_id: int | None = None,
        space_id: str | None = None,
        revision: int | None = None,
    ) -> int:
        clauses = ["memory_id = %s"]
        params: list[Any] = [int(memory_id)]
        if user_id is not None:
            clauses.append("user_id = %s")
            params.append(int(user_id))
        if space_id:
            clauses.append("space_id = %s")
            params.append(space_id)
        pool = self._require_pool()
        async with pool.connection() as conn:
            async with conn.transaction():
                async with conn.cursor() as cur:
                    if user_id is not None and revision is not None:
                        rev = int(revision)
                        await cur.execute(
                            """
                            INSERT INTO vector_store.memory_revisions (
                                user_id, memory_id, revision, deleted, updated_at
                            )
                            VALUES (%s, %s, %s, TRUE, NOW())
                            ON CONFLICT (user_id, memory_id) DO NOTHING
                            """,
                            (int(user_id), int(memory_id), rev),
                        )
                        await cur.execute(
                            """
                            SELECT revision
                            FROM vector_store.memory_revisions
                            WHERE user_id = %s AND memory_id = %s
                            FOR UPDATE
                            """,
                            (int(user_id), int(memory_id)),
                        )
                        state = await cur.fetchone()
                        if state is not None and int(state[0]) > rev:
                            return 0
                        await cur.execute(
                            """
                            UPDATE vector_store.memory_revisions
                            SET revision = %s, deleted = TRUE, updated_at = NOW()
                            WHERE user_id = %s AND memory_id = %s
                            """,
                            (rev, int(user_id), int(memory_id)),
                        )
                    await cur.execute(
                        f"DELETE FROM vector_store.memory_vectors WHERE {' AND '.join(clauses)}",
                        tuple(params),
                    )
                    return cur.rowcount or 0


_global_repo: PgVectorRepository | None = None


def get_pgvector_repository(current_settings: Settings = settings) -> PgVectorRepository:
    """Return the process-wide PgVectorRepository instance."""
    global _global_repo
    dsn = current_settings.pgvector_dsn
    if current_settings.pgvector_password:
        from psycopg.conninfo import make_conninfo
        dsn = make_conninfo(dsn, password=current_settings.pgvector_password)
    if _global_repo is None or _global_repo._dsn != dsn:
        _global_repo = PgVectorRepository(
            dsn,
            min_size=current_settings.pgvector_pool_min_size,
            max_size=current_settings.pgvector_pool_max_size,
        )
    return _global_repo


async def open_pgvector_pool(current_settings: Settings = settings) -> PgVectorRepository | None:
    """Open the global pgvector pool when PGVECTOR_DSN is configured."""
    if not current_settings.pgvector_dsn.strip():
        logger.warning("PGVECTOR_DSN is not configured; skipping pgvector pool startup")
        return None
    repo = get_pgvector_repository(current_settings)
    await repo.open()
    return repo


async def close_pgvector_pool() -> None:
    """Close the global pgvector pool on application shutdown."""
    global _global_repo
    if _global_repo is not None:
        repo = _global_repo
        _global_repo = None
        await repo.close()
