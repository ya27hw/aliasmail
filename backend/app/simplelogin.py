from __future__ import annotations

import time
from dataclasses import dataclass
from email.utils import formataddr
from typing import Any

import httpx

MAX_PAGES = 1000


class SimpleLoginError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"SimpleLogin returned {status}: {message}")
        self.status = status
        self.message = message


@dataclass(frozen=True)
class ContactResult:
    contact_id: int
    reverse_alias_address: str
    existed: bool


class SimpleLoginClient:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        transport: httpx.BaseTransport | None = None,
        max_retries: int = 3,
    ) -> None:
        self._http = httpx.Client(
            base_url=base_url.rstrip("/"),
            headers={"Authentication": api_key},
            timeout=20.0,
            transport=transport,
        )
        self._max_retries = max_retries

    def close(self) -> None:
        self._http.close()

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        for attempt in range(self._max_retries + 1):
            resp = self._http.request(method, path, **kwargs)
            if resp.status_code == 429 and attempt < self._max_retries:
                time.sleep(float(resp.headers.get("Retry-After", "1")))
                continue
            if resp.status_code >= 400:
                raise SimpleLoginError(resp.status_code, resp.text[:200])
            return resp.json()
        raise SimpleLoginError(429, "rate limited after retries")

    def _paginate(self, path: str, key: str) -> list[dict]:
        out: list[dict] = []
        for page in range(MAX_PAGES):
            data = self._request("GET", path, params={"page_id": str(page)})
            batch = data.get(key, [])
            if not batch:
                return out
            out.extend(batch)
        raise RuntimeError(f"pagination for {path} did not terminate")

    def user_info(self) -> dict:
        return self._request("GET", "/api/user_info")

    def list_aliases(self) -> list[dict]:
        return self._paginate("/api/v2/aliases", "aliases")

    def list_contacts(self, alias_id: int) -> list[dict]:
        return self._paginate(f"/api/aliases/{alias_id}/contacts", "contacts")

    def ensure_contact(self, alias_id: int, contact_email: str, display_name: str = "") -> ContactResult:
        contact = formataddr((display_name, contact_email))
        data = self._request("POST", f"/api/aliases/{alias_id}/contacts", json={"contact": contact})
        return ContactResult(
            contact_id=int(data["id"]),
            reverse_alias_address=data["reverse_alias_address"],
            existed=bool(data.get("existed", False)),
        )


def alias_row(raw: dict) -> dict:
    """One SimpleLogin alias as a row: id, address and enabled flag."""
    return {
        "sl_alias_id": int(raw["id"]),
        "email": raw["email"],
        "enabled": 1 if raw.get("enabled", True) else 0,
    }
