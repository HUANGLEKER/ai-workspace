import unittest
from unittest.mock import patch

from app.ocr.service import _call_deepseek_ocr, settings


class OCRPromptTest(unittest.TestCase):
    @patch("openai.OpenAI")
    def test_deepseek_uses_free_ocr_for_scene_text(self, client):
        create = client.return_value.chat.completions.create
        image = "data:image/jpeg;base64,dGVzdA=="
        with patch.object(settings, "ocr_model", "deepseek-ai/DeepSeek-OCR"):
            _call_deepseek_ocr(image)
        parts = create.call_args.kwargs["messages"][0]["content"]
        self.assertEqual(parts[0]["image_url"]["url"], image)
        self.assertEqual(parts[1]["text"], "Free OCR.")
