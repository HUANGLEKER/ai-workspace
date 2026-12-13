"""Optional OCR extraction used by Enterprise RAG indexing.

Uses SiliconFlow DeepSeek-OCR (VLM) via OpenAI-compatible chat/completions API.
Images are sent as base64-encoded data; multi-page PDFs are converted page-by-page.
"""
from __future__ import annotations

import base64
import logging
import mimetypes
import os
from dataclasses import dataclass
from typing import Callable

from app.config.settings import settings
from app.embedding.types import LoadedSegment

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class OCRBlock:
    """Single OCR text block with citation-friendly location metadata."""

    text: str
    page_no: int | None = None
    bbox: list[float] | None = None
    confidence: float | None = None


OCRProvider = Callable[[str, str], list[OCRBlock]]


def _image_to_base64_url(file_path: str) -> str:
    """Read an image file and return a data URI suitable for the VLM API."""
    mime, _ = mimetypes.guess_type(file_path)
    if not mime:
        ext = os.path.splitext(file_path)[1].lower()
        mime_map = {
            ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
            ".bmp": "image/bmp", ".tif": "image/tiff", ".tiff": "image/tiff",
            ".webp": "image/webp",
        }
        mime = mime_map.get(ext, "image/png")
    with open(file_path, "rb") as f:
        encoded = base64.b64encode(f.read()).decode("utf-8")
    return f"data:{mime};base64,{encoded}"


def _call_deepseek_ocr(image_data_url: str) -> str:
    """Call DeepSeek-OCR via OpenAI-compatible chat/completions and return raw text."""
    from openai import OpenAI

    client = OpenAI(
        api_key=settings.ocr_api_key or settings.resolved_embedding_api_key,
        base_url=settings.ocr_api_base or "https://api.siliconflow.cn/v1",
        timeout=settings.ocr_timeout,
        max_retries=1,
    )
    # DeepSeek-OCR can return empty content for generic instructions on scene photos.
    prompt = (
        "Free OCR."
        if settings.ocr_model == "deepseek-ai/DeepSeek-OCR"
        else "请识别图中的所有文字内容，按从上到下、从左到右的顺序完整输出，保持原始排版格式。"
    )
    response = client.chat.completions.create(
        model=settings.ocr_model,
        messages=[
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {"url": image_data_url},
                    },
                    {
                        "type": "text",
                        "text": prompt,
                    },
                ],
            }
        ],
        temperature=0.0,
        max_tokens=4096,
    )
    return (response.choices[0].message.content or "").strip()


def _pdf_to_images(file_path: str) -> list[tuple[int, str]]:
    """Extract embedded PDF images with their original 1-based page numbers."""
    import tempfile
    temp_images: list[tuple[int, str]] = []
    try:
        from pypdf import PdfReader
        reader = PdfReader(file_path)
        for page_index, page in enumerate(reader.pages):
            images = page.images if hasattr(page, "images") else []
            if images:
                for img_index, img in enumerate(images):
                    image_suffix = os.path.splitext(str(getattr(img, "name", "")))[1].lower()
                    if image_suffix not in {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"}:
                        image_suffix = ".png"
                    tmp = tempfile.NamedTemporaryFile(
                        suffix=image_suffix, delete=False,
                        prefix=f"ocr_p{page_index}_i{img_index}_",
                    )
                    tmp.write(img.data)
                    tmp.close()
                    temp_images.append((page_index + 1, tmp.name))
    except Exception as exc:  # noqa: BLE001
        logger.warning("PDF image extraction failed, skipping page-level OCR: %r", str(exc)[:200])
    return temp_images


def deepseek_ocr_provider(file_path: str, suffix: str) -> list[OCRBlock]:
    """Run DeepSeek-OCR via SiliconFlow API. Fail-open on any error."""
    try:
        if suffix.lower() == "pdf":
            # 对 PDF 尝试逐页提取内嵌图片进行 OCR
            temp_images = _pdf_to_images(file_path)
            if not temp_images:
                # 无法提取图片，把整个 PDF 当作单文件（API 可能不支持 PDF 直接识别）
                logger.info("No embedded images in PDF %s, skipping DeepSeek-OCR", file_path)
                return []
            blocks: list[OCRBlock] = []
            try:
                for page_no, img_path in temp_images:
                    try:
                        data_url = _image_to_base64_url(img_path)
                        text = _call_deepseek_ocr(data_url)
                        if text:
                            blocks.append(OCRBlock(text=text, page_no=page_no, confidence=1.0))
                    except Exception as exc:  # noqa: BLE001
                        logger.warning("DeepSeek-OCR failed for PDF page %d of %s: %r", page_no, file_path, str(exc)[:200])
            finally:
                for _, tmp in temp_images:
                    try:
                        os.remove(tmp)
                    except OSError:
                        pass
            return blocks
        else:
            # 直接识别图片文件
            data_url = _image_to_base64_url(file_path)
            text = _call_deepseek_ocr(data_url)
            if text:
                return [OCRBlock(text=text, page_no=1, confidence=1.0)]
            return []
    except Exception as exc:  # noqa: BLE001
        logger.warning("DeepSeek-OCR failed for %s: %r", file_path, str(exc)[:200])
        return []


def build_ocr_segments(
    file_path: str,
    suffix: str,
    *,
    enabled: bool,
    provider: OCRProvider | None = None,
) -> list[LoadedSegment]:
    """Return OCR text as normal loaded segments with stable citation metadata."""
    if not enabled:
        return []
    supported = {"pdf", "png", "jpg", "jpeg", "bmp", "tif", "tiff", "webp"}
    if suffix.lower() not in supported:
        return []

    provider = provider or deepseek_ocr_provider
    try:
        blocks = provider(file_path, suffix.lower())
    except Exception as exc:  # noqa: BLE001 - custom providers should also fail open.
        logger.warning("ocr provider failed for %s: %r", file_path, str(exc)[:200])
        return []

    segments: list[LoadedSegment] = []
    for index, block in enumerate(blocks, start=1):
        text = block.text.strip()
        if not text:
            continue
        metadata = {
            "source_kind": "ocr",
            "section_title": f"OCR Block {index}",
            "page_no": block.page_no,
            "ocr_bbox": block.bbox,
            "ocr_confidence": block.confidence,
        }
        segments.append(LoadedSegment(content=text, metadata={key: value for key, value in metadata.items() if value is not None}))
    return segments
