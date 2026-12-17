import hmac

from fastapi import Depends, Header, HTTPException, status

from .config import Settings, get_settings


def token_ok(given: str | None, settings: Settings) -> bool:
    return bool(given) and hmac.compare_digest(given.encode(), settings.shushyk_token.encode())


def require_token(
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> None:
    given = authorization[7:] if authorization and authorization.lower().startswith("bearer ") else None
    if not token_ok(given, settings):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid or missing token")
