# Налагодження / Troubleshooting

## TV cannot reach the PC

1. Confirm both devices are on the same LAN.
2. Check the PC firewall rule for TCP port `8000`.
3. Open `http://<PC-LAN-IP>:8000/health` from the TV/browser.
4. Confirm the TV settings contain the correct host and `SHUSHYK_TOKEN`.

## ElevenLabs returns 503

Check `ELEVENLABS_API_KEY`, the selected voice ID, account credits, and backend logs:

```powershell
docker compose logs -f backend
```

The TV's Google TTS fallback remains available.

## Android build fails

```powershell
cd android
.\gradlew.bat assembleDebug --stacktrace
```

Remove only the Android Gradle cache if dependencies are stale; do not commit `.env`
or build outputs.
