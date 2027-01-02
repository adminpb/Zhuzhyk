# 🐝 Zhuzhyk / Жужик

<div align="center">

<img alt="Жужик — офіційна емблема" src="docs/assets/zhuzhyk-logo.png" width="420">

### A home companion for Android TV, desktop and mobile browsers

**🇺🇦 Ukrainian heart • English ready • Home-first • Privacy by design**

[![Release](https://img.shields.io/github/v/release/adminpb/Zhuzhyk?style=for-the-badge&logo=github&color=ffcc33)](https://github.com/adminpb/Zhuzhyk/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/adminpb/Zhuzhyk/ci.yml?branch=main&style=for-the-badge&logo=github-actions&label=CI&color=4caf50)](https://github.com/adminpb/Zhuzhyk/actions)
[![License](https://img.shields.io/badge/license-Personal%20Use-blueviolet?style=for-the-badge&logo=opensourceinitiative&logoColor=white)](LICENSE)
[![Android](https://img.shields.io/badge/Android%20TV-API%2028+-3DDC84?style=for-the-badge&logo=android&logoColor=white)](https://developer.android.com/tv)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)

**Коротко:** Жужик слухає, розмовляє, пам'ятає, малює емоції на екрані, жартує, прокидається сам і піклується про дім.

**TL;DR:** Zhuzhyk listens, speaks, remembers, animates emotions, tells jokes, wakes itself up, and can help around the home.

</div>

---

## 🇺🇦 Українською

> Жужик — цифровий домовичок із характером, пам'яттю й власним голосом. З ним можна розмовляти на Android TV, писати з телефону й перевіряти домашні таймери на ПК.

[Як підключитися](docs/RUNBOOK.md) · [Приклади команд](docs/household.md) · [Як взаємодіють пристрої](docs/wiki/Architecture.md)

### ✨ Чому Жужик особливий

| Можливість | Що це означає |
|---|---|
| 🗣️ **Живий голос** | ElevenLabs стрімінг у реальному часі та Google TTS як резерв |
| 👄 **Точний lip-sync** | Кадри F/A/T/Z і точні мітки літер синхронізують губи з голосом |
| 🧠 **Пам'ять та контекст** | Жужик пам'ятає знайомих людей, попередні розмови та контекст дому |
| 🎭 **Емоції й анімація** | Матриця, сон, стрибки, феєрверки, погляд, жестам і відео-спогади |
| 🌦️ **Погода та час** | Погода, календар, до шести іменованих таймерів і будильник із голосовим відкладанням |
| 🛒 **Побут** | Спільні покупки, підказки про місце речей та записки для знайомих голосів |
| 🎤 **Розпізнавання голосів** | Whisper та локальні голосові відбитки допомагають розрізняти домочадців |
| 🏠 **Розумний дім** | Перевіряє стан пристроїв Home Assistant, керує ними та озвучує повідомлення |
| 🔄 **Автооновлення** | ПК і ТВ перевіряють релізи кожні 4 години. На ТВ скажіть [«Жужику, оновись»](docs/RUNBOOK.md#зміни-конфігурації-та-оновлення) і підтвердьте встановлення пультом |

### Локальні команди

«Жужику, постав чай на три хвилини» працює без Claude. За `LOCAL_ONLY=true` бекенд відповідає на [підтримувані українські команди](docs/household.md#локальні-українські-команди) без ключів хмарних сервісів. Див. [налаштування](docs/RUNBOOK.md#локальний-режим).

### 🧰 Технології

<p align="center">
  <img src="https://img.shields.io/badge/Kotlin-Android%20TV-7F52FF?style=flat-square&logo=kotlin&logoColor=white" alt="Kotlin">
  <img src="https://img.shields.io/badge/WebView-Chromium-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="WebView">
  <img src="https://img.shields.io/badge/Three.js-3D-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js">
  <img src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python">
  <img src="https://img.shields.io/badge/FastAPI-Backend-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI">
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker">
  <img src="https://img.shields.io/badge/Claude-Anthropic-D97757?style=flat-square&logo=anthropic&logoColor=white" alt="Anthropic Claude">
  <img src="https://img.shields.io/badge/ElevenLabs-TTS-0A0A0A?style=flat-square&logoColor=white" alt="ElevenLabs">
  <img src="https://img.shields.io/badge/Whisper-Speech%20Recognition-74AA9C?style=flat-square&logo=openai&logoColor=white" alt="Whisper">
  <img src="https://img.shields.io/badge/WebSocket-Real%20time-5A29E4?style=flat-square" alt="WebSocket">
  <img src="https://img.shields.io/badge/Home%20Assistant-Smart%20Home-41BDF5?style=flat-square&logo=homeassistant&logoColor=white" alt="Home Assistant">
  <img src="https://img.shields.io/badge/GitHub%20Actions-CI-2088FF?style=flat-square&logo=githubactions&logoColor=white" alt="GitHub Actions">
</p>

### 🏗️ Архітектура

```mermaid
flowchart LR
    TV["📺 Xiaomi MiTV<br/>Android 9 / Kotlin"]
    WEB["🎨 WebView<br/>Three.js"]
    PC["💻 Windows PC<br/>Docker + GPU"]
    VOICE["🎙️ Whisper<br/>speaker recognition"]
    AI["🤖 Claude"]
    TTS["🗣️ ElevenLabs<br/>streaming"]
    CACHE["💾 memory & cache"]

    TV <-->|REST / WebSocket| PC
    Browser["ПК або телефон / браузер"] <-->|REST / WebSocket| PC
    TV --> WEB
    PC --> VOICE
    EARS["USB microphone / ears"] <-->|/ws/ears and /api/stt| PC
    PC --> AI
    PC --> TTS
    PC <--> CACHE
    PC -->|F/A/T/Z frames| TV
```

### 🔐 Секрети та приватність

Для телефона або ПК можна створити одноразовий QR, а для TV — індивідуальний токен. [Прив'язка, HTTPS і відкликання доступу](docs/devices.md).

- API-ключі зберігаються лише у `.env` на локальному ПК.
- `.env`, голосові відбитки, пам'ять і кеш не додаються до Git.
- Токен дає доступ до спільного дому. Вводьте його у формі на довіреному пристрої. Уникайте публічних мереж і не публікуйте журнали зі словами домочадців або адресами WebSocket.
- Claude обробляє репліки й дані інструментів, ElevenLabs може озвучувати відповіді, а браузерний диктант може використовувати зовнішній сервіс.

---

## 🇬🇧 In English

> Zhuzhyk is a little house spirit with a shared home server, an Android TV app and a web client for PCs and phones.

### ✨ Highlights

- **Character-first UX:** the interface is built around a living 3D companion, not a conventional chat box.
- **Real-time voice:** ElevenLabs streaming with WebSocket/REST fallback and precise lip-sync data.
- **Multilingual:** Ukrainian, English, German, and Polish are supported across the voice pipeline.
- **Local orchestration:** Docker services run on a Windows PC with GPU acceleration.
- **Household tools** include named timers, alarm snooze, a shopping list, voice-addressed notes and one-time Home Assistant reminders. Browser alerts need a visible tab.
- **Android TV native shell:** Kotlin, WebView, hardware audio, microphone, updates, launcher, and settings.
- **Warm visual language:** golden rim light, soft matcap shading, seasonal backgrounds, slow fireflies, and lively motion.
- **Resilient fallback:** built-in Google TTS remains available if the PC or ElevenLabs is unavailable.
- **Automatic updates:** Docker images and Android APK releases keep the TV system current.

### 🚀 Quick start

Use Docker Desktop with Linux containers and an NVIDIA GPU available to Docker for `voice`.

1. From the project root, create the settings file if needed and generate a shared token.
   ```powershell
   if (-not (Test-Path .env)) {
       Copy-Item .env.example .env
       python -c "import secrets; print(secrets.token_urlsafe(24))"
   }
   ```
2. In `.env` set `ZHUZHYK_TOKEN` to the generated value and fill in `ANTHROPIC_API_KEY`. ElevenLabs optionally uses `ELEVENLABS_API_KEY` and `TTS_VOICE_ID`.
3. Start the services. Wait for the backend and Whisper to become healthy.
   ```powershell
   docker compose up -d --build
   docker compose ps
   ```
4. Open `http://localhost:8000` on the PC and enter `ZHUZHYK_TOKEN` in the form. See the [runbook](docs/RUNBOOK.md) for phones, the optional USB microphone and configuration changes.
5. Follow the [installation guide](docs/wiki/Installation.md) to build and install the TV app. Enter the PC's LAN IP, port `8000` and the same token in Settings.

### 📦 Repository layout

```text
Zhuzhyk/
├── android/          # Android TV Kotlin application
├── backend/          # FastAPI gateway, memory, TTS, updates
├── frontend/         # Three.js scene and UI
├── voice/            # Whisper and speaker recognition
├── ears/             # optional Windows USB microphone client
├── updater/          # Docker image updater
├── docs/             # architecture and assets
├── .env.example      # documented local configuration
├── docker-compose.yml
└── VERSION           # single source for release versions
```

### 🧪 Quality & development

- Run `python -m pytest -q` from `backend/`. From the project root run `python -m pytest -q updater ears` and `node --test tests/frontend/*.test.mjs`. See [test setup](docs/RUNBOOK.md).
- Frontend syntax: `node --check`
- Android build: `./gradlew assembleDebug`
- CI runs backend, updater and microphone tests, checks frontend scripts and builds a debug APK.
- Keep the TV build at 30 FPS: verify the real Mali GPU, WebView path, and no debug overlays before release.

### 🖼️ Visual identity

Zhuzhyk uses:

- a warm yellow bumblebee head;
- soft brown and yellow striped legs and body;
- a dense up-swept hairstyle;
- warm firefly-like particles;
- translucent fairy wings;
- expressive eyes and a playful smile;
- `30 fps` motion tuned for Mali-470 / WebView.

---

## 📚 Documentation

- [Technical runbook](docs/RUNBOOK.md)
- [API contract](docs/api-contract.md)
- [License](LICENSE)
- [Changelog](CHANGELOG.md)

## 🏷️ Hashtags

`#Zhuzhyk` `#Жужик` `#AndroidTV` `#AICompanion` `#Threejs` `#FastAPI`
`#ElevenLabs` `#ClaudeAI` `#Whisper` `#Docker` `#Kotlin`
`#UkraineMade` `#MadeInUkraine` `#ЦифровийДомовичок` `#РозумнийДім`

---

<div align="center">

### Built with warmth, curiosity, and too much personality.

**© 2026 Volodymyr Havryliuk**

</div>
