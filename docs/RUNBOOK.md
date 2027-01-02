# Жужик / Zhuzhyk — Runbook

Огляд проєкту є в [readme.md](../readme.md). Виконуйте команди в PowerShell з кореня проєкту.

## Що де лежить

| Шлях | Що це |
|---|---|
| `backend/` | FastAPI-сервер: Claude, сесії, REST + WebSocket |
| `backend/app/contract.py` | контракт API v1 (емоції, жести, стани) |
| `backend/app/ai/` | виклик Claude та характер Жужика (`persona.py`) |
| `frontend/` | спільний інтерфейс TV і браузера на ПК та телефоні |
| `android/` | Kotlin APK для Xiaomi MiTV-MSSP2 (WebView + нативні TTS/STT) |
| `voice/` | Whisper і розпізнавання голосів у контейнері |
| `ears/` | необов'язкова програма Windows для USB-мікрофона на ПК |
| `updater/` | перевірка GitHub Releases та оновлення контейнерів `backend` і `voice` |
| `docs/api-contract.md` | REST, WebSocket і JS-міст |
| `docker-compose.yml`, `.env` | запуск сервера на ПК |

## 1. Перше налаштування

Для стандартної конфігурації потрібні Docker Desktop з Linux-контейнерами та відеокарта NVIDIA з доступом із Docker.
Compose запитує один GPU для `voice`. Під час першого запуску Whisper завантажує модель у том `voice-models`.
Для `ears` і тестів потрібен Python (у CI використовується 3.12).

Якщо `.env` ще немає, створіть його й згенеруйте токен.

```powershell
if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
    python -c "import secrets; print(secrets.token_urlsafe(24))"
}
```

- Вставте згенероване значення в `ZHUZHYK_TOKEN` (мінімум 16 символів). Це спільний секрет для TV, браузера та `ears`. Для старих інсталяцій підтримується ім'я `SHUSHYK_TOKEN`.
- Заповніть `ANTHROPIC_API_KEY` для діалогу з Claude. Для ElevenLabs потрібні `ELEVENLABS_API_KEY` та `TTS_VOICE_ID` або вже обраний голос у `data/tts/voice.json`. За відсутності налаштувань ElevenLabs телевізор використовує власний TTS.
- За потреби задайте `OWNER_NAME`, `HOME_CITY` і `TIMEZONE`. Ключі сервісів зберігайте на ПК.

## 2. Запуск сервера

```powershell
docker compose config --quiet
docker compose up -d --build
docker compose ps
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://127.0.0.1:8001/health
```

У `backend` перевірте `status = ok` і `version`, у `voice` — `ok = True`, `stt_model` та `device`. Порт `8001` доступний лише на самому ПК.
Поки модель завантажується, перевіряйте `docker compose logs -f voice`. Для зупинки всіх сервісів виконайте `docker compose down`.

### Зміни конфігурації та оновлення

Після зміни змінних `backend` у `.env` перестворіть його контейнер, щоб процес отримав нові значення.

```powershell
docker compose up -d --force-recreate backend
```

Якщо зміни стосуються кількох сервісів (наприклад, `OWNER_NAME` або `AUTO_UPDATE`), виконайте `docker compose up -d` для всього проєкту. Після зміни токена оновіть його на TV і перезапустіть запущену програму `ears`.

Сам `updater` після правок його коду оновлюється командою `docker compose up -d --build updater`.
За стандартних налаштувань перевірка починається через 90 с після запуску. Після перестворення контейнерів updater до трьох хвилин чекає цільової версії в `backend /health` і готовності `voice /health`.
Повідомлення `update unconfirmed` означає, що перевірку буде повторено в межах ліміту спроб. У режимі `UPDATE_INTERVAL_MIN=0` передбачено до шести спроб за запуск. Переглянути результат можна через `docker compose logs --tail 50 updater`.

### Локальний режим

На версії з [локальними командами](household.md#локальні-українські-команди) задайте `LOCAL_ONLY=true` у `.env`. При цьому `ANTHROPIC_API_KEY` та `ELEVENLABS_API_KEY` для запуску не потрібні. Після змін конфігурації виконайте `docker compose up -d --force-recreate backend`. Якщо на ПК ще старий образ, спочатку зберіть новий із коду потрібної гілки.

Бекенд пропускає Claude, ElevenLabs, зовнішню погоду, NTP та власну перевірку оновлень. Перевірте системний час ПК. Локальний сервер голосу та Home Assistant мають залишатися доступними за адресами `VOICE_URL` і `HA_URL`. Для першого запуску Whisper заздалегідь підготуйте модель. Текст у браузері працює без мікрофона.

`LOCAL_ONLY` стосується бекенду. Окремий контейнер `updater` має свою опцію `AUTO_UPDATE=false`. Android TTS і браузерний диктант залежать від налаштувань ОС та браузера. Для автономної перевірки використовуйте текст або локальний сервер розпізнавання й завантажений голос на TV.

Для перевірки на сторінці напишіть «Котра година?» та довільне питання. У локальному режимі на друге Жужик пояснить доступні команди. Поверніть `LOCAL_ONLY=false` і перестворіть бекенд для відновлення хмарних функцій.

## 3. ПК і телефон

Для нових пристроїв рекомендовано [окремий доступ через QR та відкликання з ПК](devices.md). Наступні кроки описують також сумісний режим зі спільним ключем.

1. На ПК відкрийте `http://localhost:8000/`. Для телефону використовуйте захищене з'єднання з домашнім сервером. HTTP за адресою `http://<PC-LAN-IP>:8000/` передає дані відкритим текстом, тому годиться лише для ізольованої довіреної мережі. Не відкривайте порт в інтернет.
2. Введіть `ZHUZHYK_TOKEN` у полі підключення на своєму пристрої. Не вставляйте токен у посилання чи скриншот. Вкладка зберігає його в `sessionStorage`. Після зміни токена натисніть **Вийти** й підключіться знову.
3. Напишіть фразу або натисніть **Говорити**, якщо доступне розпізнавання в захищеному контексті. Браузер може передавати аудіо своєму провайдеру. Для USB-мікрофона на ПК відкрийте `/?room=1` після запуску `ears`. Тримайте вкладку на передньому плані.
4. Для діагностики відкрийте `/?debug=1` у вже підключеній вкладці. Панель показує FPS, емоції та жести. Поверніться на `/`, щоб написати повідомлення або вийти.

Приклади команд, обмеження й перевірка передачі сигналу є в [посібнику для дому](household.md).

## 4. Мережа

- Встановіть [застосунок Android TV](../android/README.md). Відкрийте MENU і вкажіть локальну IP-адресу ПК, порт `8000` і той самий `ZHUZHYK_TOKEN`.
- Перевірте з іншого пристрою в домашній мережі `http://<PC-LAN-IP>:8000/health`. Якщо локально сервер працює, а Windows Firewall блокує підключення, додайте правило в PowerShell від адміністратора.

```powershell
New-NetFirewallRule -DisplayName "Zhuzhyk backend 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private -RemoteAddress LocalSubnet
```

Сервер розрахований на домашню LAN.

## 5. Мікрофон на ПК (ears)

Під'єднайте USB-мікрофон до ПК. У PowerShell створіть окреме середовище й перегляньте назви аудіопристроїв.

```powershell
python -m venv ears\.venv
.\ears\.venv\Scripts\python.exe -m pip install -r ears\requirements.txt
.\ears\.venv\Scripts\python.exe -m sounddevice
```

У кореневому `.env` задайте `EARS_DEVICE` як частину назви входу (типово `ReSpeaker`). Програма підключається до `EARS_BACKEND_URL=http://127.0.0.1:8000` і читає спільний токен. Записуйте значення `EARS_*` без коментаря в тому самому рядку. Для керування DSP і визначення напрямку на ReSpeaker див. [.env.example](../.env.example).

Запустіть `ears` у власному вікні PowerShell та залиште його відкритим.

```powershell
.\ears\.venv\Scripts\python.exe ears\ears.py
```

1. Перевірте в консолі або `ears/ears.log` повідомлення `microphone:` і `connected to`. Якщо програма чекає на пристрій, звірте `EARS_DEVICE` зі списком входів.
2. Відкрийте Жужика на TV. У журналі `adb logcat` з розділу 7 має з'явитися `PC microphone on`. У браузері це повідомлення видно в консолі за `?room=1`, коли саме ця вкладка озвучує сповіщення. Сервер надсилає сторінці `mic.status` із `{"pc":true}`.
3. Скажіть «Жужику, котра година?» і перевірте `HTTP 200` та `recognized` у журналі `ears` і відповідь на TV. Після `Ctrl+C` сторінка отримує `{"pc":false}` і повертається до вибраного на TV режиму мікрофона.

## 6. Тести

```powershell
python -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt numpy
Push-Location backend
.\.venv\Scripts\python.exe -m pytest -q
Pop-Location
.\backend\.venv\Scripts\python.exe -m pytest -q updater ears
node --test tests/frontend/time.test.mjs
```

Для тестів інтерфейсу використовуйте Node.js 22, як у CI. Перевіряйте зміни з тестовими даними. У журналах TV та `ears` можуть залишитися розпізнані фрази. Перед публікацією прибирайте імена, адреси, токени та зміст розмов.

## 7. Журнал TV через ADB

```powershell
$tvAddress = Read-Host 'IP і порт телевізора (IP:5555)'
adb connect $tvAddress
adb -s $tvAddress logcat -s ZHUZHYK ZHUZHYK-JS ZHUZHYK-TTS ZHUZHYK-STT chromium
```
