# Встановлення / Installation

## Передумови / Requirements

- Windows 10/11 with Docker Desktop
- NVIDIA GPU available to Docker. The default Compose file reserves one GPU for `voice`.
- Python for token generation, the optional USB microphone and local tests
- A WebGL-capable desktop or phone browser, or Android TV / Android 9+
- API keys for Claude and, optionally, ElevenLabs

## 1. Налаштування ПК / PC setup

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Before starting Docker, set `ZHUZHYK_TOKEN` (a random secret of at least 16 characters) and `ANTHROPIC_API_KEY` in `.env`.
For ElevenLabs, set `ELEVENLABS_API_KEY` and `TTS_VOICE_ID` or select a voice in `data/tts/voice.json`.
See the [runbook](../RUNBOOK.md) for token generation, changing settings, and the optional `ears` microphone process.

```powershell
docker compose config --quiet
docker compose up -d --build
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://127.0.0.1:8001/health
```

Wait for `status = ok` on port 8000 and `ok = True` on 8001. Whisper can take a while on first startup.

## 2. ПК і телефон / Desktop and phone

Open `http://localhost:8000/` on the host or use a trusted secure connection from your phone.
Enter `ZHUZHYK_TOKEN` in the connection form. Keep the tab visible for alerts.
See the [runbook](../RUNBOOK.md) for browser voice input and signing out.

## 3. Збірка Android / Android build

Install Android SDK platform 37 and check the JDK path in `android/gradle.properties`.

```powershell
cd android
.\gradlew.bat assembleDebug
```

Install with ADB:

```powershell
$tvAddress = Read-Host 'TV IP and port (IP:5555)'
adb connect $tvAddress
adb -s $tvAddress install -r app\build\outputs\apk\debug\app-debug.apk
```

Open MENU in the app, then enter the PC's LAN address, port `8000` and `ZHUZHYK_TOKEN`.
