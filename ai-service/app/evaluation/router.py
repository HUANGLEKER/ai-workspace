from fastapi import APIRouter, Request
from pydantic import BaseModel
from typing import List, Dict, Any, Optional

from app.evaluation.runner import EvalCase, run_evaluation_experiment
from app.utils.response import Result

router = APIRouter()

class EvalRunRequest(BaseModel):
    experiment_id: int
    target_type: str
    target_id: int
    config: Optional[Dict[str, Any]] = None
    cases: List[EvalCase]

@router.post("/run", response_model=Result)
async def run_experiment(req: EvalRunRequest, request: Request):
    """
    Execute an evaluation experiment.
    Called by Go backend, this might be a long-running process, but for MVP it's synchronous.
    """
    # Pass to runner
    result_summary, case_results = await run_evaluation_experiment(
        experiment_id=req.experiment_id,
        target_type=req.target_type,
        target_id=req.target_id,
        config=req.config or {},
        cases=req.cases
    )

    return Result.ok(data={
        "summary": result_summary,
        "results": case_results
    })
