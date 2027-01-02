import hmac

from fastapi import Depends, Header, HTTPException, Request, WebSocket, status

from .config import Settings, get_settings
from .devices import LOOPBACK


def secure(connection: Request | WebSocket) -> bool:
    return connection.url.scheme in ("https", "wss") or (
        connection.url.hostname in LOOPBACK and connection.client is not None and connection.client.host in LOOPBACK
    )


def token_ok(given: str | None, settings: Settings) -> bool:
    return bool(given) and hmac.compare_digest(given.encode(), settings.zhuzhyk_token.encode())


def require_token(
    request: Request,
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> None:
    given = authorization[7:] if authorization and authorization.lower().startswith("bearer ") else None
    if token_ok(given, settings):
        return
    if given and secure(request) and request.app.state.devices.role(given):
        return
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid or missing token")
