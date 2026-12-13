import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from app.embedding import service as embedding_service
from app.llm import provider
from app.models.embedding import EmbeddingBuildRequest


class EmbeddingConfigTests(unittest.IsolatedAsyncioTestCase):
    """覆盖嵌入配置缺失时的防呆与索引安全。"""

    def tearDown(self):
        provider.get_embeddings.cache_clear()

    async def test_missing_embedding_key_fails_before_deleting_existing_indexes(self):
        req = EmbeddingBuildRequest(
            document_id="doc1",
            kb_id="kb1",
            file_path="kb/1/a.pdf",
            file_name="a.pdf",
            operation_id="123",
            content_version=1,
            fencing_token=1,
        )

        with (
            patch.object(provider.settings, "embedding_api_key", ""),
            patch.object(provider.settings, "llm_api_key", ""),
            patch.object(provider.settings, "embedding_api_base", "https://api.example.test/v1"),
            patch.object(embedding_service, "_load_document", return_value=["hello"]) as load_document,
        ):
            with self.assertRaisesRegex(ValueError, "Embedding API Key 未配置"):
                await embedding_service.build_embedding(req)

        load_document.assert_not_called()

    async def test_siliconflow_accepts_text_without_openai_tokenizer(self):
        with (
            patch.object(provider.settings, "embedding_api_base", "https://api.siliconflow.cn/v1/"),
            patch.object(provider.settings, "embedding_api_key", "test-only"),
            patch.object(provider.settings, "embedding_model", "test-embedding"),
            patch("tiktoken.get_encoding", side_effect=AssertionError("unexpected tokenizer")),
        ):
            provider.get_embeddings.cache_clear()
            embeddings = provider.get_embeddings()
            response = {"data": [{"embedding": [0.1, 0.2]}]}
            with patch.object(embeddings.async_client, "create", new=AsyncMock(return_value=response)) as send:
                self.assertEqual(await embeddings.aembed_query("测试"), [0.1, 0.2])
                self.assertEqual(send.call_args.kwargs["input"], ["测试"])
                self.assertEqual(send.call_args.kwargs["encoding_format"], "float")

    def test_embedding_key_falls_back_to_llm_key(self):
        with (
            patch.object(provider.settings, "embedding_api_key", ""),
            patch.object(provider.settings, "llm_api_key", "sk-valid"),
            patch.object(provider.settings, "embedding_api_base", ""),
            patch.object(provider.settings, "llm_api_base", "https://api.example.test/v1"),
            patch.object(provider.settings, "embedding_model", "text-embedding-3-small"),
            patch.object(provider, "OpenAIEmbeddings") as embeddings_cls,
        ):
            provider.get_embeddings()

        embeddings_cls.assert_called_once()
        kwargs = embeddings_cls.call_args.kwargs
        self.assertEqual(kwargs["model"], "text-embedding-3-small")
        self.assertEqual(kwargs["base_url"], "https://api.example.test/v1")
        self.assertEqual(kwargs["api_key"].get_secret_value(), "sk-valid")


if __name__ == "__main__":
    unittest.main()
