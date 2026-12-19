"""Acceptance against the existing Docker deployment; uses isolated temporary users.

Run from repository root: uv run --no-project --with playwright python scripts/docker-security-acceptance.py
No credentials are printed or stored. Existing users, models and volumes are untouched.
"""
import base64
import hashlib
import hmac
import json
import subprocess
import time
import tempfile
from pathlib import Path
import uuid
import urllib.error
import urllib.request


def command(*args, input=None):
    result = subprocess.run(args, input=input, capture_output=True, text=True, encoding="utf-8")
    if result.returncode:
        raise RuntimeError(f"{args[0]} failed (exit {result.returncode})")
    return result.stdout.strip()


def sql(statement):
    payload = "SET search_path TO core;\n" + statement
    return command(
        "docker", "exec", "-i", "ai-workspace-postgres", "sh", "-c",
        'PGPASSWORD="$POSTGRES_PASSWORD" psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d workspace_core -Atq',
        input=payload,
    )


def sql_insert_id(insert_without_semicolon):
    return int(sql(f"{insert_without_semicolon} RETURNING id;").splitlines()[-1])


def encoded(value):
    return base64.urlsafe_b64encode(json.dumps(value, separators=(",", ":")).encode()).rstrip(b"=")


def token(user_id, username, secret):
    payload = {"userId": user_id, "username": username, "authEpoch": 1,
               "iat": int(time.time()), "exp": int(time.time()) + 1200, "jti": uuid.uuid4().hex}
    unsigned = encoded({"alg": "HS256", "typ": "JWT"}) + b"." + encoded(payload)
    signature = base64.urlsafe_b64encode(hmac.new(secret.encode(), unsigned, hashlib.sha256).digest()).rstrip(b"=")
    return (unsigned + b"." + signature).decode()


def request(path, auth, body=None, method=None, headers=None, stream=False, expect=200):
    method = method or ("POST" if body is not None else "GET")
    req = urllib.request.Request("http://localhost:3000/api" + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + auth, "Content-Type": "application/json", **(headers or {})})
    try:
        response = urllib.request.urlopen(req, timeout=120)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        raw = response.read().decode()
    if stream:
        frames = [json.loads(line[6:]) for line in raw.splitlines() if line.startswith("data: ") and line[6:] != "[DONE]"]
        assert not any(f.get("type") == "error" for f in frames), "stream returned error"
        assert any(f.get("token") for f in frames), "no streamed output"
        assert any(f.get("type") == "message_ids" for f in frames), "missing persisted message IDs"
        return frames
    if expect == 202: assert response.status == 202, "workflow not accepted asynchronously"
    result = json.loads(raw)
    assert result["code"] == (200 if expect == 202 else expect), f"{path}: expected {expect}, received {result['code']}"
    return result.get("data")


def graph(kind, data):
    return json.dumps({"nodes": [{"id": "start", "type": "start"}, {"id": "task", "type": kind, "data": data},
                                 {"id": "end", "type": "end"}],
                       "edges": [{"source": "start", "target": "task"}, {"source": "task", "target": "end"}]})


def run_workflow(auth, definition, model="", expect="SUCCEEDED"):
    workflow = request("/workflow/add", auth, {"name": "review acceptance", "definition": definition, "model": model, "enabled": 1})
    key = "acceptance-" + uuid.uuid4().hex
    route = f"/workflow/{workflow['id']}/run"
    accepted = request(route, auth, {"input": "Reply OK"}, headers={"Idempotency-Key": key}, expect=202)
    repeated = request(route, auth, {"input": "Reply OK"}, headers={"Idempotency-Key": key}, expect=202)
    assert repeated["runId"] == accepted["runId"], "idempotent run duplicated"
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        run = request(f"/workflow/run/{accepted['runId']}", auth)
        if run["status"] in {"SUCCEEDED", "FAILED", "UNKNOWN", "CANCELLED"}:
            assert run["status"] == expect, f"{kind_label(definition)} terminal {run['status']}, expected {expect}; {run.get('errorCode')}: {run.get('errorMsg')}"
            return run
        time.sleep(0.5)
    raise AssertionError("workflow did not reach a terminal state")


def kind_label(definition):
    return json.loads(definition)["nodes"][1]["type"]


def webhook_acceptance(auth, workflow_id):
    key, path = uuid.uuid4().hex, uuid.uuid4().hex
    endpoint = request("/webhook/endpoint/add", auth, {
        "name": "review webhook", "path": path, "secret": key,
        "targetType": "workflow", "targetId": workflow_id,
    })
    assert "secret" not in endpoint
    body = {"check": "review"}
    timestamp = str(int(time.time()))
    primary, alias = "X-AI-Workspace-Signature", "X-Webhook-Signature"

    def send(event, header, expect=200, ambiguous=False):
        signed = f"v1\n{timestamp}\n{event}\n".encode() + json.dumps(body).encode()
        signature = "sha256=" + hmac.new(key.encode(), signed, hashlib.sha256).hexdigest()
        headers = {"X-AI-Workspace-Timestamp": timestamp, "X-AI-Workspace-Event-ID": event, header: signature}
        if ambiguous:
            headers[primary] = signature
        return request("/webhook/trigger/" + path, "", body, headers=headers, expect=expect)

    send("second", alias, expect=403, ambiguous=True)
    first = send("first", primary)
    send("first", alias, expect=409)
    second = send("second", alias)
    assert first["event"]["status"] == second["event"]["status"] == "SUCCESS"
    assert first["event"]["runId"] != second["event"]["runId"]
    print("PASS signed Webhook aliases, ambiguous headers rejected, replay rejected, distinct runs")


def browser_acceptance(auth):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge", headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        context.add_init_script("localStorage.setItem('token', " + json.dumps(auth) + ");")
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto("http://localhost:3000/chat")
        page.get_by_role("button", name="新建对话", exact=True).wait_for()
        page.get_by_role("button", name="新建对话", exact=True).click()
        composer = page.get_by_placeholder("输入消息")  # 子串匹配，兼容 v3.0 的完整占位文案
        composer.wait_for()
        composer.fill("只回复 OK")
        composer.press("Enter")
        page.get_by_text("OK", exact=True).first.wait_for(timeout=120000)
        page.goto("http://localhost:3000/observability")
        page.get_by_text("调用观测", exact=True).first.wait_for()
        page.get_by_role("tab", name="LLM 调用日志", exact=True).click()
        page.get_by_text("未采集", exact=True).first.wait_for()
        screenshot_dir = Path(tempfile.mkdtemp(prefix="ai-workspace-acceptance-"))
        page.screenshot(path=str(screenshot_dir / "observability-desktop.png"), full_page=True)
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "mobile page overflows"
        page.screenshot(path=str(screenshot_dir / "observability-mobile.png"), full_page=True)
        print(f"SCREENSHOTS {screenshot_dir}")
        assert not errors, "browser page errors"
        print(f"PASS real Edge {browser.version}: chat streaming, unknown usage display, mobile layout, no page errors")
        browser.close()


def main():
    env = json.loads(command("docker", "inspect", "ai-workspace-backend"))[0]["Config"]["Env"]
    secret = next(value.split("=", 1)[1] for value in env if value.startswith("APP_JWT_SECRET="))
    users = []
    auth = None
    try:
        for index in range(2):
            username = "review_" + uuid.uuid4().hex[:16]
            user_id = sql_insert_id(f"INSERT INTO sys_user(username,password,nickname,status,auth_epoch,create_time,update_time) VALUES('{username}','disabled-test-password','review acceptance',1,1,NOW(),NOW())")
            users.append(user_id)
            if index == 0:
                auth = token(user_id, username, secret)
        model = request("/chat/model/list", auth)[0]["modelName"]
        request("/memory/extract", auth, {"llm_config": {"api_base": "http://127.0.0.1:8001"}}, expect=400)
        request("/memory/extract", auth, {"scopeType": "global", "model": "missing-review-model", "messages": []}, expect=400)
        print("PASS public Memory provider override and missing model rejected")
        safe = run_workflow(auth, graph("code", {"expression": "len([1,2]) + sum([3,4])"}))
        assert json.loads(safe["output"]) == 9, "safe expression wrong result"
        webhook_acceptance(auth, safe["workflowId"])
        run_workflow(auth, graph("code", {"expression": "fail.__globals__['__builtins__']"}), expect="FAILED")
        run_workflow(auth, graph("http", {"url": "http://127.0.0.1:8001/health/live", "method": "GET"}), expect="FAILED")
        print("PASS reliable workflow: allowed expression, sandbox escape blocked, loopback HTTP blocked, idempotent acceptance")
        foreign = sql_insert_id(f"INSERT INTO kb_knowledge_base(kb_name,status,create_by) VALUES('review foreign','ACTIVE',{users[1]})")
        workflow = request("/workflow/add", auth, {"name": "review foreign", "definition": graph("rag", {"kbId": str(foreign)})})
        request(f"/workflow/{workflow['id']}/run", auth, {"input": "test"}, headers={"Idempotency-Key": uuid.uuid4().hex}, expect=403)
        workflow = request("/workflow/add", auth, {"name": "review model", "definition": graph("llm", {"prompt": "OK"}), "model": "missing-review-model"})
        request(f"/workflow/{workflow['id']}/run", auth, {"input": "test"}, headers={"Idempotency-Key": uuid.uuid4().hex}, expect=400)
        print("PASS workflow rejects foreign KB and missing registered model before execution")
        session = request("/chat/session/add", auth, {"title": "review acceptance", "modelName": model})
        frames = request("/chat/send", auth, {"sessionId": session["id"], "content": "只回复 OK"}, stream=True)
        usages = [f for f in frames if f.get("type") == "usage"]
        assert usages and all(isinstance(f.get("prompt_tokens"), int) for f in usages), "real provider omitted usage"
        log = request("/observability/calls/page", auth)["records"][0]
        assert log["promptTokens"] == sum(f["prompt_tokens"] for f in usages)
        assert log["completionTokens"] == sum(f["completion_tokens"] for f in usages)
        assert log["totalTokens"] == log["promptTokens"] + log["completionTokens"]
        messages = request(f"/chat/session/{session['id']}/messages", auth)
        assert messages[-1]["tokenCount"] == log["completionTokens"]
        assert messages[-1]["replyToMessageId"] == messages[-2]["id"]
        request("/chat/send", auth, {"sessionId": session["id"], "content": "只回复 OK",
                                     "regenerateMessageId": messages[-1]["id"]}, stream=True)
        regenerated = request(f"/chat/session/{session['id']}/messages", auth)
        assert len(regenerated) == 2 and regenerated[1]["replyToMessageId"] == regenerated[0]["id"]
        assert regenerated[1]["id"] != messages[-1]["id"]
        print("PASS real provider Chat SSE, message persistence and prompt/completion accounting")
        kb = request("/kb/add", auth, {"kbName": "review empty owned KB"})
        rag_session = request("/rag/session/add", auth, {"kbId": kb["id"], "title": "review RAG", "modelName": model})
        rag_frames = request("/rag/chat", auth, {"sessionId": rag_session["id"], "question": "只回复 OK"}, stream=True)
        source_index = next(i for i, f in enumerate(rag_frames) if f.get("type") == "sources")
        token_index = next(i for i, f in enumerate(rag_frames) if f.get("token"))
        assert source_index < token_index, "RAG sources did not precede tokens"
        rag_usages = [f for f in rag_frames if f.get("type") == "usage"]
        assert rag_usages and all(isinstance(f.get("prompt_tokens"), int) for f in rag_usages)
        rag_messages = request(f"/rag/session/{rag_session['id']}/messages", auth)
        assert rag_messages[-1]["tokenCount"] == sum(f["completion_tokens"] for f in rag_usages)
        assert rag_messages[-1]["replyToMessageId"] == rag_messages[-2]["id"]
        print("PASS real provider RAG SSE source ordering, usage and message persistence")
        run_workflow(auth, graph("rag", {"kbId": str(kb["id"]), "question": "只回复 OK"}), model)
        agent = request("/agent/add", auth, {"name": "review agent", "systemPrompt": "只回复 OK", "model": model, "tools": "[]", "mcpServers": "[]", "enabled": 1})
        run_workflow(auth, graph("agent", {"agentId": str(agent["id"]), "input": "Reply OK"}), model)
        run_workflow(auth, graph("llm", {"prompt": "只回复 OK"}), model)
        print("PASS real provider reliable workflow LLM and authorized nested RAG/Agent")
        sql(f"INSERT INTO llm_call_log(user_id,module,model_name,status,prompt_tokens,completion_tokens,total_tokens,cost,create_time) VALUES({users[0]},'chat','acceptance-unknown','FAILED',NULL,NULL,NULL,NULL,NOW());")
        summary = request("/observability/cost/summary", auth)
        assert summary["unknownCalls"] >= 1
        assert summary["failedCalls"] == summary["errorCalls"] >= 1
        assert summary["avgLatencyMs"] == summary["avgLatency"]
        assert summary["promptTokens"] + summary["completionTokens"] == summary["totalTokens"] > 0
        browser_acceptance(auth)
    finally:
        if users:
            ids = ",".join(map(str, users))
            sql(f"DELETE FROM webhook_event WHERE endpoint_id IN (SELECT id FROM webhook_endpoint WHERE create_by IN ({ids}));")
            sql(f"DELETE FROM webhook_endpoint WHERE create_by IN ({ids});")
            # Only this invocation's temporary users/resources are selected.
            for table in ["chat_message", "rag_message"]:
                parent = "chat_session" if table == "chat_message" else "rag_session"
                sql(f"DELETE FROM {table} WHERE session_id IN (SELECT id FROM {parent} WHERE user_id IN ({ids}));")
            for table in ["workflow_run_event", "workflow_run_step", "workflow_approval"]:
                sql(f"DELETE FROM {table} WHERE run_id IN (SELECT id FROM workflow_run WHERE user_id IN ({ids}));")
            sql(f"DELETE FROM async_operation WHERE aggregate_type='WORKFLOW_RUN' AND aggregate_id IN (SELECT id FROM workflow_run WHERE user_id IN ({ids}));")
            for table in ["workflow_run", "chat_session", "rag_session", "llm_call_log"]:
                sql(f"DELETE FROM {table} WHERE user_id IN ({ids});")
            for table in ["workflow", "agent", "kb_knowledge_base"]:
                sql(f"DELETE FROM {table} WHERE create_by IN ({ids});")
            sql(f"DELETE FROM sys_user WHERE id IN ({ids});")
            print("CLEANUP temporary acceptance users and resources removed; existing data preserved")


if __name__ == "__main__":
    main()
