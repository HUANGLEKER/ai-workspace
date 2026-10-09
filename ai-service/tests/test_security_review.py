import unittest
from types import SimpleNamespace
from unittest.mock import patch


class SecurityReviewTests(unittest.IsolatedAsyncioTestCase):
    def test_code_sandbox_rejects_globals_and_attribute_access(self):
        from app.workflow.engine import _eval_code
        for expr in ["fail.__globals__['__builtins__']", "(1).__class__", "2 ** 100000000", "'x' * 100000000"]:
            with self.subTest(expr=expr), self.assertRaises(ValueError):
                _eval_code(expr, {})
        self.assertEqual(_eval_code("len(items) + sum(items)", {"items": [1, 2]}), 5)

    def test_provider_rejects_partial_override_without_using_default_key(self):
        from app.llm import provider
        with patch.object(provider, '_build_chat_llm') as build:
            with self.assertRaises(ValueError):
                provider.get_chat_llm(api_base='https://untrusted.invalid/v1')
            build.assert_not_called()

    async def test_public_transport_rejects_internal_addresses_and_dns_rebinding(self):
        import httpx
        from app.utils.public_http import PublicTransport
        transport = PublicTransport()
        for addresses in [['127.0.0.1'], ['93.184.216.34', '10.0.0.1'], ['64:ff9b::7f00:1'], ['::ffff:127.0.0.1']]:
            with self.subTest(addresses=addresses), patch('app.utils.public_http.resolve_addresses', return_value=addresses):
                with self.assertRaises(ValueError):
                    await transport.handle_async_request(httpx.Request('DELETE', 'http://internal.invalid/memory/delete'))
        with patch('app.utils.public_http.resolve_addresses', return_value=['93.184.216.34']), patch.object(transport.inner, 'handle_async_request', return_value=httpx.Response(200)) as send:
            await transport.handle_async_request(httpx.Request('GET', 'https://public.invalid/test'))
            request = send.call_args.args[0]
            self.assertEqual(request.url.host, '93.184.216.34')
            self.assertEqual(request.headers['host'], 'public.invalid')
            self.assertEqual(request.extensions['sni_hostname'], 'public.invalid')
        await transport.aclose()

    async def test_nested_agent_uses_authorized_snapshot(self):
        from app.workflow.engine import _run_node, resources_context
        response = SimpleNamespace(output='authorized output', token_usage=None, model_dump=lambda: {'token_usage': None})
        token = resources_context.set({'a': {'session_id': 'run-1', 'tools': [], 'system_prompt': 'owned'}})
        self.addCleanup(resources_context.reset, token)
        with patch('app.agent.service.run_agent', return_value=response) as run:
            output = await _run_node({'id': 'a', 'type': 'agent', 'data': {'agentId': 9}}, {'input': 'question'}, None)
        self.assertEqual(output, 'authorized output')
        self.assertEqual(run.call_args.args[0].system_prompt, 'owned')
        resources_context.set({})
        with self.assertRaises(ValueError):
            await _run_node({'id': 'a', 'type': 'agent', 'data': {'agentId': 9}}, {'input': 'question'}, None)

    async def test_nested_rag_consumes_tokens_sources_and_usage(self):
        from app.workflow.engine import _run_node, resources_context
        async def stream(req):
            self.assertEqual(req.active_versions, {'7': 2})
            yield 'data: {"type":"sources","sources":[]}\n\n'
            yield 'data: {"type":"token","token":"answer"}\n\n'
            yield 'data: {"type":"usage","prompt_tokens":10,"completion_tokens":2,"total_tokens":12}\n\n'
            yield 'data: [DONE]\n\n'
        token = resources_context.set({'r': {'session_id': 'run-1', 'kb_id': '1', 'active_versions': {'7': 2}}})
        self.addCleanup(resources_context.reset, token)
        with patch('app.rag.service.stream_rag_chat', stream):
            result = await _run_node({'id': 'r', 'type': 'rag', 'data': {'kbId': 1}}, {'input': 'question'}, None)
        self.assertEqual(result['output'], 'answer')
        self.assertEqual(result['token_usage']['total_tokens'], 12)
