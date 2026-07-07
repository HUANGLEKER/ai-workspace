"""Optional OCR extraction used by Enterprise RAG indexing."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Callable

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


def _normalize_bbox(points) -> list[float] | None:
    """Convert common OCR box formats into [x1, y1, x2, y2]."""
    if hasattr(points, "tolist"):
        points = points.tolist()
    if not points:
        return None
    if isinstance(points, (list, tuple)) and len(points) == 4 and all(isinstance(item, (int, float)) for item in points):
        return [float(item) for item in points]
    if isinstance(points, (list, tuple)) and points and isinstance(points[0], (list, tuple)):
        xs = [float(point[0]) for point in points if len(point) >= 2]
        ys = [float(point[1]) for point in points if len(point) >= 2]
        if xs and ys:
            return [min(xs), min(ys), max(xs), max(ys)]
    return None


def paddleocr_provider(file_path: str, suffix: str) -> list[OCRBlock]:
    """Run PaddleOCR lazily so installations without OCR deps still boot."""
    try:
        from paddleocr import PaddleOCR  # type: ignore
    except Exception as exc:  # noqa: BLE001 - optional dependency must fail open.
        logger.warning("paddleocr unavailable for %s: %r", file_path, str(exc)[:200])
        return []

    try:
        try:
            ocr = PaddleOCR(lang="ch", use_textline_orientation=True)
            raw_results = ocr.predict(file_path) if hasattr(ocr, "predict") else ocr.ocr(file_path)
        except TypeError:
            ocr = PaddleOCR(use_angle_cls=True, lang="ch")
            raw_results = ocr.ocr(file_path, cls=True)
    except Exception as exc:  # noqa: BLE001 - OCR must not break normal indexing.
        logger.warning("paddleocr failed for %s: %r", file_path, str(exc)[:200])
        return []

    blocks: list[OCRBlock] = []
    if isinstance(raw_results, list) and raw_results and isinstance(raw_results[0], dict):
        pages = raw_results
    else:
        pages = raw_results if suffix == "pdf" else [raw_results]
    for page_index, page in enumerate(pages, start=1):
        if not page:
            continue
        if isinstance(page, dict):
            texts = page.get("rec_texts") or []
            scores = page.get("rec_scores") or []
            boxes = page.get("dt_polys") or page.get("rec_polys") or []
            for item_index, text in enumerate(texts):
                confidence = scores[item_index] if item_index < len(scores) else None
                box = boxes[item_index] if item_index < len(boxes) else None
                blocks.append(OCRBlock(
                    text=str(text),
                    page_no=page_index,
                    bbox=_normalize_bbox(box),
                    confidence=float(confidence) if isinstance(confidence, (int, float)) else None,
                ))
            continue
        for item in page:
            if not item or len(item) < 2:
                continue
            bbox = _normalize_bbox(item[0])
            payload = item[1]
            if isinstance(payload, (list, tuple)) and payload:
                text = str(payload[0])
                confidence = float(payload[1]) if len(payload) > 1 and isinstance(payload[1], (int, float)) else None
            else:
                text = str(payload)
                confidence = None
            blocks.append(OCRBlock(text=text, page_no=page_index, bbox=bbox, confidence=confidence))
    return blocks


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

    provider = provider or paddleocr_provider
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
