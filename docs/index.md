# 🐝 Жужик / Zhuzhyk

<p align="center">
  <img src="assets/zhuzhyk-logo.png" alt="Zhuzhyk" width="300">
</p>

**Жужик — персональний багатомовний AI-компаньйон для Android TV.**
**Zhuzhyk is a personalized, multilingual AI companion for Android TV.**

## Що вміє Жужик / What it does

- Голосова розмова / voice chat
- ElevenLabs TTS streaming and Android fallback
- Точний lip-sync / precise lip-sync
- Whisper / speaker recognition
- Пам'ять і контекст / memory and context
- Погода, годинник, календар і будильник / weather, clock, calendar, alarm
- Емоції, анімація та витівки / expressions, animation, and antics
- Автооновлення / automatic updates

## Технології / Technologies

`Android TV` · `Kotlin` · `WebView` · `Three.js` · `Python` · `FastAPI`
`Docker Compose` · `Claude` · `ElevenLabs` · `Whisper` · `WebSocket`
`GitHub Actions` · `Home Assistant`

## Документація / Documentation

- [README](../readme.md)
- [Runbook](RUNBOOK.md)
- [API contract](api-contract.md)
- [Android TV client](../android/README.md)
- [Wiki mirror](wiki/Home.md)
- [Changelog](../CHANGELOG.md)
- [License](../LICENSE)

## Швидкий старт / Quick start

```bash
cp .env.example .env
docker compose up -d --build
cd android
./gradlew assembleDebug
```

<p align="right"><b>© 2026 Volodymyr Havryliuk</b></p>
