# 🐝 Zhuzhyk / Жужик

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/zhuzhyk-hero.svg">
  <img alt="Zhuzhyk - a warm jelly-like bumblebee companion" src="docs/assets/zhuzhyk-hero.svg" width="760">
</picture>

### A warm, bilingual AI companion for Android TV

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

> Жужик — це не просто голосовий асистент. Це маленький цифровий домовичок із характером, пам'яттю, власним голосом і жвавою візуальністю на екрані телевізора.

### ✨ Чому Жужик особливий

| Можливість | Що це означає |
|---|---|
| 🗣️ **Живий голос** | ElevenLabs стрімінг у реальному часі та Google TTS як резерв |
| 👄 **Точний lip-sync** | Кадри F/A/T/Z і точні мітки літер синхронізують губи з голосом |
| 🧠 **Пам'ять та контекст** | Жужик пам'ятає знайомих людей, попередні розмови та контекст дому |
| 🎭 **Емоції й анімація** | Матриця, сон, стрибки, феєрверки, погляд, жестам і відео-спогади |
| 🌦️ **Погода та час** | Реальна погода, сезонне оточення, годинник, календар і будильник |
| 🎤 **Розпізнавання голосів** | Whisper та локальні голосові відбитки допомагають розрізняти домочадців |
| 🏠 **Розумний дім** | Готує інтеграцію з Home Assistant та локальні сценарії |
| 🔄 **Автооновлення** | PC оновлює Docker-сервіси, а Android TV пропонує новий APK |

<div align="center">
  <img alt="Zhuzhyk avatar concept" src="docs/assets/zhuzhyk-avatar.svg" width="320">
</div>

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
    TV --> WEB
    PC --> VOICE
    PC --> AI
    PC --> TTS
    AI <--> CACHE
    TTS -->|F/A/T/Z frames| TV
```

### 🔐 Секрети та приватність

- API-ключі зберігаються лише у `.env` на локальному ПК.
- `.env`, голосові відбитки, пам'ять і кеш не додаються до Git.
- Телевізор отримує спільний локальний токен; він не містить ключі хмарних сервісів.
- ElevenLabs обробляє вибране мовлення у хмарі; це треба врахувати в налаштуваннях приватності.

---

## 🇬🇧 In English

> Zhuzhyk is a small, warm digital house spirit for Android TV: a bilingual AI companion with personality, memory, expressive animation, and a voice of its own.

### ✨ Highlights

- **Character-first UX:** the interface is built around a living 3D companion, not a conventional chat box.
- **Real-time voice:** ElevenLabs streaming with WebSocket/REST fallback and precise lip-sync data.
- **Multilingual:** Ukrainian, English, German, and Polish are supported across the voice pipeline.
- **Local orchestration:** Docker services run on a Windows PC with GPU acceleration.
- **Android TV native shell:** Kotlin, WebView, hardware audio, microphone, updates, launcher, and settings.
- **Warm visual language:** golden rim light, soft matcap shading, seasonal backgrounds, slow fireflies, and juicy motion.
- **Resilient fallback:** built-in Google TTS remains available if the PC or ElevenLabs is unavailable.
- **Automatic updates:** Docker images and Android APK releases keep the TV system current.

### 🚀 Quick start

1. Copy the example settings:
   ```bash
   cp .env.example .env
   ```
2. Set at least:
   ```dotenv
   ZHUZHYK_TOKEN=replace-with-a-long-random-secret
   OWNER_NAME=Your name
   ELEVENLABS_API_KEY=
   ANTHROPIC_API_KEY=
   ```
3. Start the PC services:
   ```bash
   docker compose up -d --build
   ```
4. Open the frontend:
   ```text
   http://localhost:8000
   ```
5. Build and install the Android TV APK:
   ```bash
   cd android
   ./gradlew assembleRelease
   ```

### 📦 Repository layout

```text
Zhuzhyk/
├── android/          # Android TV Kotlin application
├── backend/          # FastAPI gateway, memory, TTS, updates
├── frontend/         # Three.js scene and UI
├── voice/            # Whisper and speaker recognition
├── updater/          # Docker image updater
├── docs/             # architecture and assets
├── .env.example      # documented local configuration
├── docker-compose.yml
└── VERSION           # single source for release versions
```

### 🧪 Quality & development

- Backend tests: `python -m pytest -q`
- Frontend syntax: `node --check`
- Android build: `./gradlew assembleDebug`
- CI: backend tests, updater syntax, frontend syntax, and Android debug build
- Keep the TV build at 30 FPS: verify the real Mali GPU, WebView path, and no debug overlays before release.

### 🖼️ Visual identity

Zhuzhyk uses:

- a round jelly-like body;
- a soft golden matcap highlight;
- a dense up-swept hairstyle;
- warm firefly-like particles;
- suspended jelly droplets;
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
