FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

RUN useradd -u 1000 -m app \
 && python -m venv /opt/venv \
 && /opt/venv/bin/pip install --no-cache-dir "yt-dlp[default,curl-cffi]" \
 && chown -R app:app /opt/venv \
 && mkdir -p /media && chown app:app /media

# YouTube needs a JavaScript runtime to unlock its video URLs; Deno is yt-dlp's default
COPY --from=denoland/deno:bin /deno /usr/local/bin/deno

ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 CACHE_DIR=/media
COPY --chmod=755 entrypoint.sh /app/entrypoint.sh
COPY server.py /app/server.py

USER app
EXPOSE 8000
ENTRYPOINT ["/app/entrypoint.sh"]
