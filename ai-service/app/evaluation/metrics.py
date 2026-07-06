import json
from typing import Any


def _normalize(value: Any) -> Any:
    if isinstance(value, str):
        text = value.strip()
        try:
            return _normalize(json.loads(text))
        except Exception:
            return text.lower()
    if isinstance(value, dict):
        return {k: _normalize(v) for k, v in sorted(value.items())}
    if isinstance(value, list):
        return [_normalize(v) for v in value]
    return value


def calculate_exact_match(actual: Any, expected: Any) -> float:
    """Calculate exact match score, with JSON-aware normalization."""
    if actual is None or expected is None:
        return 0.0
    return 1.0 if _normalize(actual) == _normalize(expected) else 0.0


def calculate_contains_match(actual: Any, reference: str) -> float:
    """Cheap fallback metric for answer/reference overlap."""
    if not reference:
        return 0.0
    haystack = json.dumps(actual, ensure_ascii=False).lower() if not isinstance(actual, str) else actual.lower()
    return 1.0 if reference.lower() in haystack else 0.0
