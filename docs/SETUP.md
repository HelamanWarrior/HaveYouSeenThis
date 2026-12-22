# Setting up HaveYouSeenThis

How to host the website, build the Android apps and install them. Back to the [README](../README.md).

```
site/      the web app (Cloudflare Pages serves this folder)
android/   two small Android apps that open the web app
  tv/      Android TV / Google TV app: the big screen
  phone/   phone app: Share-menu entry, QR scanner
.github/   builds both apps on GitHub, for free
```

Both apps are thin shells around the website, so a change to `site/` reaches them right away
without reinstalling.

---

## 1. The code on GitHub

The code lives in a **public** repository, so the TV can download the app from a plain link.
To set up your own copy, fork this repository.

## 2. Host the website on Cloudflare Pages

Cloudflare dashboard ▸ **Workers & Pages** ▸ **Create application** ▸ **Pages** ▸ **Connect to Git** ▸
authorize GitHub ▸ pick the repo.

- Project name: `haveyouseenthis`
- Framework preset: *None*
- Build command: *(leave empty)*
- Build output directory: `site`

Cloudflare gives you an address such as `https://haveyouseenthis.<account>.workers.dev` (this
project's is `https://haveyouseenthis.georgievdgtl.workers.dev`). Every push to `main` redeploys the site. `site/_redirects` adds two short download links:
`…workers.dev/app` (phone app) and `…workers.dev/tv` (TV app).

## 3. Build the apps

1. The apps open the address in `hystSiteUrl` in `android/gradle.properties`. If your site has a
   different address, change it there, or set a repository variable `HYST_SITE_URL` under
   **Settings ▸ Secrets and variables ▸ Actions ▸ Variables**.
2. **Actions ▸ Build Android apps ▸ Run workflow.** It takes about 5 minutes.
3. The APKs appear under **Releases ▸ latest**, at fixed links:
   - `https://github.com/boyan-g/HaveYouSeenThis/releases/download/latest/HaveYouSeenThis-TV.apk`
   - `https://github.com/boyan-g/HaveYouSeenThis/releases/download/latest/HaveYouSeenThis-Phone.apk`

The workflow runs again by itself whenever you change something in `android/`.

## 4. Install

**Phone:** scan the TV's QR code and tap **Download the Android app** on the page that opens (or go
to `haveyouseenthis.georgievdgtl.workers.dev/app`). Open the download and allow "Install unknown apps" for Chrome
when asked.

**TV (Google TV / Android TV):**
1. Install **Downloader** (by AFTVnews) from the TV's Play Store.
2. Turn on developer options: Settings ▸ System ▸ About ▸ press OK on *Android TV OS build* 7 times.
3. Settings ▸ Apps ▸ Security & restrictions ▸ Unknown sources ▸ turn on **Downloader**.
4. In Downloader, type `haveyouseenthis.georgievdgtl.workers.dev/tv` and install.

HaveYouSeenThis then shows up among the TV's apps.

Later builds install over the old ones, because the apps are signed with the fixed key in
`android/debug.keystore`. That key is the standard, public Android debug key: fine for you and
friends, but get a proper key before any Play Store release.

---

## Using it

**TV app:** opens straight into a room with a QR code.
- Remote **▶ right**: next reel
- **OK**: pause or resume the timer
- **▲ ▼**: move through the side menu (settings, end room)
- **Menu**: change the website address
- **Back twice**: close the app

For Instagram reels, the TV app taps the player for you (Instagram's player won't start by itself).

**Phone app:** there's no copying or pasting links. To send a reel:
- In Instagram, tap **➤ ▸ Share ▸ HaveYouSeenThis**. TikTok and YouTube work the same way.
- A "Sent!" screen appears, then you're back in Instagram.
- The first time, the app opens a QR scanner: point it at the TV and type your name. After that,
  sharing goes straight to that room (for 12 hours).
- Tip: long-press HaveYouSeenThis in the Share menu and pin it, so it's always first.

**No app?** Friends scan the QR code with their camera and get the website. On Android Chrome it
offers **Install app**, which also adds HaveYouSeenThis to the Share menu (no APK needed). Without
installing, they can paste links as a fallback. Any laptop browser can
also be the big screen. Open the site and choose *Start a room*, or add `?tv=1` to the address to
jump straight into a room.

| Platform | Website on a laptop | TV app |
|---|---|---|
| YouTube Shorts | autoplays, moves on when it ends | same, with sound |
| TikTok | autoplays, moves on when it ends | same |
| Instagram | click to play; timer moves on (45 s, adjustable) | tapped automatically; timer moves on |

## How the connection works

Phones and the TV talk directly over WebRTC. The free public PeerJS server only introduces them,
and video streams straight from Instagram, TikTok or YouTube. Cloudflare only serves about 215 KB
of files. To run your own introduction server, run `npx peerjs --port 9000` somewhere and add this
before `app.js` in `site/index.html`:

```html
<script>window.HYST_PEER = { host: 'your-peer-server.example', port: 443, secure: true };</script>
```

## Self-hosting with Docker (instead of Cloudflare)

`docker-compose.yml` runs three containers:

- `haveyouseenthis`: nginx serving `site/`, the only thing your reverse proxy talks to (port 80)
- `relay`: a small WebSocket server at `/relay` that passes messages between the TV and the phones
- `media`: downloads Instagram, Facebook, Pinterest and YouTube videos with [yt-dlp](https://github.com/yt-dlp/yt-dlp)
  as soon as they're sent, so the TV plays them as a plain full-screen video with sound that
  moves on by itself when it ends. Files are cached for 24 hours. If a download fails, the TV
  falls back to the platform's own player.

**Host key.** Only the TV may ask the media service to download, so strangers can't use your
server (and its cookies) as a downloader. Copy `.env.example` to `.env`, set `HYST_HOST_KEY` to a
long random string (`openssl rand -hex 24`), and open the TV once with
`https://<your site>/?tv=1&key=<that key>`. The key is remembered on that device and removed from
the address bar. It can also be entered under **Settings ▸ Host key**. Phones never need it.
Without a key, reels play in the platforms' own players.

**Abuse limits.** The relay only accepts pages from your own site, and per client IP it limits
connections, how many room codes can be opened, and joins to rooms that don't exist (so the
4-letter codes can't be guessed by brute force). nginx adds per-IP rate limits on `/relay` and
`/media/api/`. The real client IP is taken from the reverse proxy's `X-Forwarded-For`.

**Instagram logins.** Public reels usually download signed out, but Instagram rate-limits
anonymous requests and then asks for a login. If reels start falling back to the Instagram
player, export a `cookies.txt` (Netscape format, e.g. with the "Get cookies.txt LOCALLY"
browser extension) from a browser signed in to Instagram (and Facebook if needed), save it as
`cookies/cookies.txt` next to `docker-compose.yml`, and run `docker compose restart media`.
A spare account is a good idea. `docker logs haveyouseenthis-media` shows each download.
yt-dlp updates itself on every container start; `docker compose restart media` picks up fixes.

Self-hosted, the app doesn't use WebRTC. Messages go through the relay over the same HTTPS
connection as the website, so it works on any network (guest Wi-Fi, mobile data, VPNs) with
only ports 80/443 open.

```bash
SWAG_NETWORK=<your swag network> docker compose up -d --build
```

With SWAG, copy `deploy/swag/haveyouseenthis.subdomain.conf` into `/config/nginx/proxy-confs/`,
add the subdomain to `SUBDOMAINS`, and restart SWAG. Any other reverse proxy just needs to forward
`/` (including WebSocket upgrades) to `haveyouseenthis:80`.

Point the Android apps at your domain with `hystSiteUrl` (see step 3), or press **Menu** on the TV remote.

## Look and feel

The interface uses the "Rewind" style: a modern take on VHS (see `site/styleguide.html`). Fonts are
served from `site/fonts/` (no Google requests). On weak devices (4 or fewer CPU cores, 2 GB RAM or
less, data saver or reduced motion) a **lite mode** switches on automatically: the same look without
texture, glows and scanlines. Force it per device with `?lite=1` or `?lite=0` on the address.

## Working on the apps locally (optional)

Open the `android/` folder in Android Studio and run `tv` on a TV emulator or `phone` on a phone.
The default website address is `hystSiteUrl` in `android/gradle.properties`.
