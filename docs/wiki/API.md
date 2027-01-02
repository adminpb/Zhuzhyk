# API і протокол / API Protocol

The full source of truth is [API Contract](../api-contract.md).

## Authentication

Protected REST requests use the following header.

```text
Authorization: Bearer <ZHUZHYK_TOKEN>
```

WebSocket connections use `?token=<ZHUZHYK_TOKEN>`.

## Core endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/api/version` | Public release version |
| GET | `/api/config` | Authenticated client configuration |
| POST | `/api/chat` | Text chat |
| POST | `/api/stt` | WAV to text and speaker metadata |
| POST | `/api/speak` | ElevenLabs streaming speech |
| GET | `/api/session/{session_id}` | Session data |
| WS | `/ws` | Real-time events |
| WS | `/ws/ears` | PC microphone commands and events |

## Compatibility

`SHUSHYK_TOKEN` is temporarily accepted as an alias. New deployments should use
`ZHUZHYK_TOKEN`.
