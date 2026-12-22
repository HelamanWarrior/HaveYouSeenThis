#!/bin/sh
# Instagram/Facebook change often and yt-dlp ships fixes quickly: update on every start.
if [ "${YTDLP_AUTO_UPDATE:-true}" = "true" ]; then
  echo "Updating yt-dlp..."
  pip install --no-cache-dir --quiet --upgrade "yt-dlp[default,curl-cffi]" || echo "yt-dlp update failed, using the installed version"
fi
exec python /app/server.py
