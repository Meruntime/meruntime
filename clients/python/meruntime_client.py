"""Thin standard-library client for the local Me Runtime HTTP API."""

from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class MeRuntimeError(Exception):
    """Base class for local API and transport errors."""


class TokenError(MeRuntimeError):
    """The local API token is missing or invalid."""


class AuthenticationError(MeRuntimeError):
    """The API rejected the token."""


class InvalidRequestError(MeRuntimeError):
    """The API rejected the request format or endpoint."""


class RequestNotFoundError(MeRuntimeError):
    """The requested runtime record does not exist."""


class IdempotencyConflictError(MeRuntimeError):
    """An idempotency key was reused with a different payload."""


class MeRuntimeConnectionError(MeRuntimeError):
    """The local API could not be reached."""


class OutcomeUnknownError(MeRuntimeConnectionError):
    """A POST response was lost; retry only with the same idempotency key."""

    def __init__(self, idempotency_key: str, message: str = "The outcome is unknown; do not retry with a different idempotency key."):
        super().__init__(message)
        self.idempotency_key = idempotency_key


class WaitTimeoutError(MeRuntimeError):
    """Polling timed out; the request remains queryable by request_id."""

    def __init__(self, request_id: str):
        super().__init__(f"Timed out waiting for request {request_id}; query it again instead of resubmitting.")
        self.request_id = request_id


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, _request, _fp, _code, _message, _headers, _new_url):
        return None


@dataclass(frozen=True)
class Decision:
    verdict: str
    status: str
    request_id: str | None = None
    status_url: str | None = None
    expires_at: str | None = None
    rule: str | None = None
    result: dict[str, Any] | None = None
    error: dict[str, Any] | None = None

    @classmethod
    def from_json(cls, payload: dict[str, Any]) -> Decision:
        return cls(
            verdict=str(payload.get("verdict", "UNKNOWN")),
            status=str(payload.get("status", "UNKNOWN")),
            request_id=payload.get("request_id"),
            status_url=payload.get("status_url"),
            expires_at=payload.get("expires_at"),
            rule=payload.get("rule"),
            result=payload.get("result"),
            error=payload.get("error"),
        )


class MeRuntimeClient:
    """HTTP-only client; all policy and execution decisions remain in Node."""

    def __init__(
        self,
        base_url: str = "http://127.0.0.1:4319",
        token_path: str | os.PathLike[str] | None = None,
        timeout: float = 70.0,
    ) -> None:
        parsed = urlsplit(base_url)
        if parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or parsed.username or parsed.password:
            raise InvalidRequestError("base_url must use http://127.0.0.1 and cannot contain credentials.")
        if parsed.path not in ("", "/") or parsed.query or parsed.fragment:
            raise InvalidRequestError("base_url must contain only the local origin.")
        self.base_url = base_url.rstrip("/")
        self.token_path = Path(token_path) if token_path is not None else self._default_token_path()
        self.timeout = timeout
        self._opener = build_opener(ProxyHandler({}), _NoRedirectHandler())

    @staticmethod
    def _default_token_path() -> Path:
        home = os.environ.get("MERUNTIME_HOME")
        directory = Path(home).expanduser() if home else Path.home() / ".meruntime"
        return directory / "api-token"

    def _read_token(self) -> str:
        try:
            token = self.token_path.read_text(encoding="utf-8")
        except OSError as exc:
            raise TokenError(f"Could not read the local API token at {self.token_path}.") from exc
        if len(token) != 64 or any(char not in "0123456789abcdef" for char in token):
            raise TokenError("The local API token file is invalid.")
        return token

    @staticmethod
    def _decode(payload: bytes) -> dict[str, Any]:
        try:
            value = json.loads(payload.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise MeRuntimeError("The local API returned an invalid JSON response.") from exc
        if not isinstance(value, dict):
            raise MeRuntimeError("The local API response must be a JSON object.")
        return value

    def _request(self, method: str, path: str, body: dict[str, Any] | None = None, *, idempotency_key: str | None = None) -> Decision:
        headers = {"x-meruntime-token": self._read_token()}
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body, separators=(",", ":")).encode("utf-8")
        request = Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with self._opener.open(request, timeout=self.timeout) as response:
                payload = self._decode(response.read())
        except HTTPError as exc:
            payload = self._decode(exc.read())
            if exc.code >= 500 and payload.get("verdict") == "UNKNOWN":
                return Decision.from_json(payload)
            message = str(payload.get("message", payload.get("code", f"HTTP {exc.code}")))
            if exc.code == 401:
                raise AuthenticationError(message) from exc
            if exc.code == 404:
                raise RequestNotFoundError(message) from exc
            if exc.code == 409:
                raise IdempotencyConflictError(message) from exc
            if 400 <= exc.code < 500:
                raise InvalidRequestError(message) from exc
            raise MeRuntimeError(message) from exc
        except (TimeoutError, URLError, OSError) as exc:
            if method == "POST" and idempotency_key is not None:
                raise OutcomeUnknownError(idempotency_key) from exc
            raise MeRuntimeConnectionError("Could not reach the local Me Runtime API.") from exc
        return Decision.from_json(payload)

    def check_http(self, method: str, url: str, *, body: str | None = None, idempotency_key: str) -> Decision:
        payload: dict[str, Any] = {
            "tool": "http_request",
            "method": method,
            "url": url,
            "idempotency_key": idempotency_key,
        }
        if body is not None:
            payload["body"] = body
        return self._request("POST", "/api/check", payload, idempotency_key=idempotency_key)

    def transfer(self, iban: str, amount_eur: float, concept: str, *, idempotency_key: str) -> Decision:
        return self._request("POST", "/api/check", {
            "tool": "payment_transfer",
            "iban": iban,
            "amount_eur": amount_eur,
            "concept": concept,
            "idempotency_key": idempotency_key,
        }, idempotency_key=idempotency_key)

    def get_request(self, request_id: str) -> Decision:
        return self._request("GET", f"/api/requests/{quote(request_id, safe='')}")

    def wait_request(self, request_id: str, *, timeout: float | None = None, poll_interval: float = 0.5) -> Decision:
        if poll_interval <= 0:
            raise ValueError("poll_interval must be greater than zero")
        deadline = None if timeout is None else time.monotonic() + timeout
        while True:
            decision = self.get_request(request_id)
            if decision.status not in {"RECEIVED", "EVALUATING", "PENDING", "APPROVED", "EXECUTING"}:
                return decision
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise WaitTimeoutError(request_id)
                time.sleep(min(poll_interval, remaining))
            else:
                time.sleep(poll_interval)


__all__ = [
    "AuthenticationError",
    "Decision",
    "IdempotencyConflictError",
    "InvalidRequestError",
    "MeRuntimeClient",
    "MeRuntimeConnectionError",
    "MeRuntimeError",
    "OutcomeUnknownError",
    "RequestNotFoundError",
    "TokenError",
    "WaitTimeoutError",
]