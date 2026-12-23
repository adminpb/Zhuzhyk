# Жужик / Zhuzhyk API Contract — v1

Версія контракту: **1** (поле `v` у кожному WebSocket-повідомленні та REST-відповідях).
Джерело правди для перелічень: `backend/app/contract.py`.

## Авторизація

- Спільний секрет `ZHUZHYK_TOKEN` з `.env` на ПК. Для сумісності старий `ZHUZHYK_TOKEN` також приймається.
- REST: заголовок `Authorization: Bearer <ZHUZHYK_TOKEN>`. Без нього або з невірним — `401`.
- WebSocket: `?token=<ZHUZHYK_TOKEN>` у URL (браузер не вміє ставити заголовки на WS). Невірний токен — сервер закриває з'єднання з кодом **4401**.
- Ключ Claude (`ANTHROPIC_API_KEY`) є тільки на сервері; TV і сторінка його ніколи не бачать.

## REST

| Метод | Шлях | Авторизація | Опис |
|---|---|---|---|
| GET | `/health` | ні | `{"status":"ok","v":1,"uptime_s":N}` |
| GET | `/api/config` | так | мови, стани, емоції, `features` (`chat`, `audio`, `memory`, `smart_home`) |
| POST | `/api/chat` | так | тіло `{"text", "session_id"?, "language"?}` → `{"v":1,"session_id","reply":AssistantReply}` |
| GET | `/api/session/{id}` | так | `{"v":1,"session_id","language","turns"}`; невідома сесія — `404` |
| POST | `/api/audio` | так | `501` — аудіо-пайплайн з'явиться на Етапі 4 |
| GET | `/` | ні | статична сторінка `frontend/` (браузерний перегляд TV-клієнта) |

## AssistantReply

```json
{
  "text": "Привіт! Радий тебе бачити.",
  "language": "uk",
  "emotion": "happy",
  "gesture": "small_wave",
  "avatar_state": "speaking",
  "speaking_style": "friendly",
  "actions": [],
  "memory_updates": []
}
```

| Поле | Значення |
|---|---|
| `language` | ISO 639-1 (`uk`, `en`, `de`, `pl`, …); некоректне → `uk` |
| `emotion` | `neutral`, `happy`, `curious`, `surprised`, `concerned`, `confused` |
| `gesture` | `none`, `nod`, `head_shake`, `head_tilt`, `small_wave`, `look_up`, `shrug` |
| `avatar_state` | `idle`, `listening`, `thinking`, `speaking`, `sleeping`, `error` |
| `speaking_style` | `friendly`, `calm`, `excited`, `serious`, `playful` |
| `actions`, `memory_updates` | поки завжди порожні (Етапи 6 і 5) |

Невідоме значення від моделі сервер замінює на значення за замовчуванням (`neutral`, `none`, …).
Невалідний JSON, відмова моделі або помилка API → резервна відповідь (`emotion: confused` або `concerned`), а не помилка.

## WebSocket `/ws?token=…&session_id=…`

`session_id` необов'язковий: без нього або з невідомим створюється нова сесія.

Конверт (обидва напрямки):

```json
{"v": 1, "type": "user.text", "id": "m1", "payload": {}}
```

`id` — довільний ідентифікатор клієнта; сервер повертає його у відповідях на це повідомлення.

### Клієнт → сервер

| type | payload | Відповідь |
|---|---|---|
| `ping` | — | `pong` з тим самим `id` |
| `user.text` | `{"text": "...", "language"?: "uk"}` | `avatar.state` (thinking), потім `assistant.response` |
| `music.cmd` | `{"name": "start" \| "next" \| "pause" \| "play" \| "stop" \| "returned"}` | `music.play` / `music.key` / `music.end` |
| `music.state` | `{"active": true}` — чи справді щось грає (відповідь на `music.check`) | — |

### Сервер → клієнт

| type | payload |
|---|---|
| `session.ready` | `{"session_id", "language", "page"}` (`page` — відбиток сторінки; новий приходить як `page.version`, і ТВ тихо перезавантажує її) — одразу після підключення |
| `pong` | `{}` |
| `avatar.state` | `{"state", "emotion"}` |
| `assistant.response` | `AssistantReply` |
| `music.play` | `{"id", "title", "artist", "seconds"}` — відкрити пісню в застосунку YouTube; черга живе на ПК (`app/music.py`) |
| `music.key` | `{"key": "play" \| "pause"}` |
| `music.check` | `{}` — раз на 15 с, поки грає |
| `music.end` | `{"front"}` — музика скінчилась; `front`: Жужик повертається на екран |
| `error` | `{"code", "message"?}` |

Коди помилок: `bad_message` (не v1-конверт / не JSON), `empty_text`, `busy` (ще обробляється попередній `user.text`), `unknown_type`.

## Android JS-міст (TV-клієнт)

Сторінка `frontend/` працює і в браузері, і у WebView APK. У WebView доступний нативний міст.

### JS → Kotlin: `window.ZhuzhykNative`

| Метод | Опис |
|---|---|
| `getConfig()` | JSON-рядок налаштувань з екрана Settings (адреса бекенду, токен, мова, якість, субтитри, debug) |
| `getDeviceInfo()` | JSON-рядок: модель, API level, версія WebView, RAM тощо (діагностика) |
| `speak(text, lang, id)` | озвучити через Android TextToSpeech |
| `stopSpeaking()` | зупинити озвучення (barge-in) |
| `listen(lang)` | почати розпізнавання мовлення (Android SpeechRecognizer) |
| `stopListening()` | зупинити розпізнавання |
| `playMusic(id)`, `musicKey("play" \| "pause")`, `musicActive()`, `endMusic(front)` | пісні в застосунку YouTube на ТВ (з 2.3.0) |
| `openSettings()` | відкрити нативний екран налаштувань |
| `log(level, message)` | записати в logcat |

### Kotlin → JS: `window.zhuzhykNative(type, payload)`

| type | payload |
|---|---|
| `tts.ready` | готовність TTS / доступні мови |
| `tts.start` | `{id}` |
| `tts.word` | `{id, start, end}` — межі слова в тексті (для lip-sync) |
| `tts.done` | `{id}` |
| `tts.error` | `{id, message}` |
| `stt.ready` | мікрофон готовий слухати |
| `stt.begin` | користувач почав говорити |
| `stt.level` | `{rms}` — рівень сигналу |
| `stt.partial` | `{text}` |
| `stt.result` | `{text}` |
| `stt.error` | `{code, message}` |
| `stt.end` | кінець фрази |
| `music.failed`, `music.returned` | на ТВ немає YouTube; Жужика відкрили пультом посеред пісні |
| `lifecycle` | `{state}` — `pause` / `resume` |
| `config.changed` | нові налаштування після екрана Settings |

## Версіонування

Несумісна зміна (перейменування поля, зміна семантики) → `v: 2`; нові необов'язкові поля та нові типи подій додаються в межах `v: 1`. Клієнт має ігнорувати невідомі `type` і поля.
