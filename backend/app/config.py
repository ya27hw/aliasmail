from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


LOOPBACK_HOSTS = ("127.0.0.1", "localhost")

# Origins that may call the API from a browser: the desktop shell and the local dev server.
# The opaque origin "null" is left out, because any sandboxed page on any site can send it.
DEFAULT_LOCAL_CORS = (
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8795",
    "http://127.0.0.1:8795",
)


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    master_key: str
    admin_token: str = ""
    bind_host: str = "127.0.0.1"
    bind_port: int = 8795
    web_dir: Path | None = None
    cors_origins: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if any(origin == "*" for origin in self.cors_origins):
            raise ValueError("SCM_CORS_ORIGINS may not contain a wildcard")

    @property
    def db_path(self) -> Path:
        return self.data_dir / "app.db"

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> "Settings":
        source = os.environ if env is None else env
        master_key = source.get("SCM_MASTER_KEY", "")
        admin_token = source.get("SCM_ADMIN_TOKEN", "")
        bind_host = source.get("SCM_BIND_HOST", "127.0.0.1")
        if not master_key:
            raise ValueError("SCM_MASTER_KEY is not set")
        if admin_token and len(admin_token) < 32:
            raise ValueError("SCM_ADMIN_TOKEN must be at least 32 characters")
        if not admin_token and bind_host not in LOOPBACK_HOSTS:
            raise ValueError("Without SCM_ADMIN_TOKEN the server may only listen on 127.0.0.1 or localhost")
        raw_origins = source.get("SCM_CORS_ORIGINS", "")
        origins = tuple(item.strip() for item in raw_origins.split(",") if item.strip())
        if not origins:
            origins = DEFAULT_LOCAL_CORS
        web_dir = source.get("SCM_WEB_DIR")
        return cls(
            data_dir=Path(source.get("SCM_DATA_DIR", "./data")),
            master_key=master_key,
            admin_token=admin_token,
            bind_host=bind_host,
            bind_port=int(source.get("SCM_BIND_PORT", "8795")),
            web_dir=Path(web_dir) if web_dir else None,
            cors_origins=origins,
        )
