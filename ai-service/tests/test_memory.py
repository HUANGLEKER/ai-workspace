import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from langchain_core.messages import HumanMessage, SystemMessage

from app.models.chat import Message


class MemoryExtractorTest(unittest.IsolatedAsyncioTestCase):
    async def test_extract_memories_parses_json_array_from_llm_output(self):
        from app.memory.extractor import extract_memories
        from app.models.memory import MemoryExtractRequest

        fake_resp = MagicMock()
        fake_resp.content = '{"memories":[{"type":"preference","title":"语言偏好","content":"用户偏好中文回答。","confidence":0.92}]}'
        fake_llm = MagicMock()
        fake_llm.ainvoke = AsyncMock(return_value=fake_resp)

        with patch("app.memory.extractor.get_chat_llm", return_value=fake_llm):
            result = await extract_memories(
                MemoryExtractRequest(
                    user_id=1,
                    scope_type="chat",
                    scope_id=10,
                    source_type="chat_session",
                    source_id=10,
                    messages=[Message(role="user", content="以后请用中文回答")],
                )
            )

        self.assertEqual(len(result.memories), 1)
        self.assertEqual(result.memories[0].type, "preference")
        self.assertEqual(result.memories[0].content, "用户偏好中文回答。")

    async def test_extract_memories_returns_empty_on_invalid_json(self):
        from app.memory.extractor import extract_memories
        from app.models.memory import MemoryExtractRequest

        fake_resp = MagicMock()
        fake_resp.content = "没有可提取记忆"
        fake_llm = MagicMock()
        fake_llm.ainvoke = AsyncMock(return_value=fake_resp)

        with patch("app.memory.extractor.get_chat_llm", return_value=fake_llm):
            result = await extract_memories(
                MemoryExtractRequest(
                    user_id=1,
                    scope_type="chat",
                    messages=[Message(role="user", content="闲聊")],
                )
            )

        self.assertEqual(result.memories, [])


class MemoryRetrieverTest(unittest.IsolatedAsyncioTestCase):
    async def test_build_search_and_delete_use_user_scope_status_filters(self):
        from app.memory.retriever import build_memory, delete_memory, search_memory
        from app.models.memory import (
            MemoryBuildRequest,
            MemoryDeleteRequest,
            MemoryReference,
            MemorySearchRequest,
        )

        repo = MagicMock()
        repo.upsert_memory = AsyncMock()
        repo.delete_memory = AsyncMock(return_value=1)
        repo.search_memory = AsyncMock(
            return_value=[
                MemoryReference(
                    memory_id=5,
                    memory_type="preference",
                    scope_type="chat",
                    scope_id=10,
                    title="语言偏好",
                    content="用户偏好中文回答。",
                    score=0.8,
                )
            ]
        )

        with (
            patch("app.memory.retriever.get_pgvector_repository", return_value=repo),
            patch("app.memory.retriever.get_embeddings") as embeddings,
        ):
            embeddings.return_value.aembed_documents = AsyncMock(return_value=[[0.1, 0.2]])
            embeddings.return_value.aembed_query = AsyncMock(return_value=[0.1, 0.2])

            await build_memory(
                MemoryBuildRequest(
                    memory_id=5,
                    user_id=1,
                    memory_type="preference",
                    scope_type="chat",
                    scope_id=10,
                    title="语言偏好",
                    content="用户偏好中文回答。",
                    status=1,
                )
            )
            result = await search_memory(
                MemorySearchRequest(
                    user_id=1,
                    query="语言",
                    scope_type="chat",
                    scope_id=10,
                    include_global=True,
                )
            )
            await search_memory(
                MemorySearchRequest(
                    user_id=1,
                    query="语言",
                    scope_type="chat",
                    scope_id=10,
                    include_global=False,
                )
            )
            await delete_memory(MemoryDeleteRequest(memory_id=5, user_id=1))

        repo.upsert_memory.assert_awaited_once()
        upsert_kwargs = repo.upsert_memory.await_args.kwargs
        self.assertEqual(upsert_kwargs["memory_id"], 5)
        self.assertEqual(upsert_kwargs["user_id"], 1)
        self.assertEqual(upsert_kwargs["scope_type"], "chat")
        self.assertEqual(upsert_kwargs["scope_id"], 10)
        self.assertEqual(upsert_kwargs["status"], 1)

        first_search = repo.search_memory.await_args_list[0].kwargs
        self.assertEqual(first_search["user_id"], 1)
        self.assertEqual(first_search["status"], 1)
        self.assertEqual(first_search["scope_type"], "chat")
        self.assertEqual(first_search["scope_id"], 10)
        self.assertTrue(first_search["include_global"])

        second_search = repo.search_memory.await_args_list[1].kwargs
        self.assertFalse(second_search["include_global"])
        self.assertEqual(result.memories[0].memory_id, 5)
        repo.delete_memory.assert_awaited_once_with(5, user_id=1, revision=None)


class ContextBuilderTest(unittest.TestCase):
    def test_build_chat_context_injects_memory_between_system_and_history(self):
        from app.memory.context_builder import build_chat_context
        from app.models.memory import MemoryReference

        messages = build_chat_context(
            session_system_prompt="保持简洁",
            memory_context=[MemoryReference(memory_id=1, memory_type="preference", content="用户偏好中文回答。", score=0.9)],
            rolling_summary="此前讨论了 Workflow。",
            recent_messages=[Message(role="user", content="继续")],
            current_input="下一步？",
        )

        self.assertIsInstance(messages[0], SystemMessage)
        self.assertIn("保持简洁", messages[0].content)
        self.assertIsInstance(messages[1], SystemMessage)
        self.assertIn("长期记忆", messages[1].content)
        self.assertIn("Workflow", messages[2].content)
        self.assertIsInstance(messages[-1], HumanMessage)
        self.assertEqual(messages[-1].content, "下一步？")


if __name__ == "__main__":
    unittest.main()
