"""SSE 流式工具。"""
import asyncio
from contextlib import suppress
from typing import AsyncIterator


async def with_keepalive(source: AsyncIterator[str], interval: float = 15.0) -> AsyncIterator[str]:
    """包装 SSE 帧生成器：底层空闲超过 interval 秒时插入一帧 SSE 注释（``: keepalive``）。

    用途：agent 等长流在「等待 LLM / 工具调用」期间可能数十秒无业务帧，
    反向代理（nginx proxy_read_timeout）或中间层会因连接空闲而断开。注释帧以 ``:`` 开头，
    EventSource 与前端行解析器都会忽略，不影响业务帧，仅用于维持连接活跃。

    实现：用 asyncio.wait 等待底层 __anext__，超时不会取消任务；
    超时则发一帧 keepalive 后继续等待同一个任务。
    在客户端断连、CancelledError、异常或正常结束时，finally 中显式取消并等待
    未完成的底层任务，同时关闭源异步生成器，避免泄漏上游 LLM 请求与计费。
    """
    ait = source.__aiter__()
    task: asyncio.Task[str] | None = None
    try:
        while True:
            task = asyncio.ensure_future(ait.__anext__())
            while True:
                done, _ = await asyncio.wait({task}, timeout=interval)
                if not done:
                    yield ": keepalive\n\n"
                    continue
                try:
                    item = task.result()
                except StopAsyncIteration:
                    task = None
                    return
                except BaseException:
                    # 业务异常或外层取消直接交给 finally 回收未完成 task 与源生成器
                    raise
                break
            task = None
            yield item
    finally:
        if task is not None:
            if not task.done():
                task.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await task
            elif not task.cancelled():
                # 读取已完成任务的异常，避免触发 "Task exception was never retrieved"
                task.exception()
        aclose = getattr(ait, "aclose", None)
        if aclose is not None:
            with suppress(asyncio.CancelledError, Exception):
                await aclose()
