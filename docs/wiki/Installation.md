# Встановлення / Installation

## Передумови / Requirements

- Windows 10/11 with Docker Desktop
- NVIDIA GPU for Whisper (recommended)
- Android TV / Android 9+
- API keys for Claude and, optionally, ElevenLabs

## 1. Налаштування ПК / PC setup

```powershell
cp .env.example .env
docker compose up -d --build
curl http://127.0.0.1:8000/health
```

Set `ZHUZHYK_TOKEN`, `ANTHROPIC_API_KEY`, and optionally `ELEVENLABS_API_KEY`.
Keep every key only in `.env`.

## 2. Збірка Android / Android build

```powershell
cd android
.\gradlew.bat assembleDebug
```

Install with ADB:

```powershell
adb connect <TV-LAN-IP>:5555
adb -s <TV-LAN-IP>:5555 install -r app\build\outputs\apk\debug\app-debug.apk
```
