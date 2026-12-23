"""HaveYouSeenThis media service.

Downloads Instagram / Facebook / Pinterest / YouTube videos with yt-dlp into a cache folder, so the TV can play
them as a plain full-screen <video> instead of the platform's embed. nginx serves the
finished files from the shared cache volume (with range requests); this service only
answers one call:

    GET /media/api/prepare?url=<reel link>
      -> {"status": "working"}                       download started / in progress
      -> {"status": "ready", "src": "/media/files/<id>.mp4"}
      -> {"status": "error", "error": "..."}
    plus "meta": {"title", "by", "duration"} as soon as yt-dlp has read the video's details

Security:
  * Only the TV calls this API, so it requires the host key (HOST_KEY) in the X-Hyst-Key header.
    Outsiders can't use the server (and its cookies) as a downloader.
  * yt-dlp may only use its Instagram / Facebook / Pinterest extractors. Its "generic" extractor
    follows arbitrary redirects (e.g. l.facebook.com/l.php?u=http://192.168.1.1/...), which would
    let a link reach the home network. Share/short links are expanded here instead, one redirect
    at a time, and every hop must stay on Instagram / Facebook / Pinterest.
  * Cache file names are an HMAC of the link with the host key, so they can't be guessed.
"""
import glob
import hashlib
import hmac
import json
import os
import re
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import yt_dlp
from yt_dlp.extractor import gen_extractor_classes

CACHE = os.environ.get("CACHE_DIR", "/media")
TMP = os.path.join(CACHE, ".tmp")
PUBLIC = os.environ.get("PUBLIC_PREFIX", "/media/files/")
PORT = int(os.environ.get("PORT", "8000"))
MAX_DURATION = int(os.environ.get("MAX_DURATION", "600"))          # seconds
MAX_FILESIZE = int(os.environ.get("MAX_FILESIZE_MB", "300")) * 1024 * 1024
MAX_HEIGHT = int(os.environ.get("MAX_HEIGHT", "1920"))
CACHE_HOURS = float(os.environ.get("CACHE_HOURS", "24"))
CACHE_MAX_MB = int(os.environ.get("CACHE_MAX_MB", "5000"))
WORKERS = int(os.environ.get("WORKERS", "2"))
MAX_PENDING = int(os.environ.get("MAX_PENDING", "40"))
ERROR_RETRY_SECS = 90
COOKIES = os.environ.get("COOKIES_FILE", "/cookies/cookies.txt")
HOST_KEY = os.environ.get("HOST_KEY", "").strip()
# The only yt-dlp extractors allowed (exact IE names). Never the "generic" one.
SAFE_EXTRACTORS = ("Instagram", "facebook", "facebook:reel", "Pinterest", "youtube")  # "youtube" = single videos/Shorts only
SAFE_IES = [ie for ie in gen_extractor_classes() if ie.IE_NAME in SAFE_EXTRACTORS]
BROWSER_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-Dest": "document",
}
ALLOWED = ("instagram.com", "instagr.am", "facebook.com", "fb.watch", "fb.com", "pin.it", "youtube.com", "youtu.be")
PINTEREST = re.compile(r"(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$")  # pinterest.com, .ca, .co.uk, co.pinterest.com …

jobs = {}  # id -> {"status": "working"|"error", "error": str, "t": float}
lock = threading.Lock()
slots = threading.Semaphore(WORKERS)
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def allowed(url):
    try:
        u = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    ok = any(host == d or host.endswith("." + d) for d in ALLOWED) or PINTEREST.search(host)
    return u.scheme in ("http", "https") and bool(ok)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


PIN_PATH = re.compile(r"/pin/(?:[\w-]+--)?(\d+)")


def canonical(url):
    """The link if a safe extractor handles it directly (Pinterest pins normalized), else None."""
    u = urllib.parse.urlsplit(url)
    if PINTEREST.search((u.hostname or "").lower()):
        m = PIN_PATH.search(u.path)
        return f"https://www.pinterest.com/pin/{m.group(1)}/" if m else None
    return url if any(ie.suitable(url) for ie in SAFE_IES) else None


def expand(url):
    """Resolve share/short links (facebook.com/share/…, fb.watch/…, pin.it/…) to a direct video link.

    Follows redirects one hop at a time; every hop must stay on an allowed site. Stops at the
    first link a safe extractor handles (Pinterest's last hop bounces signed-out visitors).
    """
    opener = urllib.request.build_opener(_NoRedirect)
    for _ in range(6):
        if not allowed(url):
            raise RuntimeError("The link redirected away from the supported sites")
        direct = canonical(url)
        if direct:
            return direct
        req = urllib.request.Request(url, headers=BROWSER_HEADERS)
        try:
            with opener.open(req, timeout=15) as r:
                loc = r.headers.get("Location")
        except urllib.error.HTTPError as e:  # 3xx surfaces as HTTPError with the redirect handler disabled
            loc = e.headers.get("Location") if 300 <= e.code < 400 else None
        if not loc:
            break
        url = urllib.parse.urljoin(url, loc)
    raise RuntimeError("Not a video link")


def media_id(url):
    return hmac.new(HOST_KEY.encode(), url.encode(), hashlib.sha256).hexdigest()[:32]


def final_path(mid):
    return os.path.join(CACHE, mid + ".mp4")


def meta_path(mid):
    return os.path.join(CACHE, mid + ".json")


# ---------- a readable title + who posted it, from yt-dlp's info ----------
STATS = re.compile(r"\b(views?|reactions?|likes?|comments?|shares?|plays?)\b", re.I)
GENERIC = re.compile(r"^(video|reel|post|photo|clip) by ", re.I)


def clean_line(text):
    t = re.sub(r"https?://\S+", "", text or "")
    t = next((ln for ln in t.splitlines() if ln.strip()), "")      # first non-empty line
    t = re.sub(r"(\s*[#@][\w.]+)+\s*$", "", t)                      # trailing hashtags / mentions
    t = re.sub(r"\s+", " ", t).strip(" -|·•:")
    return t


def meta_from(info):
    ex = (info.get("extractor_key") or info.get("extractor") or "").lower()
    title = (info.get("title") or "").strip()
    if " | " in title:   # Facebook: "9.9K views · 339 reactions | caption | page"
        parts = [x.strip() for x in title.split(" | ") if x.strip() and not STATS.search(x)]
        title = parts[0] if parts else ""
    if (not title or GENERIC.match(title) or title.lower() in {"instagram", "facebook", "video", "reel", "pinterest"}
            or title == info.get("id") or re.fullmatch(r"[\d\s]+", title)):
        title = info.get("description") or ""                         # Instagram: the caption is the real text
    title = clean_line(title)
    if len(title) > 90:
        title = title[:87].rstrip() + "…"
    if "instagram" in ex:
        by = info.get("channel") and "@" + info["channel"]
    elif "pinterest" in ex:
        by = None
    else:
        by = info.get("uploader") or info.get("channel")
    dur = info.get("duration")
    return {"title": title or None, "by": (by or "")[:40] or None, "duration": round(dur) if isinstance(dur, (int, float)) else None}


def read_meta(mid):
    try:
        with open(meta_path(mid), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def friendly(err):
    msg = ANSI.sub("", str(err)).replace("ERROR: ", "").strip()
    low = msg.lower()
    if "login required" in low or "rate-limit" in low or "cookies" in low:
        return "The platform wants a login for this one (add a cookies.txt to the media service)"
    if "sign in to confirm" in low or "not a bot" in low:
        return "YouTube wants a login to prove this isn't a bot (add YouTube to cookies.txt)"
    if "[pinterest]" in low and "404" in low:
        return "Pinterest says this pin isn't public (secret board or private profile). Add Pinterest to cookies.txt"
    if "private" in low:
        return "This video is private"
    if "unsupported url" in low or "no suitable extractor" in low:
        return "Not a video link"
    return msg[:200] or "Download failed"


def download(mid, url):
    with slots:
        work = os.path.join(TMP, mid)
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(work, exist_ok=True)
        opts = {
            "outtmpl": os.path.join(work, "v.%(ext)s"),
            # Best video+audio, preferring H.264/AAC so every browser and TV can play it.
            # Resolution must rank above the audio codec, or a low-res file with built-in audio wins.
            # At equal resolution, prefer one plain file (https) over HLS segments: quicker to fetch.
            "format": f"bv*[height<={MAX_HEIGHT}]+ba/b[height<={MAX_HEIGHT}]/bv*+ba/b",
            "format_sort": ["vcodec:h264", "res", "proto:https", "acodec:aac", "br"],
            "concurrent_fragment_downloads": 4,   # HLS-only videos (e.g. Pinterest): 4 segments at a time
            "merge_output_format": "mp4",
            "postprocessors": [{"key": "FFmpegVideoRemuxer", "preferedformat": "mp4"}],
            "max_filesize": MAX_FILESIZE,
            "match_filter": yt_dlp.utils.match_filter_func(f"duration <=? {MAX_DURATION}"),
            "noplaylist": True,
            "playlist_items": "1",
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "socket_timeout": 20,
            "retries": 2,
            "cachedir": False,
            "allowed_extractors": [f"^{re.escape(n)}$" for n in SAFE_EXTRACTORS],
            "progress_hooks": [lambda d: remember_meta(mid, d.get("info_dict"))],
        }
        if os.path.isfile(COOKIES):
            # yt-dlp writes cookies back on exit; use a private copy so the mount can stay read-only
            jar = os.path.join(work, "cookies.txt")
            shutil.copyfile(COOKIES, jar)
            opts["cookiefile"] = jar
        try:
            target = expand(url)
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([target])
            files = sorted(glob.glob(os.path.join(work, "v.*mp4")))
            if not files:
                raise RuntimeError(f"No playable video (longer than {MAX_DURATION // 60} min, too big, or not a video)")
            with lock:
                meta = (jobs.get(mid) or {}).get("meta")
            if meta:  # details first, so "ready" always comes with them
                with open(meta_path(mid), "w", encoding="utf-8") as f:
                    json.dump(meta, f, ensure_ascii=False)
            os.replace(files[0], final_path(mid))
            os.chmod(final_path(mid), 0o644)
            with lock:
                jobs.pop(mid, None)
            print(f"ready  {mid} {url}", flush=True)
        except Exception as e:  # noqa: BLE001
            with lock:
                jobs[mid] = {"status": "error", "error": friendly(e), "t": time.time()}
            print(f"error  {mid} {url}: {ANSI.sub('', str(e))}", flush=True)
        finally:
            shutil.rmtree(work, ignore_errors=True)


def remember_meta(mid, info):
    if not info:
        return
    with lock:
        job = jobs.get(mid)
        if job is not None and "meta" not in job:
            try:
                job["meta"] = meta_from(info)
            except Exception:  # noqa: BLE001
                job["meta"] = None


backfilling = set()


def backfill_meta(mid, url):
    with lock:
        if mid in backfilling:
            return
        backfilling.add(mid)

    def run():
        try:
            opts = {"quiet": True, "no_warnings": True, "skip_download": True, "noplaylist": True, "cachedir": False,
                    "socket_timeout": 20, "allowed_extractors": [f"^{re.escape(n)}$" for n in SAFE_EXTRACTORS]}
            with slots, yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(expand(url), download=False)
            with open(meta_path(mid), "w", encoding="utf-8") as f:
                json.dump(meta_from(info), f, ensure_ascii=False)
        except Exception as e:  # noqa: BLE001
            print(f"meta   {mid}: {ANSI.sub('', str(e))[:120]}", flush=True)
    threading.Thread(target=run, daemon=True).start()


def prepare(url):
    mid = media_id(url)
    path = final_path(mid)
    if os.path.exists(path):
        os.utime(path)  # keep recently used files in the cache
        meta = read_meta(mid)
        if meta is None:
            backfill_meta(mid, url)  # downloaded before titles existed: look the details up once
        return {"status": "ready", "src": PUBLIC + mid + ".mp4", "meta": meta}
    with lock:
        job = jobs.get(mid)
        if job and job["status"] == "working":
            return {"status": "working", "meta": job.get("meta")}
        if job and job["status"] == "error" and time.time() - job["t"] < ERROR_RETRY_SECS:
            return {"status": "error", "error": job["error"]}
        if sum(1 for j in jobs.values() if j["status"] == "working") >= MAX_PENDING:
            return {"status": "error", "error": "Too many downloads at once, try again soon"}
        jobs[mid] = {"status": "working", "t": time.time()}
    threading.Thread(target=download, args=(mid, url), daemon=True).start()
    return {"status": "working"}


def drop_meta(video_file):
    try:
        os.remove(video_file[:-4] + ".json")
    except OSError:
        pass


def cleanup_loop():
    while True:
        try:
            now = time.time()
            files = [(os.path.getmtime(f), os.path.getsize(f), f) for f in glob.glob(os.path.join(CACHE, "*.mp4"))]
            keep = []
            for mtime, size, f in files:
                if now - mtime > CACHE_HOURS * 3600:
                    os.remove(f)
                    drop_meta(f)
                else:
                    keep.append((mtime, size, f))
            total = sum(s for _, s, _ in keep)
            for mtime, size, f in sorted(keep):  # oldest first
                if total <= CACHE_MAX_MB * 1024 * 1024:
                    break
                os.remove(f)
                drop_meta(f)
                total -= size
            with lock:
                for k in [k for k, j in jobs.items() if j["status"] == "error" and now - j["t"] > 3600]:
                    jobs.pop(k, None)
        except Exception as e:  # noqa: BLE001
            print("cleanup:", e, flush=True)
        time.sleep(600)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        route = u.path.rstrip("/").rsplit("/", 1)[-1]
        if route == "prepare":
            if not HOST_KEY:
                return self.reply(503, {"status": "error", "error": "HOST_KEY isn't set on the media service"})
            if not hmac.compare_digest(self.headers.get("X-Hyst-Key", "").encode(), HOST_KEY.encode()):
                return self.reply(401, {"status": "error", "error": "Wrong or missing host key"})
            url = (urllib.parse.parse_qs(u.query).get("url") or [""])[0].strip()
            if not allowed(url):
                return self.reply(400, {"status": "error", "error": "Only Instagram, Facebook, Pinterest and YouTube links"})
            return self.reply(200, prepare(url))
        if route in ("health", "api"):
            return self.reply(200, {"ok": True})
        self.reply(404, {"error": "not found"})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    os.makedirs(TMP, exist_ok=True)
    shutil.rmtree(TMP, ignore_errors=True)
    os.makedirs(TMP, exist_ok=True)
    threading.Thread(target=cleanup_loop, daemon=True).start()
    print(f"media service on :{PORT} (yt-dlp {yt_dlp.version.__version__}, cookies: {os.path.isfile(COOKIES)}, host key: {'set' if HOST_KEY else 'MISSING'})", flush=True)
    if len(HOST_KEY) < 12:
        print("WARNING: set HOST_KEY to a long random string (downloads are refused without one)", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
