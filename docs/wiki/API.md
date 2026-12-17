# API і протокол / API Protocol

The full source of truth is [API Contract](../api-contract.md).

## Authentication

REST requests use:

```text
Authorization: Bearer <SHUSHYK_TOKEN>
```

WebSocket connections use `?token=<SHUSHYK_TOKEN>`.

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

`SHUSHYK_TOKEN` is temporarily accepted as an alias. New deployments should use
`SHUSHYK_TOKEN`.
