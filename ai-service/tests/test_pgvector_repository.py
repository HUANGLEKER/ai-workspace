import asyncio
import math
import os
from pathlib import Path
import selectors
import sys
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

import numpy as np

from app.config.settings import Settings
from app.health import runtime_ready, runtime_ready_async
from app.models.memory import MemoryBuildRequest, MemoryDeleteRequest, MemorySearchRequest
from app.models.rag import SourceDocument
from app.vectorstore.pgvector_repository import (
    ChunkRecord,
    PgVectorRepository,
    _normalize_vector,
    resolve_embedding_space_id,
)


class PgVectorUnitTests(unittest.IsolatedAsyncioTestCase):
    def test_normalize_vector_rejects_invalid_values(self):
        with self.assertRaises(ValueError):
            _normalize_vector([])
        with self.assertRaises(ValueError):
            _normalize_vector([[1.0, 2.0]])
        with self.assertRaises(ValueError):
            _normalize_vector([0.1, float("nan")])
        with self.assertRaises(ValueError):
            _normalize_vector([0.1, float("inf")])
        arr = _normalize_vector([0.5, -0.5])
        self.assertEqual(arr.dtype, np.float32)
        self.assertEqual(arr.shape, (2,))

    def test_resolve_embedding_space_id_deterministic_and_overridable(self):
        s = Settings(
            embedding_api_base="https://api.siliconflow.cn/v1",
            embedding_model="BAAI/bge-m3",
            pgvector_space_id="",
            pgvector_preprocessing_version="v1",
        )
        self.assertEqual(
            resolve_embedding_space_id(1024, current_settings=s),
            "api.siliconflow.cn:BAAI/bge-m3:d1024:v1",
        )
        s_override = s.model_copy(update={"pgvector_space_id": "custom-space"})
        self.assertEqual(
            resolve_embedding_space_id(1024, current_settings=s_override),
            "custom-space",
        )

    def test_runtime_ready_requires_pgvector_dsn(self):
        base = dict(
            llm_api_key="real-key",
            llm_api_base="https://api.example.com/v1",
            embedding_model="BAAI/bge-m3",
            minio_endpoint="minio:9000",
        )
        pg_missing = Settings(**base, pgvector_dsn="")
        self.assertEqual(runtime_ready(pg_missing), (False, "pgvector_dsn"))

        pg_ok = Settings(**base, pgvector_dsn="postgresql://u:p@h/db")
        self.assertEqual(runtime_ready(pg_ok), (True, None))

    async def test_runtime_ready_async_pings_pgvector(self):
        pg_settings = Settings(
            llm_api_key="real-key",
            llm_api_base="https://api.example.com/v1",
            embedding_model="BAAI/bge-m3",
            minio_endpoint="minio:9000",
            pgvector_dsn="postgresql://u:p@h/db",
        )
        fake_repo = MagicMock()
        fake_repo.is_open = True
        fake_repo.ping = AsyncMock(return_value=True)
        with patch("app.vectorstore.pgvector_repository.get_pgvector_repository", return_value=fake_repo):
            self.assertEqual(await runtime_ready_async(pg_settings), (True, None))

        fake_repo.ping = AsyncMock(side_effect=RuntimeError("db down"))
        with patch("app.vectorstore.pgvector_repository.get_pgvector_repository", return_value=fake_repo):
            self.assertEqual(await runtime_ready_async(pg_settings), (False, "pgvector_unreachable"))

        fake_repo.is_open = False
        with patch("app.vectorstore.pgvector_repository.get_pgvector_repository", return_value=fake_repo):
            self.assertEqual(await runtime_ready_async(pg_settings), (False, "pgvector_pool_closed"))

    def _make_mock_repo(self, fetchall_rows=None, fetchone_row=None, rowcount=1):
        repo = PgVectorRepository("postgresql://u:p@h/db")
        cur = MagicMock()
        cur.execute = AsyncMock()
        cur.fetchall = AsyncMock(return_value=fetchall_rows or [])
        cur.fetchone = AsyncMock(return_value=fetchone_row)
        cur.rowcount = rowcount

        cur_cm = MagicMock()
        cur_cm.__aenter__ = AsyncMock(return_value=cur)
        cur_cm.__aexit__ = AsyncMock(return_value=False)

        tx_cm = MagicMock()
        tx_cm.__aenter__ = AsyncMock(return_value=None)
        tx_cm.__aexit__ = AsyncMock(return_value=False)

        conn = MagicMock()
        conn.cursor.return_value = cur_cm
        conn.transaction.return_value = tx_cm

        conn_cm = MagicMock()
        conn_cm.__aenter__ = AsyncMock(return_value=conn)
        conn_cm.__aexit__ = AsyncMock(return_value=False)

        pool = MagicMock()
        pool.connection.return_value = conn_cm
        repo._pool = pool
        return repo, cur

    async def test_query_active_versions_sql_and_metadata_preservation(self):
        repo, cur = self._make_mock_repo(
            fetchall_rows=[
                (
                    "doc-1",
                    "doc-1:2:0",
                    "hello ocr table",
                    {
                        "file_name": "report.pdf",
                        "page_no": 3,
                        "sheet_name": "Sheet1",
                        "section_title": "Summary",
                        "start_offset": 10,
                        "end_offset": 25,
                        "token_count": 4,
                        "quote": "hello ocr",
                        "source_kind": "ocr",
                        "entities": ["Alice"],
                        "relations": [{"source": "Alice", "target": "Bob", "relation_type": "knows"}],
                    },
                    0.123456,
                )
            ]
        )
        sources = await repo.query_active_versions(
            "kb-1",
            [1.0, 0.0],
            {"doc-1": 2, "doc-2": 5},
            top_k=4,
            space_id="s1",
        )
        sql, params = cur.execute.await_args.args
        self.assertIn("unnest(%s::text[], %s::int[])", sql)
        self.assertIn("ORDER BY c.embedding::vector(2) <=>", sql)
        self.assertIn("vector_dims(c.embedding) = %s", sql)
        self.assertIn("c.space_id = %s", sql)
        self.assertEqual(params[1], ["doc-1", "doc-2"])
        self.assertEqual(params[2], [2, 5])

        self.assertEqual(len(sources), 1)
        s = sources[0]
        self.assertEqual(s.score, round(1.0 - 0.123456, 4))
        self.assertEqual(s.page_no, 3)
        self.assertEqual(s.sheet_name, "Sheet1")
        self.assertEqual(s.start_offset, 10)
        self.assertEqual(s.end_offset, 25)
        self.assertEqual(s.quote, "hello ocr")
        self.assertEqual(s.source_kind, "ocr")
        self.assertEqual(s.entities, ["Alice"])
        self.assertEqual(s.relations, [{"source": "Alice", "target": "Bob", "relation_type": "knows"}])

    async def test_boundaries(self):
        from app.utils.sse import with_keepalive
        async def source():
            raise TimeoutError("upstream")
            yield ""
        with self.assertRaisesRegex(TimeoutError, "upstream"):
            await anext(with_keepalive(source()))
        with self.assertRaises(ValueError):
            _normalize_vector([0., 0.])
        a,b = [resolve_embedding_space_id(4, current_settings=Settings(
            pgvector_space_id="", embedding_api_base="https://example.org"+suffix))
            for suffix in ("/a", ":8443/b")]
        self.assertNotEqual(a,b)

    async def test_upsert_chunks_guards_fencing_token(self):
        repo, cur = self._make_mock_repo(fetchone_row=(2,"p","m","","cosine","none","v1"), rowcount=1)
        await repo.upsert_chunks(
            space_id="s1",
            provider="p",
            model="m",
            kb_id="kb1",
            document_id="doc1",
            content_version=2,
            operation_id="op-2",
            fencing_token=10,
            chunks=[
                ChunkRecord(
                    chunk_index=0,
                    chunk_id="doc1:2:0",
                    content="body",
                    embedding=[1.0, 0.0],
                    metadata={"file_name": "a.txt"},
                )
            ],
        )
        insert_sql = cur.execute.await_args_list[-1].args[0]
        self.assertIn("WHERE vector_store.kb_chunks.fencing_token <= EXCLUDED.fencing_token", insert_sql)

    async def test_search_memory_and_delete_memory_sql_guards(self):
        repo, cur = self._make_mock_repo(
            fetchall_rows=[(7, "preference", "global", 0, "lang", "中文", 1.2)]
        )
        res = await repo.search_memory(
            user_id=9,
            query_embedding=[1.0, 0.0],
            top_k=5,
            status=1,
            scope_type="chat",
            scope_id=12,
            memory_type="preference",
            include_global=True,
            space_id="s1",
        )
        sql, _params = cur.execute.await_args.args
        self.assertIn("user_id = %s", sql)
        self.assertIn("status = %s", sql)
        self.assertIn("(scope_type = 'global' OR (scope_type = %s AND scope_id = %s))", sql)
        self.assertIn("memory_type = %s", sql)
        self.assertEqual(res[0].score, 0.0)  # max(0.0, 1 - 1.2)

        await repo.delete_memory(7, user_id=9)
        del_sql, del_params = cur.execute.await_args.args
        self.assertIn("memory_id = %s AND user_id = %s", del_sql)
        self.assertEqual(del_params, (7, 9))

        await repo.delete_memory(7)
        del_sql2, del_params2 = cur.execute.await_args.args
        self.assertNotIn("user_id = %s", del_sql2)
        self.assertEqual(del_params2, (7,))

    async def test_memory_retriever_routes_to_pgvector_with_user_id(self):
        from app.memory import retriever

        fake_repo = MagicMock()
        fake_repo.upsert_memory = AsyncMock()
        fake_repo.search_memory = AsyncMock(return_value=[])
        fake_repo.delete_memory = AsyncMock(return_value=1)
        fake_emb = MagicMock()
        fake_emb.aembed_documents = AsyncMock(return_value=[[0.1, 0.2]])
        fake_emb.aembed_query = AsyncMock(return_value=[0.1, 0.2])

        with (
            patch.object(retriever, "get_pgvector_repository", return_value=fake_repo),
            patch.object(retriever, "get_embeddings", return_value=fake_emb),
        ):
            await retriever.build_memory(
                MemoryBuildRequest(
                    memory_id=1,
                    user_id=42,
                    memory_type="preference",
                    scope_type="global",
                    content="Prefer Chinese",
                )
            )
            await retriever.search_memory(MemorySearchRequest(user_id=42, query="lang"))
            await retriever.delete_memory(MemoryDeleteRequest(memory_id=1, user_id=42))

        fake_repo.upsert_memory.assert_awaited_once()
        fake_repo.search_memory.assert_awaited_once()
        fake_repo.delete_memory.assert_awaited_once_with(1, user_id=42, revision=None)

    async def test_rag_vector_recall_routes_to_pgvector(self):
        from app.rag import graph

        fake_emb = MagicMock()
        fake_emb.aembed_query = AsyncMock(return_value=[1.0, 0.0])
        pg_docs = [SourceDocument(document_id="d1", file_name="a.md", content="ok", score=0.9, chunk_id="d1:2:0")]
        fake_repo = MagicMock()
        fake_repo.is_open = True
        fake_repo.query_active_versions = AsyncMock(return_value=pg_docs)

        with (
            patch.object(graph, "get_embeddings", return_value=fake_emb),
            patch.object(graph, "get_pgvector_repository", return_value=fake_repo),
        ):
            result = await graph._vector_recall("kb-1", "q", 4, {"d1": 2})

        self.assertEqual(result, pg_docs)
        fake_repo.query_active_versions.assert_awaited_once()


@unittest.skipUnless(os.environ.get("TEST_PGVECTOR_DSN"), "TEST_PGVECTOR_DSN not set")
class PgVectorIntegrationTests(unittest.IsolatedAsyncioTestCase):
    if sys.platform == "win32":
        loop_factory = staticmethod(lambda: asyncio.SelectorEventLoop(selectors.SelectSelector()))

    async def asyncSetUp(self):
        import uuid
        import psycopg
        from psycopg import sql
        from psycopg.conninfo import conninfo_to_dict, make_conninfo

        maintenance = os.environ["TEST_PGVECTOR_DSN"]
        if conninfo_to_dict(maintenance).get("dbname") != "postgres":
            raise ValueError("TEST_PGVECTOR_DSN must target postgres maintenance database")
        admin = await psycopg.AsyncConnection.connect(maintenance, autocommit=True)
        self.addAsyncCleanup(admin.close)
        name = "test_vector_" + uuid.uuid4().hex
        db = sql.Identifier(name)
        await admin.execute(sql.SQL("CREATE DATABASE {} TEMPLATE template0").format(db))
        self.addAsyncCleanup(admin.execute, sql.SQL("DROP DATABASE {}").format(db))
        self.dsn = make_conninfo(maintenance, dbname=name)
        migrations_dir = Path(__file__).resolve().parents[1] / "migrations_vector"
        async with await psycopg.AsyncConnection.connect(self.dsn) as conn:
            await conn.execute("CREATE EXTENSION vector")
            await conn.execute("CREATE SCHEMA vector_store")
            for ddl_path in sorted(migrations_dir.glob("*.sql")):
                await conn.execute(ddl_path.read_text(encoding="utf-8"))
        self.repo = PgVectorRepository(self.dsn, min_size=1, max_size=4)
        self.addAsyncCleanup(self.repo.close)
        await self.repo.open()
        self.kb_a = f"test-kb-a-{os.getpid()}"
        self.kb_b = f"test-kb-b-{os.getpid()}"
        self.space_id = f"test-space-{os.getpid()}:d4:v1"
        self.space_high = f"test-space-{os.getpid()}:d1536:v1"

    async def test_ping_and_kb_version_fencing_and_cosine_parity(self):
        from app.rag.graph import _rrf_fuse

        self.assertTrue(await self.repo.ping())
        async with self.repo._require_pool().connection() as conn:
            await conn.execute("ALTER TABLE vector_store.memory_vectors RENAME TO unavailable")
        from psycopg.errors import UndefinedTable
        with self.assertRaises(UndefinedTable):
            await self.repo.ping()
        # Insert v1 and v2 into kb_a
        await self.repo.upsert_chunks(
            space_id=self.space_id,
            provider="test",
            model="test-embed",
            kb_id=self.kb_a,
            document_id="d1",
            content_version=1,
            operation_id="op1",
            fencing_token=1,
            chunks=[
                ChunkRecord(
                    chunk_index=0,
                    chunk_id="d1:1:0",
                    content="stale v1",
                    embedding=[1.0, 0.0, 0.0, 0.0],
                    metadata={"file_name": "doc.pdf", "page_no": 1, "source_kind": "text"},
                )
            ],
        )
        await self.repo.upsert_chunks(
            space_id=self.space_id,
            provider="test",
            model="test-embed",
            kb_id=self.kb_a,
            document_id="d1",
            content_version=2,
            operation_id="op2",
            fencing_token=10,
            chunks=[
                ChunkRecord(
                    chunk_index=0,
                    chunk_id="d1:2:0",
                    content="fresh v2",
                    embedding=[0.8, 0.6, 0.0, 0.0],
                    metadata={
                        "file_name": "doc.pdf",
                        "page_no": 2,
                        "sheet_name": "S1",
                        "start_offset": 0,
                        "end_offset": 8,
                        "quote": "fresh v2",
                        "source_kind": "ocr",
                        "entities": ["PG18"],
                        "relations": [{"source": "PG18", "target": "pgvector", "relation_type": "hosts"}],
                    },
                )
            ],
        )
        # Stale fencing token (5 < 10) must NOT overwrite
        await self.repo.upsert_chunks(
            space_id=self.space_id,
            provider="test",
            model="test-embed",
            kb_id=self.kb_a,
            document_id="d1",
            content_version=2,
            operation_id="op-stale",
            fencing_token=5,
            chunks=[
                ChunkRecord(
                    chunk_index=0,
                    chunk_id="d1:2:0",
                    content="STALE OVERWRITE",
                    embedding=[0.0, 0.0, 0.0, 1.0],
                    metadata={"file_name": "bad.pdf"},
                )
            ],
        )
        rejected = await self.repo.upsert_chunks(
            space_id=self.space_id, provider="test", model="test-embed",
            kb_id=self.kb_a, document_id="d1", content_version=2,
            operation_id="old", fencing_token=5,
            chunks=[ChunkRecord(chunk_index=1, chunk_id="tail", content="old",
                                embedding=[1.,0.,0.,0.], metadata={})])
        self.assertEqual(rejected, 0)
        with self.assertRaisesRegex(ValueError, "incompatible"):
            await self.repo.search_memory(
                user_id=1, query_embedding=[1.,0.,0.,0.], top_k=1,
                space_id=self.space_id, current_settings=Settings(embedding_model="other"))
        # Other KB doc must never leak
        await self.repo.upsert_chunks(
            space_id=self.space_id,
            provider="test",
            model="test-embed",
            kb_id=self.kb_b,
            document_id="d1",
            content_version=2,
            operation_id="op-b",
            fencing_token=1,
            chunks=[
                ChunkRecord(
                    chunk_index=0,
                    chunk_id="d1:2:0-b",
                    content="other kb",
                    embedding=[1.0, 0.0, 0.0, 0.0],
                    metadata={"file_name": "other.pdf"},
                )
            ],
        )
        # Arbitrary high-dimension space (1536 dims) coexists cleanly
        vec_high = [1.0] + [0.0] * 1535
        await self.repo.upsert_chunks(
            space_id=self.space_high,
            provider="test",
            model="test-embed-large",
            kb_id=self.kb_a,
            document_id="d-high",
            content_version=1,
            operation_id="op-h",
            fencing_token=1,
            chunks=[
                ChunkRecord(
                    chunk_index=0,
                    chunk_id="d-high:1:0",
                    content="high dim",
                    embedding=vec_high,
                    metadata={"file_name": "high.txt"},
                )
            ],
        )

        query = [1.0, 0.0, 0.0, 0.0]
        hits = await self.repo.query_active_versions(
            self.kb_a, query, {"d1": 2}, top_k=5, space_id=self.space_id
        )
        self.assertEqual([h.chunk_id for h in hits], ["d1:2:0"])
        self.assertEqual(hits[0].content, "fresh v2")
        self.assertTrue(math.isclose(hits[0].score, 0.8, abs_tol=1e-4))
        self.assertEqual(hits[0].page_no, 2)
        self.assertEqual(hits[0].sheet_name, "S1")
        self.assertEqual(hits[0].source_kind, "ocr")
        self.assertEqual(hits[0].entities, ["PG18"])

        # RRF hybrid fusion parity
        kw = [SourceDocument(document_id="d1", file_name="doc.pdf", content="fresh v2", score=0.9, chunk_id="d1:2:0")]
        fused = _rrf_fuse(hits, kw, top_k=5, rrf_k=60)
        self.assertEqual(fused[0].chunk_id, "d1:2:0")
        self.assertTrue(math.isclose(fused[0].score, 2.0 / 61.0, abs_tol=1e-6))

        # High-dim exact search works
        high_hits = await self.repo.query_active_versions(
            self.kb_a, vec_high, {"d-high": 1}, top_k=5, space_id=self.space_high
        )
        self.assertEqual([h.chunk_id for h in high_hits], ["d-high:1:0"])

        # Version delete removes only v1
        await self.repo.delete_document_version(self.kb_a, "d1", 1)
        self.assertEqual(
            await self.repo.query_active_versions(self.kb_a, query, {"d1": 1}, top_k=5, space_id=self.space_id),
            [],
        )
        self.assertEqual(
            len(await self.repo.query_active_versions(self.kb_a, query, {"d1": 2}, top_k=5, space_id=self.space_id)),
            1,
        )

    async def test_memory_multi_tenant_isolation_and_delete_guard(self):
        vec = [1.0, 0.0, 0.0, 0.0]
        await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=990001, user_id=1, scope_type="chat", scope_id=10,
            memory_type="preference", status=1, title="u1 chat", content="u1 chat", embedding=vec,
        )
        await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=990002, user_id=1, scope_type="global", scope_id=0,
            memory_type="preference", status=1, title="u1 global", content="u1 global", embedding=vec,
        )
        await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=990003, user_id=1, scope_type="global", scope_id=0,
            memory_type="preference", status=0, title="u1 disabled", content="u1 disabled", embedding=vec,
        )
        await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=990004, user_id=2, scope_type="global", scope_id=0,
            memory_type="preference", status=1, title="u2 global", content="u2 global", embedding=vec,
        )

        # include_global=True returns only user 1's active global + scoped memories (0 cross-user, 0 disabled)
        hits = await self.repo.search_memory(
            user_id=1, query_embedding=vec, top_k=10, status=1,
            scope_type="chat", scope_id=10, include_global=True, space_id=self.space_id,
        )
        self.assertEqual(sorted(m.memory_id for m in hits), [990001, 990002])

        # Wrong user_id delete must NOT delete user 1's memory
        self.assertEqual(await self.repo.delete_memory(990001, user_id=2, space_id=self.space_id), 0)
        self.assertEqual(await self.repo.delete_memory(990001, user_id=1, space_id=self.space_id), 1)

    async def test_memory_revision_prevents_stale_overwrite_and_resurrection(self):
        vec = [1.0, 0.0, 0.0, 0.0]
        # Edit race: rev 2 commits before stale rev 1 arrives.
        self.assertTrue(await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=991001, user_id=1, scope_type="global", scope_id=0,
            memory_type="preference", status=1, title="v2", content="new", embedding=vec, revision=2,
        ))
        self.assertFalse(await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=991001, user_id=1, scope_type="global", scope_id=0,
            memory_type="preference", status=1, title="v1", content="old", embedding=vec, revision=1,
        ))
        hits = await self.repo.search_memory(
            user_id=1, query_embedding=vec, top_k=5, status=1, space_id=self.space_id,
        )
        by_id = {h.memory_id: h.content for h in hits}
        self.assertEqual(by_id.get(991001), "new")

        # Delete tombstone prevents late build of older revision from resurrecting content.
        self.assertTrue(await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=991002, user_id=1, scope_type="global", scope_id=0,
            memory_type="preference", status=1, title="init", content="init", embedding=vec, revision=1,
        ))
        self.assertEqual(await self.repo.delete_memory(991002, user_id=1, revision=3), 1)
        self.assertFalse(await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=991002, user_id=1, scope_type="global", scope_id=0,
            memory_type="preference", status=1, title="late", content="old", embedding=vec, revision=2,
        ))
        # Re-enable with higher revision succeeds and stale delete of lower revision is ignored.
        self.assertTrue(await self.repo.upsert_memory(
            space_id=self.space_id, provider="test", model="test-embed",
            memory_id=991002, user_id=1, scope_type="global", scope_id=0,
            memory_type="preference", status=1, title="reenabled", content="fresh", embedding=vec, revision=4,
        ))
        self.assertEqual(await self.repo.delete_memory(991002, user_id=1, revision=3), 0)
        hits = await self.repo.search_memory(
            user_id=1, query_embedding=vec, top_k=5, status=1, space_id=self.space_id,
        )
        by_id = {h.memory_id: h.content for h in hits}
        self.assertEqual(by_id.get(991002), "fresh")

        # Cross-space write at newer revision cleans older space entry.
        space_b = f"test-space-b-{os.getpid()}:d4:v1"
        self.assertTrue(await self.repo.upsert_memory(
            space_id=space_b, provider="test", model="test-embed-b",
            memory_id=991002, user_id=1, scope_type="global", scope_id=0,
            memory_type="preference", status=1, title="space-b", content="space-b", embedding=vec, revision=5,
        ))
        old_space_hits = await self.repo.search_memory(
            user_id=1, query_embedding=vec, top_k=5, status=1, space_id=self.space_id,
        )
        self.assertNotIn(991002, [h.memory_id for h in old_space_hits])


if __name__ == "__main__":
    unittest.main()
