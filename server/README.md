# Modem Wars HD Signaling Relay (Optional)

This server is a minimal, zero-dependency Node 24 HTTP relay that exchanges short-lived WebRTC offers, answers, and ICE candidates using 8-character room codes (`XXXX-XXXX`).

You do not need this server to play Modem Wars HD. The static site already runs full P2P multiplayer via copy-paste dial codes and local two-tab Null-Modem matches. Deploy this relay only when you want shorter room codes and trickle ICE instead of pasting offer and answer strings out of band.

Gameplay packets never pass through this server. Once the two browsers finish the handshake, all match traffic flows directly over an encrypted WebRTC DTLS DataChannel (or through a TURN server if either peer sits behind a strict NAT).

## Run Locally

From the project root:

```bash
node server/signaling.mjs
```

By default, the server binds strictly to `127.0.0.1:8787` and allows browser requests only from `http://127.0.0.1:8080` and `http://localhost:8080`.

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind interface. Set `0.0.0.0` only inside containers or managed runtimes. |
| `PORT` | `8787` | Listening TCP port. |
| `ALLOWED_ORIGINS` | `http://127.0.0.1:8080,http://localhost:8080` | Comma-separated exact origins allowed by CORS. Wildcard `*` is rejected at startup. |
| `TRUST_PROXY` | unset (`0`) | Set to `1` only behind a single trusted reverse proxy (such as Cloud Run) that appends the client IP to `X-Forwarded-For`. |

## HTTP API Summary

- `GET /healthz` returns `200 {"ok":true}`.
- `POST /api/rooms` creates a room and returns `201` with `roomCode`, `role: "host"`, `token`, and `expiresAt`.
- `POST /api/rooms/:code/join` claims the guest slot and returns `200` with `roomCode`, `role: "guest"`, `token`, and `expiresAt` (`404` if missing or expired, `409` if already full).
- `POST /api/rooms/:code/signal` requires `Authorization: Bearer <token>` and queues one signal message (`guest_joined`, `offer`, `answer`, `ice`, or `bye`, payload capped at 18 KB) for the peer.
- `POST /api/rooms/:code/poll` requires `Authorization: Bearer <token>` and long-polls up to 20 seconds for queued peer messages, returning `{"messages":[...]}`.

## Security Defaults

- Room tokens are 32 CSPRNG bytes encoded as base64url and verified in constant time with `crypto.timingSafeEqual`.
- Tokens are read strictly from the `Authorization: Bearer <token>` header, never from URL query parameters.
- Every response sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cache-Control: no-store`, and `Content-Security-Policy: default-src 'none'`.
- Only `GET`, `POST`, and `OPTIONS` are accepted. All other methods receive `405`.
- CORS allows exact-matched origins only and blocks unlisted origins on API requests and preflights.
- Rooms expire after 10 minutes, active rooms cap at 500, request bodies cap at 32 KB, and a per-IP sliding-window rate limiter rejects floods with `429`.
- The server never logs tokens, room codes, credentials, or SDP payloads.
- For public internet exposure, add an invite key or Identity-Aware Proxy (IAP) in front of `POST /api/rooms` and configure a short-TTL TURN credential broker (see `TODO(security)` markers in `signaling.mjs`).

## Deploy to Google Cloud Run

Keep `--max-instances=1` unless you replace the in-memory room store with Redis or another shared backend; both peers must reach the same instance during the handshake. Replace `https://your-site.example` with the exact origin hosting `public/` (scheme, host, and optional port; no trailing slash or path).

```bash
gcloud run deploy modem-wars-signaling \
  --source ./server \
  --region us-central1 \
  --max-instances 1 \
  --concurrency 80 \
  --timeout 60 \
  --allow-unauthenticated \
  --set-env-vars "ALLOWED_ORIGINS=https://your-site.example,TRUST_PROXY=1"
```

If you only play with an internal team, omit `--allow-unauthenticated` and place Identity-Aware Proxy (IAP) or authenticated access in front of the service instead.

## TURN Relay Options

Approximately 10 to 20% of internet peer pairs cannot connect directly over WebRTC because of symmetric NATs or strict corporate and mobile firewalls. Adding a TURN relay handles those matches without changing the game server architecture.

Common options:

- **Cloudflare Calls TURN**: global anycast edge with a generous free tier and a REST endpoint that mints ephemeral credentials.
- **Metered.ca TURN**: managed TURN service with a free starter allocation and an API for temporary credentials.
- **Self-hosted coturn**: full control on a small VM using a static TLS certificate (`turns:`) and `use-auth-secret` for RFC 5766 / time-limited HMAC credentials.

### Use Short-Lived TURN Credentials

Never embed long-lived static TURN usernames or passwords in `public/`. Anyone who loads the site can extract them and abuse your relay bandwidth. Instead, mint short-lived credentials (typically 10 to 60 minutes TTL) from a small backend endpoint (or enter temporary per-session credentials manually in the client's ICE settings).
