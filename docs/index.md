# 🐝 Жужик / Zhuzhyk

<p align="center">
  <img src="assets/zhuzhyk-logo.png" alt="Zhuzhyk" width="300">
</p>

**Жужик працює на Android TV та в браузері ПК і телефону.**
**Zhuzhyk runs on Android TV and in desktop and mobile browsers.**

## Що вміє Жужик / What it does

- Голосова розмова / voice chat
- ElevenLabs TTS streaming and Android fallback
- Точний lip-sync / precise lip-sync
- Whisper / speaker recognition
- Пам'ять і контекст / memory and context
- Погода, годинник, календар і будильник / weather, clock, calendar, alarm
- Таймери, покупки, місця речей і голосові повідомлення / timers, shopping, item locations and spoken notes
- Емоції, анімація та витівки / expressions, animation, and antics
- Автооновлення / automatic updates

## Технології / Technologies

`Android TV` · `Kotlin` · `WebView` · `Three.js` · `Python` · `FastAPI`
`Docker Compose` · `Claude` · `ElevenLabs` · `Whisper` · `WebSocket`
`GitHub Actions` · `Home Assistant`

## Документація / Documentation

- [README](../readme.md)
- [Runbook](RUNBOOK.md)
- [Жужик удома / Household guide](household.md)
- [Архітектура / Architecture](wiki/Architecture.md)
- [API contract](api-contract.md)
- [Android TV client](../android/README.md)
- [Wiki mirror](wiki/Home.md)
- [Changelog](../CHANGELOG.md)
- [License](../LICENSE)

## Швидкий старт / Quick start

Почніть із [встановлення](wiki/Installation.md) та [налаштування токена, ключів і мікрофона](RUNBOOK.md).
The default Compose stack requires NVIDIA GPU access for `voice`. Configure `.env` before starting Docker.

<p align="right"><b>© 2026 Volodymyr Havryliuk</b></p>
