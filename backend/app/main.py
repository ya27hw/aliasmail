from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.staticfiles import StaticFiles

from app.api_accounts import router as accounts_router
from app.api_common import Services, current_principal, open_db
from app.api_core import router as core_router
from app.api_devices import router as devices_router
from app.api_mail import router as mail_router
from app.config import LOOPBACK_HOSTS, Settings
from app.crypto import SecretBox
from app.imap_client import connect as imap_connect
from app.simplelogin import SimpleLoginClient

CORS_HEADERS = ["Authorization", "Content-Type"]


def default_sl_factory(base_url: str, api_key: str) -> SimpleLoginClient:
    return SimpleLoginClient(base_url, api_key)


def create_app(settings: Settings, *, imap_factory=None, sl_factory=None) -> FastAPI:
    services = Services(
        settings=settings,
        box=SecretBox(settings.master_key),
        imap_factory=imap_factory or imap_connect,
        sl_factory=sl_factory or default_sl_factory,
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # A send still marked "sending" when the app starts was cut off by a restart.
        with open_db(services) as conn:
            conn.execute("UPDATE sends SET status = 'unknown', error = 'interrupted by restart' "
                         "WHERE status = 'sending'")
            conn.commit()
        yield

    app = FastAPI(title="SimpleLogin Contact Mailer", version="0.1.0", lifespan=lifespan)
    app.state.services = services
    app.state.settings = settings
    if settings.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=list(settings.cors_origins), allow_methods=["*"],
                           allow_headers=["*"], allow_credentials=False)
    if not settings.admin_token:
        # Without a token, only the local app may call the server. A web page on another site can reach
        # a localhost server through DNS rebinding, but its Host header still names that site.
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(LOOPBACK_HOSTS))

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True}

    @app.get("/api/session", dependencies=[Depends(current_principal)])
    def session() -> dict:
        return {"authenticated": True}

    for router in (core_router, accounts_router, mail_router, devices_router):
        app.include_router(router)
    # The built browser app is served last, so the API routes above always win.
    if settings.web_dir is not None and settings.web_dir.is_dir():
        app.mount("/", StaticFiles(directory=settings.web_dir, html=True), name="web")
    return app
