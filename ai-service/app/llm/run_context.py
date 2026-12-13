"""Task-local provider settings and usage for nested workflow calls."""
from contextlib import contextmanager
from contextvars import ContextVar

config_context = ContextVar("llm_run_config", default=None)
usage_context = ContextVar("llm_usage", default=None)


def normalize_usage(response):
    raw = getattr(response, "usage_metadata", None)
    if not isinstance(raw, dict) or not raw:
        return None

    def count(key):
        value = raw.get(key)
        return value if type(value) is int and value >= 0 else None

    prompt, completion = count("input_tokens"), count("output_tokens")
    total = count("total_tokens")
    if total is None and prompt is not None and completion is not None:
        total = prompt + completion
    return {"prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": total}


def record_usage(response):
    usage = normalize_usage(response)
    collector = usage_context.get()
    if collector is not None:
        collector.append(usage)
    return usage


def record_external_usage(result):
    """Missing usage from a nested runtime is unknown, never a free invocation."""
    payload = result.get("data", result) if isinstance(result, dict) else {}
    usage = payload.get("token_usage") if isinstance(payload, dict) else None
    if not isinstance(usage, dict):
        usage = None
    collector = usage_context.get()
    if collector is not None:
        collector.append(usage)


def sum_usage(items):
    if any(item is None for item in items):
        return None
    result = {}
    for key in ("prompt_tokens", "completion_tokens", "total_tokens"):
        values = [item.get(key) for item in items]
        result[key] = sum(values) if all(type(v) is int and v >= 0 for v in values) else None
    return result


@contextmanager
def run_context(config=None):
    items = []
    usage_token = usage_context.set(items)
    config_token = config_context.set(config)
    try:
        yield items
    finally:
        usage_context.reset(usage_token)
        config_context.reset(config_token)
