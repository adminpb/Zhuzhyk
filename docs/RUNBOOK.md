# Жужик / Zhuzhyk — Runbook

Специфікація продукту — `readme.md` у корені (README.md поруч не створювати: Windows не розрізняє регістр).

## Що де лежить

| Шлях | Що це |
|---|---|
| `backend/` | FastAPI-сервер: Claude, сесії, REST + WebSocket |
| `backend/app/contract.py` | контракт API v1 (емоції, жести, стани) |
| `backend/app/ai/` | виклик Claude та характер Жужика (`persona.py`) |
| `frontend/` | сторінка TV-клієнта: 3D-обличчя, міміка, мережа (вона ж — браузерний перегляд) |
| `android/` | Kotlin APK для Xiaomi MiTV-MSSP2 (WebView + нативні TTS/STT) |
| `docs/api-contract.md` | REST, WebSocket і JS-міст |
| `docker-compose.yml`, `.env` | запуск сервера на ПК |

## 1. Ключ Claude

1. Відкрийте `.env` у корені проєкту.
2. Вставте свій ключ у рядок `ANTHROPIC_API_KEY=` (без лапок).
3. Ключ нікому не пересилайте і в чат не вставляйте: він живе тільки на ПК і в контейнері.

`ZHUZHYK_TOKEN` у `.env` уже згенеровано — це пароль між TV і сервером. Його вводять в Settings на телевізорі.
Старий `ZHUZHYK_TOKEN` тимчасово приймається для сумісності.

## 2. Запуск сервера

```powershell
cd Zhuzhyk   # the folder you cloned the repo into
docker compose up -d --build     # зібрати і запустити
docker compose logs -f backend   # журнал
docker compose restart backend   # після зміни .env
docker compose down              # зупинити
```

Перевірка: `curl http://127.0.0.1:8000/health` → `{"status":"ok",...}`.

## 3. Перегляд у браузері

```
http://<PC-LAN-IP>:8000/?token=<ZHUZHYK_TOKEN>&debug=1
```

`debug=1` показує панель з FPS і кнопками емоцій/жестів для перевірки міміки.

## 4. Мережа

- ПК — порт `8000`, TV — адреса в домашній мережі. Підставте реальні адреси своєї LAN.
- TV бачить порт 8000 на ПК (перевірено 16.12.2026). Якщо колись перестане — швидше за все, Windows Firewall; правило (PowerShell від адміністратора):

```powershell
New-NetFirewallRule -DisplayName "Zhuzhyk backend 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private
```

- Сервер не виставляти в інтернет: тільки домашня LAN.

## 5. Тести backend

```powershell
cd Zhuzhyk\backend
python -m venv .venv                      # один раз
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest -q
```

## 6. TV по adb

```powershell
adb connect <TV-LAN-IP>:5555
adb -s <TV-LAN-IP>:5555 logcat -s ZHUZHYK chromium
```
