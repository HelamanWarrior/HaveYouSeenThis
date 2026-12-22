// Self-hosted settings (baked into the Docker image as /config.js).
// Messages go through the relay container at /relay on the same domain (WebSocket over HTTPS),
// instead of WebRTC peer-to-peer. Works on any network with only ports 80/443 open.
if (window.HystRelayPeer) window.Peer = window.HystRelayPeer;
window.HYST_RELAY = { path: '/relay' };
// Instagram/Facebook reels are downloaded by the media container and played full screen.
window.HYST_MEDIA = { api: '/media/api/prepare' };
