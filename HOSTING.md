# Hosting Modem Wars HD

Because Modem Wars HD is pure HTML, CSS, and standard ES modules inside `public/`, any static HTTPS file host works. Use HTTPS in production; browsers restrict several Web APIs on insecure origins.

## Static Hosting Options

### GitHub Pages

1. Push `public/` (or deploy it via GitHub Actions with `actions/upload-pages-artifact` pointing at `public/`).
2. Enable Pages under **Settings -> Pages**.
3. Serve from `https://<org-or-user>.github.io/<repo>/`.

Note: GitHub Pages does not let you configure custom HTTP response headers. You can add a `<meta http-equiv="Content-Security-Policy">` tag for most directives, but `frame-ancestors` and `X-Frame-Options` require an HTTP header from the host or an upstream proxy.

### Google Cloud Storage (with Cloud Load Balancing)

1. Upload `public/` to a bucket:
   ```bash
   gcloud storage rsync -r ./public gs://YOUR_BUCKET_NAME
   ```
2. Put an external HTTPS Load Balancer (and Cloud CDN, if desired) in front of the backend bucket so you get a managed TLS certificate and can attach custom HTTP security headers.

### Cloudflare Pages

1. Connect the repository and set the build output directory to `public` (no build command needed).
2. Add a `public/_headers` file to attach the recommended security headers below (note: Cloudflare Pages ignores `_headers` only when running custom Workers that bypass static asset rules).

### Firebase Hosting

1. Initialize Firebase Hosting with `public` as the hosting directory and set `cleanUrls: false`.
2. Add a `headers` block in `firebase.json` for `/**` with the security headers below.
3. Deploy with `firebase deploy --only hosting`.

## Recommended HTTP Security Headers

Configure these response headers on your static host (or CDN/load balancer) for every response serving `public/`:

```text
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=()
Strict-Transport-Security: max-age=31536000; includeSubDomains
```

If you enable the optional signaling relay, change `connect-src 'none'` to pin only your exact relay origin:

```text
connect-src https://modem-wars-signaling-xxxxx.a.run.app
```

Never add `*`, `unsafe-inline`, or `unsafe-eval`. (If you inspect your own `index.html` after customizing it and rely on blob downloads for Game Film export, `default-src 'self'` already permits `blob:` downloads via anchor links.)

## STUN, TURN, and Privacy

### Default STUN

By default, `public/src/transport.js` configures two public Google STUN servers (`stun:stun.l.google.com:19302` and `stun:stun1.l.google.com:19302`). STUN only reports each browser's reflexive public IP and port so ICE can attempt a direct connection; it never forwards gameplay data.

Disable STUN in the ICE settings for strict LAN-only or local testing without contacting external STUN servers.

### IP Privacy Notice

Direct WebRTC P2P connections expose each player's public IP address (and any non-mDNS local candidates permitted by the browser) to the opponent. Only connect to people you trust, or configure a TURN relay and restrict ICE to relayed traffic when hiding your IP address matters.

### TURN Fallback

Roughly 10 to 20% of peer pairs cannot punch through symmetric NATs or strict corporate and mobile firewalls directly. Configure a TURN server (`turns:` over TLS/TCP or UDP) in the client's ICE settings so ICE can fall back to relaying packets. Use short-lived credentials minted per session rather than embedding static passwords in `public/`. See [server/README.md](server/README.md) for provider options.

## Minimal Optional Signaling Architecture

The optional relay in `server/signaling.mjs` exists solely to swap SDP offers, answers, and trickle ICE candidates using short room codes instead of manual copy-paste dial codes. The static site makes **zero** network calls to it unless a player explicitly enters a server URL in the Relay tab.

```text
                  HTTPS + Authorization: Bearer <token>
  Browser A (Host) -----------------------------------> +----------------------+
                   <----------------------------------- |  signaling.mjs       |
                                                        |  (in-memory rooms,   |
  Browser B (Guest) ----------------------------------> |   10 min TTL,        |
                    <---------------------------------- |   strict CORS)       |
                                                        +----------------------+
                                                           (idle after open)

  Browser A (Host) <==== Direct WebRTC DTLS DataChannel ====> Browser B (Guest)
                        (optional TURN relay fallback)
```

Once the `RTCDataChannel` opens, both browsers abort long-polling and drop their room bearer tokens from memory.

To run the relay locally or deploy it to Google Cloud Run with `server/Dockerfile`, follow [server/README.md](server/README.md). Remember to set `ALLOWED_ORIGINS` on the relay to the exact origin hosting `public/` (never `*`).
