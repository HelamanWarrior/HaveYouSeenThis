<h1 align="center">HaveYouSeenThis</h1>

<p align="center"><b>Everyone's saved reels on one big screen, and everyone gets a turn.</b></p>

<p align="center"><img src="docs/hero.png" alt="The TV screen with a QR code to join, and a phone showing the Share instructions and a 'Sent!' screen" width="100%"></p>

When friends get together, the phones come out: *"have you seen this?"* Everyone crowds around a
small screen, and the person with the most saved reels takes over the night.

HaveYouSeenThis puts the reels on the TV and takes turns for you.

## How it works

1. **Open HaveYouSeenThis on the TV.** A QR code and a 4-letter room code appear.
2. **Friends scan it once.** No accounts and no sign-up, just a name.
3. **Send reels with the Share button.** In Instagram, tap ➤ ▸ Share ▸ HaveYouSeenThis. No copying links.
4. **The TV plays them in fair rounds.** Each round has one reel from everyone who has one waiting, in shuffled order.

## Features

- **Fair by design.** Ten saved reels don't buy you extra turns: everyone with a reel waiting gets one per round.
- **Share-button sending.** A quick "Sent!" confirms it, then you're back in Instagram.
- **Instagram Reels, TikTok, YouTube Shorts, Facebook and Pinterest.** Videos play as soon as they come up, and the next one starts on its own.
- **Reactions.** 😂 🔥 😮 💀 ❤️ from the phones float up on the TV, and the most-reacted reels make the night's leaderboard.
- **Skip from any phone.** Or keep that to the host, with one switch.
- **Rewind.** During the break after a reel, its sender can replay it (up to 3 times) before the next reel in the queue plays.
- **Duplicates caught.** "Already sent by Maria."
- **No server to run.** Phones talk directly to the TV, and videos stream straight from the platforms.
- **Picks up where it left off.** Reload the TV and the room, queue and players come back.

## Apps

| | |
|---|---|
| **Android TV / Google TV** | The big screen. Starts a room on launch, works with the remote, and starts Instagram reels by itself. |
| **Android phone** | Adds HaveYouSeenThis to the Share menu, scans the TV's QR code, and shows your queue, reactions and skip. |
| **Any browser** | No install needed. A laptop connected to the TV can host, and phones can join from the camera's QR scan. On Android, *Install app* adds it to the Share menu. |

**Download:** the latest Android builds are under [Releases](https://github.com/boyan-g/HaveYouSeenThis/releases/latest).

## Under the hood

A static web app (`site/`) that runs entirely in the browser. Devices connect peer to peer over
WebRTC ([PeerJS](https://peerjs.com)), so there's no backend and no database. The Android apps
(`android/`) are small native shells around the website. They add autoplay with sound, the remote
controls, the Share-menu entry and the QR scanner.

Hosting, building and installing: **[docs/SETUP.md](docs/SETUP.md)**.

## Status

Early version. Ideas and bug reports are welcome in [Issues](https://github.com/boyan-g/HaveYouSeenThis/issues).

<sub>HaveYouSeenThis plays public posts through each platform's own embedded player. It isn't
affiliated with Instagram, TikTok or YouTube.</sub>
