# Zhuzhyk auto-updater: docker CLI + compose plugin + a small Python loop (updater.py).
FROM docker:28-cli
RUN apk add --no-cache python3 \
    && (docker compose version >/dev/null 2>&1 || apk add --no-cache docker-cli-compose) \
    && docker compose version
WORKDIR /app
COPY updater.py .
ENV PYTHONUNBUFFERED=1
ENTRYPOINT ["python3", "/app/updater.py"]
