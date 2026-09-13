"""Task-local provider settings and usage for nested workflow calls."""
from contextlib import contextmanager
from contextvars import ContextVar

config_context = ContextVar("llm_run_config", default=None)
usage_context = ContextVar("llm_usage", default=None)


def normalize_usage(response):
    raw = getattr(response, "usage_metadata", None)
    if not isinstance(raw, dict) or not raw:
        return None
    return {"prompt_tokens": int(raw.get("input_tokens", 0)), "completion_tokens": int(raw.get("output_tokens", 0)), "total_tokens": int(raw.get("total_tokens", 0))}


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
    if not isinstance(usage, dict) or not all(isinstance(usage.get(key), int) for key in ("prompt_tokens", "completion_tokens", "total_tokens")):
        usage = None
    collector = usage_context.get()
    if collector is not None:
        collector.append(usage)


def sum_usage(items):
    if any(item is None for item in items):
        return None
    return {key: sum(item.get(key, 0) for item in items) for key in ("prompt_tokens", "completion_tokens", "total_tokens")}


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
