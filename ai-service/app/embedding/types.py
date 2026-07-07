"""Shared embedding pipeline value objects."""
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class LoadedSegment:
    """Parsed document segment with citation metadata."""

    content: str
    metadata: dict[str, Any]
