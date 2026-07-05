"""Memory Center 内部路由。"""
from fastapi import APIRouter

from app.memory.extractor import extract_memories
from app.memory.retriever import build_memory, delete_memory, search_memory
from app.models.memory import MemoryBuildRequest, MemoryDeleteRequest, MemoryExtractRequest, MemorySearchRequest
from app.utils.response import Result

router = APIRouter(prefix="/memory", tags=["Memory"])


@router.post("/extract", response_model=Result)
async def extract(req: MemoryExtractRequest):
    result = await extract_memories(req)
    return Result.ok(data=result.model_dump())


@router.post("/search", response_model=Result)
async def search(req: MemorySearchRequest):
    result = await search_memory(req)
    return Result.ok(data=result.model_dump())


@router.post("/build", response_model=Result)
async def build(req: MemoryBuildRequest):
    return Result.ok(data=await build_memory(req))


@router.delete("/delete", response_model=Result)
async def delete(req: MemoryDeleteRequest):
    return Result.ok(data=await delete_memory(req))
