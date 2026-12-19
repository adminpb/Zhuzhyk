# API і протокол / API Protocol

The full source of truth is [API Contract](../api-contract.md).

## Authentication

REST requests use:

```text
Authorization: Bearer <ZHUZHYK_TOKEN>
```

WebSocket connections use `?token=<ZHUZHYK_TOKEN>`.

## Core endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/api/config` | Public client configuration |
| POST | `/api/chat` | Text chat |
| POST | `/api/speak` | ElevenLabs streaming speech |
| GET | `/api/session/{id}` | Session data |
| WS | `/ws` | Real-time events |

## Compatibility

`ZHUZHYK_TOKEN` is temporarily accepted as an alias. New deployments should use
`ZHUZHYK_TOKEN`.
