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

## Working on the apps locally (optional)

Open the `android/` folder in Android Studio and run `tv` on a TV emulator or `phone` on a phone.
The default website address is `hystSiteUrl` in `android/gradle.properties`.
