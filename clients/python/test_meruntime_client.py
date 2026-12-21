import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError
from urllib.request import ProxyHandler

from meruntime_client import (
    AuthenticationError,
    IdempotencyConflictError,
    InvalidRequestError,
    MeRuntimeClient,
    OutcomeUnknownError,
    RequestNotFoundError,
    TokenError,
    WaitTimeoutError,
)


TOKEN = "a" * 64


class ApiHandler(BaseHTTPRequestHandler):
    responses = {}
    observed = []

    def _reply(self):
        self.observed.append({
            "method": self.command,
            "path": self.path,
            "token": self.headers.get("x-meruntime-token"),
            "body": self.rfile.read(int(self.headers.get("content-length", "0"))),
        })
        value = self.responses.get(self.path)
        if isinstance(value, list):
            status, payload = value.pop(0)
        elif value:
            status, payload = value
        else:
            status, payload = 404, {"code": "REQUEST_NOT_FOUND", "message": "Not found"}
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    do_GET = _reply
    do_POST = _reply

    def log_message(self, _format, *_args):
        pass


class MeRuntimeClientTests(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.TemporaryDirectory()
        self.token_path = Path(self.home.name) / "api-token"
        self.token_path.write_text(TOKEN, encoding="utf-8")
        ApiHandler.responses = {}
        ApiHandler.observed = []
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), ApiHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        host, port = self.server.server_address
        self.client = MeRuntimeClient(f"http://{host}:{port}", self.token_path, timeout=2)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.home.cleanup()

    def test_check_http_is_a_thin_json_call_with_required_idempotency(self):
        ApiHandler.responses["/api/check"] = (200, {
            "verdict": "GREEN", "status": "EXECUTED", "request_id": "mr_0123456789ab",
        })
        result = self.client.check_http("GET", "https://example.test/status", idempotency_key="read-1")

        self.assertEqual(result.verdict, "GREEN")
        sent = ApiHandler.observed[0]
        self.assertEqual(sent["token"], TOKEN)
        self.assertEqual(json.loads(sent["body"]), {
            "tool": "http_request",
            "method": "GET",
            "url": "https://example.test/status",
            "idempotency_key": "read-1",
        })

    def test_transfer_and_wait_for_yellow(self):
        ApiHandler.responses["/api/check"] = (202, {
            "verdict": "YELLOW", "status": "PENDING", "request_id": "mr_0123456789ab",
        })
        ApiHandler.responses["/api/requests/mr_0123456789ab"] = [
            (200, {"verdict": "YELLOW", "status": "PENDING", "request_id": "mr_0123456789ab"}),
            (200, {"verdict": "YELLOW", "status": "EXECUTED", "request_id": "mr_0123456789ab"}),
        ]
        submitted = self.client.transfer("ES00 DEMO 1", 12.5, "Test", idempotency_key="pay-1")
        completed = self.client.wait_request(submitted.request_id, timeout=1, poll_interval=0.01)

        self.assertEqual(submitted.verdict, "YELLOW")
        self.assertEqual(completed.status, "EXECUTED")
        self.assertEqual(json.loads(ApiHandler.observed[0]["body"])["tool"], "payment_transfer")

    def test_protocol_errors_are_exceptions_never_green(self):
        ApiHandler.responses["/api/check"] = (401, {"code": "UNAUTHORIZED", "message": "Invalid token"})
        with self.assertRaises(AuthenticationError):
            self.client.check_http("GET", "https://example.test", idempotency_key="key-1")

        ApiHandler.responses["/api/check"] = (413, {"code": "INVALID_REQUEST", "message": "Too large"})
        with self.assertRaises(InvalidRequestError):
            self.client.check_http("POST", "https://example.test", body="x", idempotency_key="key-2")

        ApiHandler.responses["/api/check"] = (409, {"code": "IDEMPOTENCY_KEY_REUSED", "message": "Conflict"})
        with self.assertRaises(IdempotencyConflictError):
            self.client.check_http("GET", "https://example.test", idempotency_key="key-3")

    def test_not_found_and_wait_timeout_are_distinct(self):
        with self.assertRaises(RequestNotFoundError):
            self.client.get_request("mr_000000000000")

        ApiHandler.responses["/api/requests/mr_0123456789ab"] = (
            200, {"verdict": "YELLOW", "status": "PENDING", "request_id": "mr_0123456789ab"},
        )
        with self.assertRaises(WaitTimeoutError):
            self.client.wait_request("mr_0123456789ab", timeout=0, poll_interval=0.01)

    def test_unknown_server_outcome_is_returned_as_unknown(self):
        ApiHandler.responses["/api/check"] = (503, {"verdict": "UNKNOWN", "status": "UNKNOWN"})
        result = self.client.check_http("POST", "https://example.test", idempotency_key="unknown-1")
        self.assertEqual(result.verdict, "UNKNOWN")

    def test_lost_post_response_is_unknown_and_keeps_the_idempotency_key(self):
        with patch.object(self.client._opener, "open", side_effect=URLError("offline")):
            with self.assertRaises(OutcomeUnknownError) as raised:
                self.client.check_http("POST", "https://example.test", idempotency_key="retry-same-key")
        self.assertEqual(raised.exception.idempotency_key, "retry-same-key")

    def test_client_only_accepts_the_ipv4_loopback_origin(self):
        with self.assertRaises(InvalidRequestError):
            MeRuntimeClient("http://localhost:4319", self.token_path)
        with self.assertRaises(InvalidRequestError):
            MeRuntimeClient("https://127.0.0.1:4319", self.token_path)
        proxy_handlers = [handler for handler in self.client._opener.handlers if isinstance(handler, ProxyHandler)]
        self.assertEqual(len(proxy_handlers), 1)
        self.assertEqual(proxy_handlers[0].proxies, {})

    def test_missing_token_is_a_client_error(self):
        client = MeRuntimeClient(self.client.base_url, Path(self.home.name) / "missing-token")
        with self.assertRaises(TokenError):
            client.get_request("mr_0123456789ab")


if __name__ == "__main__":
    unittest.main()