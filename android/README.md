# Жужик / Zhuzhyk — Android TV клієнт

Kotlin-застосунок для Xiaomi MiTV-MSSP2 (Android 9). Повноекранний WebView з обличчям Жужика,
нативні TTS (Google TTS) і SpeechRecognizer (Google Katniss), екран налаштувань під пульт.
UI береться з `../frontend` і під час збирання копіюється в APK (`assets/web/`).

## Збирання

```bash
cd android
./gradlew assembleDebug          # APK: app/build/outputs/apk/debug/app-debug.apk
```

Версії такі ж, як у робочому проєкті shopping: Gradle 9.2.1, AGP 9.0.1, Kotlin 2.2.10, JDK 25
(`org.gradle.java.home` у `gradle.properties`), compileSdk 37, minSdk 28.

## Встановлення на TV

```bash
adb connect <TV-LAN-IP>:5555
adb -s <TV-LAN-IP>:5555 install -r app/build/outputs/apk/debug/app-debug.apk
adb -s <TV-LAN-IP>:5555 shell am start -n com.zhuzhyk.tv/.MainActivity
```

## Налаштування

- Пульт: **MENU** відкриває налаштування (IP ПК, порт, токен, мова, якість, субтитри, debug).
- Щоб не вводити токен пультом (лише debug-збірка):

```bash
adb -s <TV-LAN-IP>:5555 shell am start -n com.zhuzhyk.tv/.MainActivity \
  --es token <ZHUZHYK_TOKEN> --es host <PC-LAN-IP> --ei port 8000
```

- Режим розробки «UI з ПК»: `--ez uiFromPc true`. Тоді сторінка вантажиться з
  `http://<ПК>:8000/index.html?native=1`, і після правок у `frontend/` достатньо перезапустити застосунок.

## Налагодження

```bash
adb -s <TV-LAN-IP>:5555 logcat -s ZHUZHYK ZHUZHYK-JS ZHUZHYK-TTS ZHUZHYK-STT
```

Debug-збірка вмикає віддалений DevTools: `chrome://inspect` у Chrome на ПК (TV у тій самій мережі через adb).

## Міст JS ↔ Android

`window.ZhuzhykNative`: `getConfig()`, `getDeviceInfo()`, `speak(text, lang, id)`, `stopSpeaking()`,
`listen(lang)`, `stopListening()`, `openSettings()`, `log(level, msg)`.
Події від Android: `window.zhuzhykNative(type, payload)` — `tts.ready|start|word|done|error`,
`stt.ready|begin|level|partial|result|error|end`, `lifecycle`, `config.changed`.
