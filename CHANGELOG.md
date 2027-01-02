# Changelog

All notable changes to Zhuzhyk are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/). The version itself lives in the `VERSION` file.

Усі помітні зміни Жужика записуються тут. Формат - [Keep a Changelog](https://keepachangelog.com/uk/1.1.0/),
версії - [семантичні](https://semver.org/lang/uk/). Сама версія живе у файлі `VERSION`.

## [Unreleased]

## [2.5.0] - 2027-01-02

### Added / Додано

- ⚡ Прості прохання Жужик виконує на ПК сам, без Claude: час, дата, таймери, будильник, одна лампа. Усе, що він зрозумів
  не до кінця, цілком іде до Claude. `LOCAL_COMMANDS=false` повертає все до Claude, а `LOCAL_ONLY=true` вимикає запити
  бекенду до Claude й ElevenLabs.
  Time, date, timers, the alarm and single lights are handled on the PC without the model. What the rules do not fully
  understand goes to Claude. Optional model-free mode.
- 🔑 Окремий доступ для кожного пристрою: одноразовий QR для браузера, власний токен для TV, перегляд і відкликання на ПК.
  Потрібна HTTPS-адреса вдома ([як налаштувати](https://github.com/adminpb/Zhuzhyk/blob/main/docs/devices.md)). Спільний `ZHUZHYK_TOKEN` працює, як і раніше.
  One-time QR pairing for browsers, per-TV tokens, listing and revocation on the PC. Needs HTTPS at home; the shared
  token keeps working.

## [2.4.2] - 2027-01-02

### Changed / Змінено

- ⏲️ Таймер, що закінчився, дзвенить і нагадує про себе до чотирьох разів, кожні 30 секунд, поки його не почують. Досить
  сказати «Стоп» чи «Чую», звернутися до Жужика з будь-чим іншим, натиснути OK або торкнутися екрана. Раніше він казав це
  лише раз, і з іншої кімнати таймер можна було пропустити.
  A finished timer chimes and repeats up to four times, every 30 seconds, until somebody says «стоп», talks to him,
  presses OK or touches the screen. It used to be said only once.

### Fixed / Виправлено

- Під музику «Жужику, наступного тижня буде дощ?» більше не перемикає пісню. Сама «наступна» перемикає, щойно ясно, що
  далі нічого не сказано; «далі» й «наступна пісня» спрацьовують одразу, як і раніше. (Вуха на ПК: перезапустіть `ears`.)
  Over music a question that begins with «наступного…» no longer skips the song. Restart `ears` on the PC.

## [2.4.1] - 2027-01-02

### Fixed / Виправлено

- ТВ шукає новий APK при запуску, після пробудження і кожні чотири години у відкритому застосунку. Пасивне прослуховування через `ears` більше не блокує пропозицію. ПК типово перевіряє реліз кожні 240 хвилин. Для переходу оновіть Compose та сервіс `updater`.
  TV checks on start, resume and every four hours. The PC updater also defaults to four hours.
- Скажіть «Жужику, оновись», «Перевір оновлення» чи «Яка в тебе версія?» або натисніть **Перевірити оновлення** в налаштуваннях ТВ. Жужик повідомляє про завантаження й помилки. На старому APK перезапустіть застосунок і зачекайте хвилину.
  Voice and remote checks report progress and failures. Restart older TV apps once to discover this release.
- ТВ звіряє підпис APK з установленим застосунком, пакет, версію та SHA-256. Голос не запускає інсталятор. Підтвердьте оновлення пультом і в Android.
  TV checks the signing certificate and requires on-screen confirmation.

## [2.4.0] - 2027-01-02

### Added / Додано

- Браузерний клієнт для ПК і телефону має форму підключення, чат і кнопку виходу.
  TV має пріоритет для спільних сигналів. За його відсутності їх озвучує видима вкладка.
  Desktop and mobile browsers share a chat client. A connected TV takes priority for household alerts.
- До шести іменованих таймерів зберігаються на ПК. Під час будильника скажіть «Ще п'ять хвилин»
  або «Я вже встав». Тиша не вимикає сигнал.
  Up to six named countdowns survive restarts. Wake-up supports explicit replies and snoozing.
- Спільний список покупок, місця речей, голосові записки, перевірка перед виходом і одноразові
  нагадування Home Assistant описані в [посібнику](docs/household.md).
  The household guide covers shopping, item locations, spoken notes, departure checks and sensor reminders.

- 💡 Жужик знає всі 180 режимів LED-стрічки на WLED (через Home Assistant): які справді чують музику мікрофоном
  стрічки, а які рухаються самі, і що пасує до танців, джазу, затишного вечора, свят чи сну. Сам підбирає режим, палітру,
  швидкість, силу і яскравість. «Поверни як було» повертає попереднє світло. Різке блимання вмикає лише на пряме прохання.
  He knows all 180 modes of a WLED light (through Home Assistant): which ones really hear the music and what suits the
  moment. He picks the mode, palette, speed, intensity and brightness himself, and can put the light back as it was.

### Changed / Змінено

- ⏭️ Під музику «Жужику, далі», «пауза» чи «стоп» виконує одразу, не чекаючи тиші: раніше, коли в кімнаті говорили,
  він міг слухати до 15 секунд. Інші прохання, як і раніше, дослуховує до кінця. (Вуха на ПК.)
  Over music «next», «pause» or «stop» after his name are obeyed at once, without waiting for the room to go quiet.

### Fixed / Виправлено

- Палітра, швидкість і сила WLED враховують `HA_EXCLUDE` та належність до конкретного пристрою.
  WLED controls honor exclusions and require a matching device ID.
- Оновлення потребує підтвердження версії працюючого сервера й готовності сервісу голосу.
  Тест прогнозу має фіксовану дату. CI запускає тести оновлення й інтерфейсу.
  The updater checks live services. Weather tests use a fixed date and CI covers updater and frontend behavior.
- Уточнено запуск, налаштування мікрофона й контракт API. Журнали інструментів не містять їхніх аргументів
  і результатів. Ротаційні журнали та локальні дані виключено з контексту збірки.
  Setup and API docs now match the services. Tool logs omit arguments and results, and Docker excludes runtime data.

## [2.3.0] - 2026-12-23

### Added / Додано

- ✋ Проба, вимкнена (`EARS_BARGE_DB=99` лише вчиться й пише в лог; менше число вмикає): перебити Жужика голосом. Поки він говорить, вуха на ПК слухають, чи не заговорив хтось поверх нього. Тоді
  він одразу замовкає і слухає, ім'я не потрібне. Якщо то був шум, доказує речення. Його голос вуха впізнають за
  копією, яку дає сервер; перші фрази лише вчать їх, як він звучить у кімнаті. `EARS_BARGE`, `EARS_BARGE_DB`.
  A trial, off by default: he can be interrupted by voice (PC ears only): he goes quiet at once and listens; after a mere noise he finishes
  the sentence. The first phrases only teach the ears how he sounds in the room.
- 🔄 Сторінка оновлюється сама: коли на ПК з'являється новіша, Жужик перезавантажує її в тиху хвилину й не вітається
  вдруге. Перезапускати застосунок не треба. Сторінка, що не запустилася, щохвилини пробує знову.
  The page reloads itself at a quiet moment when the PC has a newer one, without greeting again.
- 🎵 Музика: попроси своїми словами, що хочеш почути, і Жужик сам обере пісні, знайде їх у YouTube Music та ввімкне в
  застосунку YouTube на телевізорі (твій обліковий запис). Далі добирає схоже, без годинних міксів. Поки грає,
  вуха на ПК чекають лише на його ім'я: «Жужику, далі», «пауза», «стоп» або будь-яке прохання; на час розмови пісня
  стає на паузу. Пам'ятає, що пропустили й що дослухали (`data/music`). Потрібен застосунок 2.3.0.
  Music: ask in your own words; he picks the songs, finds them in YouTube Music and plays them in the TV's YouTube
  app. Meanwhile the PC ears wait only for his name, and the song pauses while you talk. Needs the app 2.3.0.
- 🕺 Поки грає музика, Жужик танцює в кутку поверх YouTube, у такт пісні: ритм ловить мікрофон на ПК. Під бадьорі пісні
  підстрибує й крутиться, під спокійні погойдується, а коли його кличуть, завмирає і слухає. Телевізору треба один раз
  дозволити малювати поверх інших застосунків (`adb shell appops set com.zhuzhyk.tv SYSTEM_ALERT_WINDOW allow`).
  He dances in the corner over YouTube, to the beat the PC microphone hears. Needs one permission, set once with adb.

### Fixed / Виправлено

- Шум у кімнаті більше не «кличе» Жужика: коротку непевну фразу незнайомим голосом розпізнавання перечитує без підказки
  його імені. Room noise no longer calls him by name.
- Після глибокого сну телевізора сторінка сама помічає мертве з'єднання й відкриває нове, замість довіку «думати».
  After the TV's deep sleep the page notices a dead connection and opens a new one.

## [2.2.0] - 2026-12-20

### Added / Додано

- 🎙️ Вуха на ПК самі налаштовують масив ReSpeaker при кожному запуску (`EARS_DSP=quiet`): без шумозаглушення,
  штучного фонового шуму й придушення відлуння - у тихій кімнаті вони лише псують голос для Whisper. Спрямування
  на голос і автопідсилення лишаються. Масив забуває налаштування після вимкнення живлення, тож вони ставляться
  щоразу. Потрібні драйвер libusb-win32 на «SEEED Control» (Zadig) і pyusb.
  The PC ears set the ReSpeaker's processing at every start: no noise suppression, comfort noise or echo
  suppression in a quiet room; the beamformer and gain control stay.
- 🧭 Напрям кожної фрази: масив чує, звідки голос, і Жужик пише кут у лог. З `EARS_TV_FILTER=1` фраза з боку
  телевізора (`EARS_TV_DOA`, напр. `130-185`) без імені Жужика - це телевізор, навіть у 30 секундах після відповіді.
  Поки фільтр вимкнений: спершу дивимось кути в логах.
  The direction of each phrase is logged; with EARS_TV_FILTER=1 phrases from the TV's side without his name are
  ignored, even in the answer window.

## [2.1.1] - 2026-12-19

### Fixed / Виправлено

- 🔐 Оновлення на телевізорі більше не губиться на екрані дозволу. Раніше «Оновити» відкривало список
  «Невідомі джерела», підказку ховали налаштування, повторне OK вимикало перемикач, а після «Назад» нічого не
  відбувалось до наступного запуску. Тепер віконце спершу пояснює, що натиснути, підказка висить і поверх
  налаштувань, а якщо оновлення не встановилось (дозволу нема або встановлення скасоване) - Жужик питає ще раз.
  The update no longer gets lost on the TV's permission screen: the dialog explains it first, a hint shows over
  it, and the dialog asks again when nothing was installed.

## [2.1.0] - 2026-12-19

### Added / Додано

- 🆕 Вікно «Доступна нова версія»: «Оновити», «Деталі» (що нового в цій версії) і «Пізніше». Керується пультом:
  ←/→ між кнопками, OK, ↑/↓ гортають опис.
  An update dialog with Update, Details (what is new) and Later, driven by the remote.

### Changed / Змінено

- 🔁 Оновлення перевіряються лише раз при запуску: ПК - коли стартує Docker (`UPDATE_INTERVAL_MIN=0`, можна
  повернути періодичну перевірку), телевізор - коли відкривається застосунок. Раніше - щопівгодини та кожні 6 годин.
  Updates are checked once at start (PC and TV), not every 30 minutes and 6 hours.

## [2.0.2] - 2026-12-19

### Fixed / Виправлено

- 🔇 Whisper більше не будить Жужика вигаданим іменем: фрази лише з імен, двічі й більше («Жужика Жужика»,
  «Жужик Жужик, Вовчик Жужика Жужика»), які він «чує» в шумі, відкидаються. Одне «Жужику!» працює.
  Name-only phrases Whisper makes up from noise no longer wake him; a single call still does.
- 🙏 На голе «Дякую.» без імені він не відповідає (Whisper вигадує його з тиші).
  A bare «Дякую.» without his name gets no answer.

## [2.0.1] - 2026-12-19

### Fixed / Виправлено

- 😴 «Жужику, спи» - і він спить, доки не покличуть на ім'я. Раніше у свята вдень він через 10 хвилин
  сам вставав прикрашати домівку; тепер так буває лише тоді, коли він задрімав сам.
  Sent to bed, he sleeps until called by name; only a nap of his own ends by itself in the holidays.

## [2.0.0] - 2026-12-19

### Changed / Змінено

- 🏷️ Латинська назва знову **Zhuzhyk** (як за офіційною транслітерацією «Жужик»), а не Shushyk: застосунок
  `com.zhuzhyk.tv`, образи `ghcr.io/<owner>/zhuzhyk-*`, проєкт Compose `zhuzhyk`, змінні `ZHUZHYK_*`,
  APK `zhuzhyk-<версія>.apk`.
  The Latin name is Zhuzhyk again (the official transliteration of «Жужик»), not Shushyk.

### Upgrading / Як оновитись

- Телевізор: застосунок має нову назву пакета, тож сам не оновиться. Встанови `zhuzhyk-2.0.0.apk`,
  введи в налаштуваннях IP ПК і токен, потім видали старий «Shushyk» (`com.shushyk.tv`).
  TV: the package name changed, so install `zhuzhyk-2.0.0.apk` by hand, then remove `com.shushyk.tv`.
- ПК: у `.env` перейменуй `SHUSHYK_TOKEN` на `ZHUZHYK_TOKEN` (старе ім'я поки теж читається), потім
  `docker compose -p shushyk down` і `docker compose up -d`. Пам'ять і голоси в `data/` лишаються.
  PC: rename `SHUSHYK_TOKEN` to `ZHUZHYK_TOKEN` in `.env` (the old name still works), then restart the stack.

## [1.1.0] - 2026-12-19

### Added / Додано

- 🏠 Розумний дім: Жужик бачить пристрої Home Assistant і керує ними голосом, а автоматизації HA можуть
  попросити його щось сказати (`rest_command` → `/api/announce`). `HA_INCLUDE` / `HA_EXCLUDE` - що він бачить.
  Smart home: Shushyk sees and runs Home Assistant devices; HA automations can make him speak.
- 🧹 Пилосос: «попилосось вітальню, два рази» - прибирання вибраних кімнат за мапою Roborock.
  Robot vacuum: cleans chosen rooms from the Roborock map, with repeats.
- 💰 Жужик знає, скільки коштує: Anthropic, ElevenLabs і разом, за місяць і за день.
  Shushyk knows what he costs: Anthropic, ElevenLabs and in total, per month and per day.
- 🐕 Спільна пам'ять дому: те, що знає вся родина (наприклад, про Сімбу), а не лише один голос.
  A shared home memory for what the whole family knows.
- 🎤 Слухає через мікрофон на ПК (ReSpeaker), без пульта; хвильки - лише коли мікрофон відкритий.
  Listens through a PC microphone; ripples show only while the mic is open.
- 🎄 Святкове оздоблення: гілочка з кульками, що гойдаються, гірлянда, шапочка; удень він прикрашає домівку.
  Святкова іконка й банер застосунку.
  Holiday decorations, a festive app icon and banner.
- 🎭 Справжні настрої замість постійної радості, голос змінює тон.
  Real moods instead of constant cheer; the voice follows the tone.

### Changed / Змінено

- ⚡ Модель Claude - Sonnet 5.5 (за замовчуванням), пошук в інтернеті - лише на вимогу, список дому
  без службових сутностей: кожна репліка вчетверо дешевша.
  Claude Sonnet 5.5 by default, web search on demand, a leaner house list: each turn costs about a quarter.
- 💾 Історія розмови обрізається половиною за раз, а не по репліці: кеш Claude не переписується щоразу.
  Стан пристроїв - лише тих, про які питають. У логах видно запис у кеш.
  The conversation is trimmed by half at once so Claude's cache is not rewritten every turn;
  device states only for the devices asked about; cache writes are logged.
- 🏷️ Zhuzhyk → Shushyk скрізь (старі встановлення працюють).
  Renamed Zhuzhyk to Shushyk everywhere.

### Fixed / Виправлено

- Не прокидається від свого імені, «почутого» в тиші, і не чує сам себе.
  No more waking to his name heard in silence or to his own voice.
- Розмови, що падали на пам'яті, збереженій до перейменування; вуха ПК переживають перезапуск сервера.
  Conversations failing on memory saved before the rename; the PC ears survive a server restart.

## [1.0.0] - 2026-12-17

### Added / Додано

- 🐝 Жужик - анімований 3D-джмелик-домовичок для Android TV: міміка, жести, витівки, сон і пробудження.
  Shushyk - an animated 3D bumblebee companion for Android TV: expressions, gestures, antics, sleep and wake-up.
- 🗣️ Голосова розмова з Claude, власний голос (ElevenLabs) з рухом губ, розпізнавання мови (Whisper на GPU)
  і голосів людей. Voice chat with Claude, his own voice with lip sync, speech recognition and speaker recognition.
- 🌦️ Справжня погода, сезонний фон, настінний годинник, календар і будильник.
  Real weather, seasonal scenery, wall clock, calendar and alarm clock.
- 🔄 Автооновлення: ПК підтягує нові Docker-образи, телевізор сам завантажує і пропонує встановити новий APK.
  Auto-update: the PC pulls new Docker images, the TV downloads a new APK and offers to install it.
- 🏷️ Версія в кутку екрана (`v.1.0.0`), єдине джерело версії - файл `VERSION`.
  The version in the screen corner (`v.1.0.0`), one source of truth - the `VERSION` file.

[Unreleased]: https://github.com/adminpb/Zhuzhyk/compare/v2.5.0...HEAD
[2.5.0]: https://github.com/adminpb/Zhuzhyk/compare/v2.4.2...v2.5.0
[2.4.2]: https://github.com/adminpb/Zhuzhyk/compare/v2.4.1...v2.4.2
[2.4.1]: https://github.com/adminpb/Zhuzhyk/compare/v2.4.0...v2.4.1
[2.4.0]: https://github.com/adminpb/Zhuzhyk/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/adminpb/Zhuzhyk/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/adminpb/Zhuzhyk/compare/v2.1.1...v2.2.0
[2.1.1]: https://github.com/adminpb/Zhuzhyk/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/adminpb/Zhuzhyk/compare/v2.0.2...v2.1.0
[2.0.2]: https://github.com/adminpb/Zhuzhyk/compare/v2.0.1...v2.0.2
[2.0.1]: https://github.com/adminpb/Zhuzhyk/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/adminpb/Zhuzhyk/compare/v1.1.0...v2.0.0
[1.1.0]: https://github.com/adminpb/Zhuzhyk/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/adminpb/Zhuzhyk/releases/tag/v1.0.0
