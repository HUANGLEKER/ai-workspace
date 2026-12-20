import json
import math
from typing import Any


def _parse_boundary(value: Any) -> Any:
    """Only parse JSON once at the outer boundary; never recursively re-parse nested strings."""
    if isinstance(value, str):
        text = value.strip()
        try:
            return json.loads(text)
        except Exception:
            return text
    return value


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _json_equal(actual: Any, expected: Any) -> bool:
    if actual is None or expected is None:
        return actual is expected
    if isinstance(actual, bool) or isinstance(expected, bool):
        return isinstance(actual, bool) and isinstance(expected, bool) and actual == expected
    if _is_number(actual) or _is_number(expected):
        if not (_is_number(actual) and _is_number(expected)):
            return False
        if not (math.isfinite(actual) and math.isfinite(expected)):
            return False
        return actual == expected
    if isinstance(actual, str) and isinstance(expected, str):
        return actual.strip().lower() == expected.strip().lower()
    if isinstance(actual, list) and isinstance(expected, list):
        return len(actual) == len(expected) and all(
            _json_equal(a, e) for a, e in zip(actual, expected, strict=True)
        )
    if isinstance(actual, dict) and isinstance(expected, dict):
        if actual.keys() != expected.keys():
            return False
        return all(_json_equal(actual[k], expected[k]) for k in actual)
    return False


def calculate_exact_match(actual: Any, expected: Any) -> float:
    """Calculate exact match score with strict JSON type semantics."""
    if actual is None or expected is None:
        return 0.0
    return 1.0 if _json_equal(_parse_boundary(actual), _parse_boundary(expected)) else 0.0


def calculate_contains_match(actual: Any, reference: str) -> float:
    """Cheap fallback metric for answer/reference overlap."""
    if not reference:
        return 0.0
    haystack = (
        json.dumps(actual, ensure_ascii=False).lower()
        if not isinstance(actual, str)
        else actual.lower()
    )
    return 1.0 if reference.lower() in haystack else 0.0
