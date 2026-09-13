"""Review probes use actual runtime functions with mocked external providers.
Assertions describe observed defects; these are not acceptance tests for a fix.
Run from ai-service: uv run --frozen python ../review/2026-09-11/reproduce-runtime.py
"""
import asyncio
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'ai-service'))

async def main():
    from app.agent.service import run_agent_team
    from app.models.agent import AgentTeamRunRequest
    from app.evaluation.runner import EvalCase, run_evaluation_experiment
    from app.models.workflow import LegacyWorkflowRunResponse
    from app.memory.retriever import _where
    from app.models.memory import MemorySearchRequest
    from app.rag.graph import _vector_recall
    from app.evaluation.runner import _invoke_rag

    with patch('app.agent.service.get_chat_llm') as llm:
        result = await run_agent_team(AgentTeamRunRequest(run_id=1, team_id=1, input='Compute 13*17', config={'agents':[1,2]}))
        llm.assert_not_called()
        assert result.output == 'Agent Team completed 2 step(s).'
        print('REPRO team: returns completed steps without invoking LLM')

    failed = LegacyWorkflowRunResponse(session_id='eval', workflow_id='1', status='failed', outputs={'error':'node failed'})
    with patch('app.evaluation.runner.run_workflow', new=AsyncMock(return_value=failed)):
        summary, results = await run_evaluation_experiment(1, 'workflow', 1, {}, [EvalCase(id=1,datasetId=1,input='task')])
        assert summary['successful_cases'] == 1
        assert results[0]['errorMsg'] == ''
        assert results[0]['metrics']['run_success_rate'] == 0
        print('REPRO evaluation: failed workflow counted as successful case with empty errorMsg')

    fake = AsyncMock()
    fake.ainvoke.return_value.content = 'answer'
    fake.ainvoke.return_value.usage_metadata = {'input_tokens':11,'output_tokens':7,'total_tokens':18}
    with patch('app.evaluation.runner.get_chat_llm', return_value=fake):
        summary, _ = await run_evaluation_experiment(1,'prompt',1,{},[EvalCase(id=1,datasetId=1,input='task')])
        assert summary['total_tokens'] == 0
        print('REPRO evaluation: provider usage 18 becomes total_tokens 0')

    where = _where(MemorySearchRequest(user_id=1,query='language',scope_type='chat',scope_id=10))
    assert {'scope_type':'chat'} in where['$and']
    assert {'scope_id':10} in where['$and']
    print('REPRO memory: chat recall filter excludes global memories:', where)

    async def capture_rag(req):
        assert req.active_versions == {}
        assert await _vector_recall(req.kb_id, req.question, req.top_k, req.active_versions) == []
        yield 'data: [DONE]\n\n'
    with patch('app.evaluation.runner.stream_rag_chat', side_effect=capture_rag):
        await _invoke_rag(1, 'question', {'top_k':4})
        print('REPRO evaluation RAG: default config passes empty active_versions and vector recall returns []')

asyncio.run(main())
