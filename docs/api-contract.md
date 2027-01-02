# Жужик / Zhuzhyk API Contract — v1

Версія контракту **1**. Поле `v` є в конвертах WebSocket і в окремих REST-відповідях (`/health`, `/api/config`, `/api/chat`, `/api/session/{session_id}`).
Перелічення визначені в [contract.py](../backend/app/contract.py), маршрути — у [main.py](../backend/app/main.py).

## Авторизація

- Спільний секрет `ZHUZHYK_TOKEN` з `.env` на ПК. Для старих інсталяцій підтримується назва `SHUSHYK_TOKEN`.
- Для захищених REST-маршрутів передайте заголовок `Authorization: Bearer <token>` зі спільним ключем або [токеном пристрою](devices.md). Відмова дає `401`.
- Для окремого пристрою відкрийте `wss://host/ws?auth=device&client=browser` (або `hidden`, `tv` відповідно до ролі). Першим текстовим кадром протягом п'яти секунд надішліть сам токен. Дочекайтеся `session.ready` перед командами. Відкликання, невідповідна роль або недійсний токен завершують сесію з кодом `4401`. Браузерні `mic.*` та `music.*` отримують `forbidden`.
- Спільний ключ для обох WebSocket як і раніше передається в `?token=<ZHUZHYK_TOKEN>`. Неправильний ключ відхиляється ще до прийняття з'єднання. Захищайте журнали проксі.
- Ключ Claude (`ANTHROPIC_API_KEY`) є тільки на сервері; TV і сторінка його ніколи не бачать.

## REST

| Метод | Шлях | Авторизація | Опис |
|---|---|---|---|
| GET | `/health` | ні | `status`, `v`, версія застосунку `version` і час роботи `uptime_s` |
| GET | `/api/version` | ні | `version` і числовий `versionCode` |
| GET | `/api/update` | так | версія для TV, `apk_url`, `sha256`, `notes`, `current`, `enabled`, `status`. Для ручного запиту додайте `?refresh=true` |
| GET | `/api/config` | так | мови, часовий пояс, стани, емоції, `features` (`chat`, `audio`, `memory`, `smart_home`, `tts`), статистика `tts` |
| POST | `/api/pair` | запрошення | Тіло `text/plain` з одноразовим кодом `zp_…`. Відповідь `{"token":"zd_…"}` з `Cache-Control: no-store`. Код діє 300 с, токен 90 діб. `403` без HTTPS, `401` для невірного або використаного коду |
| DELETE | `/api/pair` | токен пристрою | Відкликати свій токен → `{"ok":true}`. Спільний ключ не дає права відкликати інший токен через цей маршрут |
| POST | `/api/chat` | так | `text` (1–4000 символів), необов'язкові `session_id`, `language`, `utterance_id` → `v`, `session_id` і `reply` (AssistantReply) |
| GET | `/api/session/{session_id}` | так | `v`, `session_id`, `language` і `turns`. Невідома сесія дає `404` |
| POST | `/api/stt` | так | WAV → текст, відомості про голос і `utterance_id` |
| GET | `/api/voices` | так | `voices` — список знайомих голосів |
| POST | `/api/speak` | так | текст → потік аудіо з часовими мітками літер |
| POST | `/api/announce` | так | `text` (1–1000 символів), `emotion` і `language` (типово `neutral`, `uk`) → `ok`, `tvs`. Надсилає `announce` відкритим клієнтам |
| GET | `/api/usage` | так | витрати `claude` та статистика `voice` |
| GET | `/api/weather` | так | поточна погода, прогноз, схід і захід сонця, ранкова репліка. Без даних повертає `503` |
| GET | `/api/time` | так | `server_time` (Unix-час у мілісекундах) та `ntp` |
| GET | `/api/alarm` | так | `at` (Unix-час у мілісекундах або `null`), `time`, `message`, `who`, `server_time` |
| POST | `/api/alarm` | так | `time` у форматі `HH:MM` за часом дому, необов'язкові `message` і `who`. Замінює будильник і повертає його стан |
| DELETE | `/api/alarm` | так | скасовує будильник і повертає оновлений стан |
| GET | `/` | ні | браузерний перегляд `frontend/` за ввімкненого `SERVE_FRONTEND` |

### Розпізнавання та озвучення

`POST /api/stt?lang=uk` приймає один WAV (16 кГц, моно) безпосередньо в тілі запиту. Порожнє тіло дає `400`, понад 2 000 000 байтів — `413`, недоступний сервіс голосу — `503`. Без `lang` використовується мова дому.

```json
{"text":"Котра година?","language":"uk","duration":1.8,"speech":1.2,"utterance_id":"u1","speaker":{"name":null,"score":0.0,"best":null}}
```

`duration` і `speech` вимірюються в секундах. `utterance_id` може бути `null`. Якщо він є, передайте його разом з текстом до `/api/chat` або `user.text`, щоб сервер врахував голос. Для прослуховування під час музики `mode=glance` пропускає ідентифікацію голосу, `mode=once` допускає її. Обидва режими пропускають запис кліпу й адаптацію профілю у `voice`.

`POST /api/speak` приймає JSON `{"text":"Привіт!","lang":"uk","speed":1.0}`. Обов'язкове лише `text` (1–4000 символів). При `503` клієнт переходить на вбудований TTS.
Успішна відповідь має тип `application/x-zhuzhyk-speech` і заголовок `X-Zhuzhyk-Pitch`. Кожен кадр складається з байта типу, чотирьох байтів довжини даних (big-endian) і самих даних.

| Тип | Дані |
|---|---|
| `F` | перший кадр, частота дискретизації в Гц, наприклад `{"rate":24000}` |
| `A` | моно PCM, знакові 16-бітні відліки, little-endian |
| `T` | JSON із символами `c` та масивами часу початку `s` і кінця `e` в мс від початку аудіо |
| `Z` | кінець потоку, довжина 0 |

## Локальна обробка

`GET /api/config` повертає `features.local_commands` і `features.local_only`. Обидва шляхи діалогу приймають [локальні команди](household.md#локальні-українські-команди) у тому самому форматі, що й звичайний текст. Зміни надсилають `timers.update` або `alarm.update`, після чого відправник отримує відповідь. Локальний діалог не збільшує лічильник `turns` історії моделі. За `local_only=true` недоступні запити до моделі та хмарне озвучення.

## AssistantReply

```json
{
  "text": "Привіт! Радий тебе бачити.",
  "language": "uk",
  "emotion": "happy",
  "gesture": "small_wave",
  "effect": "none",
  "command": "none",
  "avatar_state": "speaking",
  "speaking_style": "friendly",
  "actions": [],
  "memory_updates": [],
  "home_memory": [],
  "remember_voice": "",
  "alarm_time": "",
  "alarm_message": ""
}
```

| Поле | Значення |
|---|---|
| `language` | ISO 639-1 (`uk`, `en`, `de`, `pl`, …); некоректне → `uk` |
| `emotion` | `neutral`, `happy`, `curious`, `surprised`, `concerned`, `confused`, `playful`, `excited`, `love`, `sad`, `grumpy`, `shy`, `proud`, `scared`, `bored`, `sleepy`, `dizzy` |
| `gesture` | `none`, `nod`, `head_shake`, `head_tilt`, `small_wave`, `look_up`, `shrug`, `hop`, `wiggle`, `shiver`, `sigh`, `giggle`, `bow`, `look_around`, `stretch` |
| `effect` | `none`, `matrix`, `rain`, `moon`, `hyperspace`, `terminator`, `spin`, `dance`, `fly_around`, `peekaboo`, `firefly`, `hairdo`, `propeller`, `lights_off` |
| `command` | `none`, `sleep`, `volume_up`, `volume_down`, `speak_slower`, `speak_faster`, `calm`, `play`, `set_alarm`, `cancel_alarm`, `play_music`, `next_music`, `pause_music`, `resume_music`, `stop_music` |
| `avatar_state` | `idle`, `listening`, `thinking`, `speaking`, `sleeping`, `error` |
| `speaking_style` | `friendly`, `calm`, `excited`, `serious`, `playful` |
| `actions` | список об'єктів, типово `[]` |
| `memory_updates`, `home_memory` | списки фактів для особистої та спільної пам'яті, які обробляє сервер |
| `remember_voice` | ім'я для прив'язки голосу або порожній рядок |
| `alarm_time`, `alarm_message` | час `HH:MM` та репліка будильника для `set_alarm` |

Невідоме значення від моделі сервер замінює на значення за замовчуванням (`neutral`, `none`, …).
Невалідний JSON, відмова моделі або помилка API → резервна відповідь (`emotion: confused` або `concerned`), а не помилка.

## WebSocket `/ws?token=…&session_id=…&client=browser`

Без `session_id` або з невідомим значенням сервер створює нову сесію.
`client` позначає можливості клієнта. Значення `tv` має пріоритет перед `browser`, `hidden` пропускає сповіщення.
Старі клієнти без цього параметра зберігають поведінку TV. У межах одного пріоритету перемагає перше підключення.
Роль керує звуком і не дає додаткових прав доступу. Захищайте журнали проксі, бо адреса WebSocket містить токен.

Конверт (обидва напрямки):

```json
{"v": 1, "type": "user.text", "id": "m1", "payload": {"text": "Привіт!", "language": "uk"}}
```

`id` — необов'язковий рядок для зіставлення запиту з відповіддю. Сервер повертає його для `ping`, `time.ping` і `user.text`. В асинхронних подіях `id` може бути `null`.

### Клієнт → сервер

| type | payload | Відповідь |
|---|---|---|
| `ping` | — | `pong` з тим самим `id` |
| `time.ping` | `{"t0":123}` | `time.pong` |
| `alarm.done` | `at` з поточного будильника | `alarm.update` |
| `alarm.snooze` | `at` поточного сигналу та `minutes` (ціле число 1–60) | `alarm.update` для всіх після збереження або поточний стан лише відправнику за помилки |
| `timers.done` | `{"ids":["…"]}`, до шести ідентифікаторів | `timers.update` після видалення завершених таймерів. Клієнт надсилає це, коли таймер почули або нагадування вичерпано, а не після першого сигналу. Передчасні та невідомі ідентифікатори ігноруються |
| `client.visibility` | `{"hidden":true}` або `{"hidden":false}` від браузера | повторний вибір пристрою для сповіщень |
| `user.text` | `text`, необов'язкові `language`, `utterance_id`, `interrupted` (вимовлений фрагмент), `woke_after_min` | `avatar.state` (thinking), потім `assistant.response` |
| `mic.listen` | `lang` і `mode` (`push`, `follow`, `wake`, `room`) | `mic.event` від мікрофона на ПК |
| `mic.stop`, `mic.cancel`, `mic.handsfree_off` | `{}` | завершити запис, скасувати його або припинити автоматичне прослуховування |
| `mic.speaking`, `mic.spoken` | `{"strict":false}` на початку озвучення, `{}` після завершення | повідомлення для `ears` про відтворення голосу |
| `music.cmd` | `{"name": "start" \| "next" \| "pause" \| "play" \| "stop" \| "returned"}` | `music.play` / `music.key` / `music.end` |
| `music.state` | `{"active": true}` — чи справді щось грає (відповідь на `music.check`) | — |

### Сервер → клієнт

| type | payload |
|---|---|
| `session.ready` | `session_id`, `language`, `tz`, `default_language`, `page` (відбиток сторінки), `primary` (початкове право озвучення) та `timers` (такий самий формат, як у `timers.update`) |
| `output.primary` | `{"active":true}` або `{"active":false}`. Браузер чекає призначення перед озвученням будильника, таймерів та оголошень |
| `timers.update` | повний список `{"server_time":1800000000000,"items":[{"id":"…","name":"Чай","at":1800000180000}]}`. Обидва часи в мс Unix, завершені таймери доступні до п'яти хвилин |
| `page.version` | `page` з новим відбитком сторінки |
| `weather.update` | як `GET /api/weather`, при підключенні за наявності даних і після оновлення |
| `alarm.update` | як `GET /api/alarm`, при підключенні та зміні стану |
| `announce` | `text`, `emotion` та `language` з `POST /api/announce` або одноразового спостереження Home Assistant |
| `mic.status` | `{"pc":true}`, коли підключено `ears`, `{"pc":false}` при відключенні. Початкове значення за відсутності події — `false` |
| `mic.event` | вкладені `type` та `payload`, див. нижче |
| `pong` | `{}` |
| `time.pong` | отриманий `t0` та `server_time` у мс |
| `avatar.state` | `{"state", "emotion"}` |
| `assistant.response` | `AssistantReply` |
| `music.play` | `{"id", "title", "artist", "seconds"}` — відкрити пісню в застосунку YouTube; черга живе на ПК (`app/music.py`) |
| `music.key` | `{"key": "play" \| "pause"}` |
| `music.check` | `{}` — раз на 15 с, поки грає |
| `music.end` | `{"front"}` — музика скінчилась; `front`: Жужик повертається на екран |
| `error` | `{"code", "message"?}` |

Коди помилок: `bad_message` (не v1-конверт / не JSON), `empty_text`, `busy` (ще обробляється попередній `user.text`), `unknown_type`.

## Мікрофон ПК через `/ws/ears?token=…`

Процес [ears.py](../ears/ears.py) відкриває окреме WebSocket-з'єднання з таким самим конвертом v1. Нове з'єднання замінює попереднє (код `4000`). Телевізор працює через `/ws`.

1. Сервер передає запити `mic.listen`, `mic.stop`, `mic.cancel`, `mic.handsfree_off`, `mic.speaking`, `mic.spoken` як відповідні `ears.*`. Для музики він надсилає `ears.music` з `{"on":true}` або `{"on":false}`, а для розпізнавання власного голосу — `ears.ref` із `rate` або фрагментом `pcm` у Base64.
2. Програма надсилає WAV до `POST /api/stt` і повертає події `stt.*` або `music.*` у `mic.event`. Сервер пересилає їх сторінці, яка слухає. Наприклад, результат виглядає так

```json
{"v":1,"type":"mic.event","payload":{"type":"stt.result","payload":{"text":"Привіт","utterance_id":"u1","speaker":{"name":null}}}}
```

3. Якщо мікрофон недоступний під час запису, сторінка отримує `stt.error` з кодом `-503` та `stt.end` усередині `mic.event`.

## Android JS-міст (TV-клієнт)

Сторінка `frontend/` працює і в браузері, і у WebView APK. У WebView доступний нативний міст.

### JS → Kotlin: `window.ZhuzhykNative`

| Метод | Опис |
|---|---|
| `getConfig()` | JSON-рядок налаштувань з екрана Settings (адреса бекенду, токен, мова, якість, субтитри, debug) |
| `getDeviceInfo()` | JSON-рядок: модель, API level, версія WebView, RAM тощо (діагностика) |
| `speak(text, lang, id)` | озвучити через `/api/speak` або вбудований TTS |
| `stopSpeaking()` | зупинити озвучення (barge-in) |
| `listen(lang)`, `listenMode(lang, mode)` | запис для `/api/stt` або Android SpeechRecognizer для виклику кнопкою. Режими без пульта — `follow` та `wake` |
| `stopListening()` | зупинити розпізнавання |
| `adjustVolume(direction)`, `setVolume(level)`, `changeSpeechRate(delta)` | гучність TV і темп мовлення |
| `scheduleAlarm(tvEpochMs, trustedAt)`, `cancelAlarm()`, `takePendingAlarm()` | резервний будильник Android, час у мс |
| `dance(mode, festive)`, `danceBeat(bpm, ageMs, calm)` | анімація поверх YouTube та синхронізація з ритмом |
| `appVersion()`, `appVersionCode()`, `takeJustUpdated()` | версія, числовий код і перший запуск після оновлення |
| `checkUpdate()`, `checkAfterWake()`, `pendingUpdate()`, `ackUpdate()`, `canInstallUpdates()`, `installUpdate()` | ручна перевірка, відкладена після пробудження, готовий APK, підтвердження події, дозвіл та інсталятор |
| `playMusic(id)`, `musicKey("play" \| "pause")`, `musicActive()`, `endMusic(front)` | пісні в застосунку YouTube на ТВ (з 2.3.0) |
| `openSettings()` | відкрити нативний екран налаштувань |
| `log(level, message)` | записати в logcat |

### Kotlin → JS: `window.zhuzhykNative(type, payload)`

| type | payload |
|---|---|
| `tts.ready` | готовність TTS / доступні мови |
| `tts.start` | `{id}` |
| `tts.word` | `{id, start, end}` — межі слова в тексті (для lip-sync) |
| `tts.align` | `{id, c, s, e}` — символи й мітки часу з кадру `T` |
| `tts.done` | `{id}` |
| `tts.error` | `{id, message}` |
| `stt.ready` | мікрофон готовий слухати |
| `stt.begin` | користувач почав говорити |
| `stt.level` | `{rms}` — рівень сигналу |
| `stt.partial` | `{text}` |
| `stt.processing` | запис передано на розпізнавання |
| `stt.result` | `text`, для серверного розпізнавання також можливі `utterance_id` та `speaker` |
| `stt.error` | `{code, message}` |
| `stt.end` | кінець фрази |
| `alarm.ring` | `at` — час спрацювання будильника |
| `remote.voice` | натиснуто голосову кнопку пульта |
| `update.status` | `code` та `version` під час ручної перевірки. Стани `checking`, `busy`, `downloading`, `current`, `configuration`, `disabled`, `network`, `unauthorized`, `unavailable`, `rate_limited`, `invalid`, `download` |
| `update.ready` | APK пройшов перевірки HTTPS, SHA-256, пакета, версії та підпису. Поля `version`, `versionCode`, `notes` і `manual` |
| `update.permission`, `update.denied`, `update.error` | запит дозволу, відмова або помилка встановлення |
| `music.failed`, `music.returned` | на ТВ немає YouTube; Жужика відкрили пультом посеред пісні |
| `lifecycle` | `{state}` — `pause` / `resume` |
| `config.changed` | нові налаштування після екрана Settings |

## Версіонування

Несумісна зміна (перейменування поля, зміна семантики) → `v: 2`; нові необов'язкові поля та нові типи подій додаються в межах `v: 1`. Клієнт має ігнорувати невідомі `type` і поля.

### Сумісність перевірки версії

Від 2.4.1 `GET /api/update` повертає `status`. Тільки `ok` означає успішну перевірку. При `unavailable` або `rate_limited` версія може бути з кешу чи належати серверу. При `disabled` пошук вимкнений. Старі клієнти ігнорують нове поле. Сервер об’єднує одночасні перевірки. Параметр `refresh=true` скорочує звичайний термін кешування до 90 секунд і враховує обмеження GitHub.

Команди версії та оновлення в новій сторінці ТВ викликають локальний місток. У браузері та старому вбудованому інтерфейсі відповідає бекенд через `user.text` або `/api/chat` з `command=none`. Голосова команда не підтверджує інсталяцію.
