"""Identify through the real AI library, against a stand-in for each provider's API.

A LiteLLM update that changes how requests are built, or how answers are read, fails here.
The browser tests cover the OpenAI format; these cover the providers with their own formats.
"""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO

import pytest
from PIL import Image

from conftest import auth_cookies_isolated
from stowge.helpers.ai_providers import run_llm_validation
from stowge.models import LLMConfig

ANSWER = json.dumps({"candidates": [
    {"unknown": False, "name": "Label printer", "description": "Prints labels.", "confidence": 0.9, "evidence": "Logo"},
]})

REPLIES = {
    "anthropic": {
        "id": "msg_1", "type": "message", "role": "assistant", "model": "stand-in",
        "content": [{"type": "text", "text": ANSWER}], "stop_reason": "end_turn", "stop_sequence": None,
        "usage": {"input_tokens": 1, "output_tokens": 1},
    },
    "gemini": {
        "candidates": [{"index": 0, "finishReason": "STOP", "content": {"role": "model", "parts": [{"text": ANSWER}]}}],
        "usageMetadata": {"promptTokenCount": 1, "candidatesTokenCount": 1, "totalTokenCount": 2},
    },
}
MODELS = {"anthropic": "anthropic/claude-3-5-sonnet-latest", "gemini": "gemini/gemini-2.5-flash"}


@pytest.fixture
def provider_api():
    """A local HTTP server that records requests and answers with `state["reply"]`."""
    state = {"reply": {}, "status": 200, "calls": []}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            state["calls"].append({"path": self.path, "headers": dict(self.headers), "body": body.decode()})
            payload = json.dumps(state["reply"]).encode()
            self.send_response(state["status"])
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    state["url"] = f"http://127.0.0.1:{server.server_port}"
    yield state
    server.shutdown()
    server.server_close()


def _jpeg() -> BytesIO:
    buffer = BytesIO()
    Image.new("RGB", (64, 48), (200, 30, 30)).save(buffer, "JPEG")
    buffer.seek(0)
    return buffer


def _identify(client, isolated_db, provider: str, api_base: str):
    cookies = auth_cookies_isolated(isolated_db, "identify_providers@example.com", role="admin")
    with isolated_db() as db:
        config = LLMConfig(
            name=provider, provider=provider, model=MODELS[provider], api_key="not-a-real-key",
            api_base=api_base, is_default=1, evidence_enabled=1,
        )
        db.add(config)
        db.commit()
        config_id = config.id
    return client.post(
        f"/api/identify?mode=three&llm_id={config_id}",
        cookies=cookies,
        files={"images": ("photo.jpg", _jpeg(), "image/jpeg")},
    )


@pytest.mark.parametrize("provider", sorted(REPLIES))
def test_identify_sends_the_photo_and_reads_the_answer(isolated_client, isolated_db, provider_api, provider):
    provider_api["reply"] = REPLIES[provider]

    response = _identify(isolated_client, isolated_db, provider, provider_api["url"])

    assert response.status_code == 200, response.text
    assert response.json()["ai"]["candidates"] == json.loads(ANSWER)["candidates"]
    assert len(provider_api["calls"]) == 1
    call = provider_api["calls"][0]
    assert "not-a-real-key" in json.dumps(call["headers"]) + call["path"]
    assert MODELS[provider].split("/")[1] in call["path"] + call["body"]
    assert "helping inventory items" in call["body"]
    assert "image/jpeg" in call["body"]
    assert "/9j/" in call["body"], "the photo itself was sent, as base64 JPEG"


@pytest.mark.parametrize("provider", sorted(REPLIES))
def test_identify_reports_a_provider_refusal(isolated_client, isolated_db, provider_api, provider):
    provider_api["status"] = 400
    provider_api["reply"] = {"error": {"type": "invalid_request_error", "message": "stand-in refusal"}}

    response = _identify(isolated_client, isolated_db, provider, provider_api["url"])

    assert response.status_code == 502
    assert "stand-in refusal" in response.text


@pytest.mark.parametrize("provider", sorted(REPLIES))
def test_the_key_check_reaches_the_provider(provider_api, provider):
    provider_api["reply"] = REPLIES[provider]

    assert run_llm_validation(MODELS[provider], "not-a-real-key", provider_api["url"]) == ANSWER[:160]
    assert len(provider_api["calls"]) == 1
