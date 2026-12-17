# Архітектура / Architecture

```mermaid
flowchart LR
    TV[Android TV / Kotlin] -->|REST, WebSocket| PC[Windows PC / Docker]
    TV --> WEB[WebView / Three.js]
    PC --> STT[Whisper]
    PC --> AI[Claude]
    PC --> TTS[ElevenLabs]
    PC --> MEMORY[Local memory]
    TTS -->|PCM + F/A/T/Z| TV
```

## Відповідальності / Responsibilities

- **Android TV:** UI, audio, microphone, settings, native bridge, updates.
- **Frontend:** character rig, expressions, lip-sync, acts, subtitles.
- **Backend:** authentication, sessions, AI, memory, weather, alarm, TTS.
- **Voice:** speech recognition and speaker identification.
- **Updater:** Docker and APK update discovery.
