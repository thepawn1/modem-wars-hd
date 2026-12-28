# Modem Wars HD Walkthrough

Retro-HD browser clone of *Modem Wars* (Ozark Softscape, 1988) built as zero-dependency static ES modules under [public](../public). See [README.md](../README.md) for quickstart and controls.

## Screenshots

All 24 screenshots below were captured at `1280x800` in headless Chrome, grouped by palette with fresh airborne v2 Drone Pilot cockpit captures across `EGA HD`, `C64 1988`, and `CGA`.

### `EGA HD` (Default Modern Retro)

![EGA HD title screen](screenshots/10_title_v2.png)

![Main menu with BRIDGES OFF toggle](screenshots/v2_01_menu.png)

![WebRTC manual dial code modal](screenshots/07_dial_code.png)

![Standard Full War setup with BRIDGES OFF](screenshots/v2_02_fullwar_setup.png)

![Standard Full War setup with retro-update BRIDGES ON](screenshots/v2_13_bridges_on.png)

![Magenta Group Options menu for Group Delta](screenshots/v2_03_group_menu.png)

![Interactive 7x5 Custom Formation editor and cloaked striped pips](screenshots/v2_04_custom_form.png)

![Active EGA battle with Alpha wedge and corrected silhouettes](screenshots/v2_05_battle_alpha_ega.png)

![Monochrome Radar and Missile Defense console](screenshots/v2_06_radar.png)

![Airborne v2 EGA HD thermal Drone Pilot cockpit over friendly wedge](screenshots/v2_drone_ega.png)

![Support Console STATS table](screenshots/v2_08_stats.png)

![Support Console REPAIR ComCen schematic](screenshots/v2_09_repair.png)

### `C64 1988` (True-to-C64 VIC-II)

![C64 320x200 title screen](screenshots/c64_01_title.png)

![C64 BASIC-bordered console menu](screenshots/c64_02_menu.png)

![C64 Modem Link Console modal](screenshots/c64_06_dial_modal.png)

![C64 setup phase with midline checkerboard fog](screenshots/c64_03_setup.png)

![C64 ComCen selected view with inverted selection box](screenshots/c64_04_battle_comcen.png)

![C64 Spy three-view telemetry blueprint](screenshots/c64_07_battle_spy.png)

![C64 active v2 battle with corrected 16x16 sprites](screenshots/v2_10_c64_battle.png)

![C64 Radar console with lit DRONE ALERT](screenshots/v2_11_c64_radar.png)

![Airborne v2 C64 1988 Drone Pilot cockpit in strict VIC-II palette](screenshots/v2_drone_c64.png)

![C64 Repair schematic](screenshots/v2_12_c64_repair.png)

### `CGA` (v2 Palette)

![Active v2 CGA battle with corrected silhouettes](screenshots/v2_battle_cga.png)

![Airborne v2 CGA Drone Pilot cockpit over enemy river crossing](screenshots/v2_drone_cga.png)

## What Changed in v2

- **Bridges Toggle (Retro Update)**: `#btn-menu-bridges` sits right in the main menu footer (persisted in `localStorage` and synced with Solo setup and multiplayer Host staging via `MSG.CONFIG`). `OFF` (default) keeps classic continuous fordable rivers with no bridges; `ON` makes rivers impassable off-bridge and generates connected 2-tile-wide bridge choke points with A* routing.
- **Seven Classic Scenarios with Original Parameters** ([constants.js](../public/src/constants.js), [mapgen.js](../public/src/mapgen.js)): `SCRIMMAGE`, `QB SNEAK`, `THE BOMB`, `FACE OFF`, `SLUGGERS`, `FULL WAR` (28 Grunts, 12 Riders, 6 Boomers, 3 Spies, ComCen 49, 5 Drones, 20 Missiles, 254 clicks), and `DEFENDER`, with rosters, ordnance, click clocks, per-side TER PTS, and Recycler ownership matching the original game (asymmetric `QB SNEAK` and `DEFENDER`). Includes Able-Baker phonetic groups (`ALPHA` through `FOX`), 1-3-5 combined-arms starting wedges, `COMSPEED` (1 to 3), `TER PTS` (1x/2x), optional respawning/enemy-blockable `RECYCLERS`, and 5-character shareable `MAP ID` codes (for example `1WVT=`).
- **Tactical Rules** ([simulation.js](../public/src/simulation.js)): Spy-only Spy detection (plus adjacent 1.4-tile check and `SPY SPOTTED!` alerts), passive resting repair, `GROUP OPTIONS` (`Cloaking`, `Dig In` with enter/exit delays, `Blitz` with energy drain floor, `Membership`, `Formation`, `Direct Unit`), `FORMATION OPTIONS` (`Sweep Left`, `Sweep Right`, `Reverse`, `Custom` 7x5 slot editor), ComCen 10-second launch reveal on missile or drone fire, `LAST QTR WARNING!` with live `CLICKS / US / THEM` ticker readout, and a 500-point ComCen knockout floor.
- **Four ComCen Consoles** ([consoles.js](../public/src/consoles.js), [controller.js](../public/src/controller.js), [input.js](../public/src/input.js)):
  - **`[F1]` Battle** (toggles Ready during setup): corrected Grunt (round dome + single barrel), Rider (X-legged spider-walker), and Boomer (twin-tread armored artillery) sprites and 3-view blueprints across EGA/C64/CGA; radiating hill hachures; speckled static map-edge border; horizontal striped cloaked pips; optional `FOG TINT` toggle; `*` damaged prefix; live `WEAPON: READY/RELOAD`; magenta (group) vs green (single unit) `SETTING DESTINATION` screens; and offline static overlay when ComCen Battle systems are damaged.
  - **`[F2]` Radar / Missile Defense**: 1-bit monochrome scanner with sweeping scanline, blurry stipple blips for Spies and cloaked groups, flashing `DRONE ALERT` lamp, tactile `FIRE` button, rolling `MISSILES` odometer, and mid-air drone interception.
  - **`[F3]` Drone Pilot**: manual cockpit with `N/E/S/W` compass, rolling `FUEL` odometer, live salmon-red thermal overhead camera, `[ + ]` targeting reticle, rolling `DRONE` counter, `LAUNCH`/`STRIKE` buttons, 8-way steering, and EMP stun detonation (stunning up to 4 ground units or stunning the enemy ComCen and damaging subsystems).
  - **`[F4]` Support**: `STATS` table, `REPAIR` tracked ComCen wireframe schematic (solid red stun blackout vs solid blue 4-subsystem repair across `ENERGY`, `BATTLE`, `RADAR`, and `DRONE`), and `MISC` menu. Auto-switches to `REPAIR` when stunned.

## True-to-C64 VIC-II Mode (`C64 1988`)

Switching the palette toggle to `C64 1988` routes rendering through [c64.js](../public/src/c64.js), [c64_font.js](../public/src/c64_font.js), [consoles.js](../public/src/consoles.js), and the self-hosted TrueType bitmap font [c64-pixel.ttf](../public/fonts/c64-pixel.ttf) (`21,356` bytes, 96 glyphs, served under strict `font-src 'self'`).

- **Strict 16-color VIC-II palette**: Every pixel sampled exhaustively across all six C64 canvases uses only the 16 opaque Colodore/Pepto hexes (`badColors: {}`). Fog of war, woods, and smoke use checkerboard and 2x1 multicolor-style dithering instead of alpha blending.
- **Nearest-neighbor virtual buffers**: `320x200` title screen (exact 4x integer scale at `1280x800`), `192x192` strategic map, 16 px/tile tactical view, and `256`-wide flat orange telemetry CRT, all blitted with `imageSmoothingEnabled = false`.
- **Bitmap sprites and blueprints**: Hand-crafted 16x16 top-down sprites snapped to discrete 90-degree rotations with two-frame animation (plus Boomer recoil, Drone shadow, and inverted solid-black selection squares), paired with 16x12 1-bit pixel three-view blueprints.

## Architecture

- **Zero-Backend Static Client** ([public/index.html](../public/index.html), [public/styles.css](../public/styles.css), `public/src/*.js`, [public/fonts/c64-pixel.ttf](../public/fonts/c64-pixel.ttf)): No build step, no npm runtime dependencies, and no external CDN or font requests. Upload `public/` directly to any static host.
- **Deterministic Simulation and AI** ([mapgen.js](../public/src/mapgen.js), [simulation.js](../public/src/simulation.js)): 180-degree rotationally symmetric 48x48 maps across all 7 classic scenarios, fixed 20 Hz host-authoritative simulation, up to 50 units per side in `FULL WAR`, fog-of-war-filtered snapshots, setup-phase midline isolation, stances, formations, ComCen subsystems/radar/drone mechanics, Solo Trainer AI, and `.mwfilm.json` Game Film recording.
- **Visuals and Audio** ([palettes.js](../public/src/palettes.js), [sprites.js](../public/src/sprites.js), [renderer.js](../public/src/renderer.js), [consoles.js](../public/src/consoles.js), [c64.js](../public/src/c64.js), [audio.js](../public/src/audio.js)): Switchable `EGA HD`, `C64 1988`, and `CGA` palettes, optional CRT scanlines, Fullscreen API scaling, and synthesized Web Audio sound effects (including 2400-baud modem handshake tones, drone alert klaxon, radar ping, repair chirp, and EMP stun zap).
- **Multiplayer Transports** ([transport.js](../public/src/transport.js), [controller.js](../public/src/controller.js)):
  - **Dial Code (P2P)**: Zero-backend `RTCDataChannel` using raw-deflate + base64url compressed `MW1Z-` offer/answer strings exchanged out-of-band.
  - **Null-Modem (2 Tabs)**: Same-browser `BroadcastChannel` for instant local testing and two-tab play, including a `visibilitychange` background-timer fallback so a hidden host tab does not stall the guest.
  - **Optional Relay Server** ([signaling.mjs](../server/signaling.mjs), [Dockerfile](../server/Dockerfile)): Zero-dependency Node 24 HTTP long-poll room relay for short room codes when you prefer not to paste dial codes.

## Verification Summary

- **Unit tests** (`node --test tests/*.test.mjs`): 52/52 passed across 5 suites (`1.89s`).
- **v2 live browser E2E**:
  - Main menu `BRIDGES: OFF` -> `ON` toggle synced into Solo setup and multiplayer Host staging (`guestSynced: { stagingVis: true, scenario: "full_war", bridges: true }`), and backgrounded-host 2-tab Null-Modem transitioned cleanly to `BATTLE`.
  - `FULL WAR` defaulted to `254` clicks with Recyclers enabled (`REC:ON`) and matched `STATS` (`28/12/6/3`, `DRONES` `05`, `MISSILES` `20`, `COMSPEED`, `TER PTS`, `RECYCLER ACTIVE`, `MAP ID`).
  - Verified magenta `GROUP OPTIONS`, `CLOAKING ON` striped pips, `CUSTOM` 35-cell (`7x5`) grid, `SWEEP RIGHT`, Radar missile launch (`20 -> 19`), Drone launch and live thermal fuel drain, and Support `STATS`/`REPAIR`.
  - **Strict 16-color C64 check** (exhaustive pixel scan across all 6 C64 canvases, plus the airborne C64 drone capture): `badColors: {}` (`repair: 5`, `radar: 7`, `drone: 12`, `strategic: 14`, `tactical: 15`, `telemetry: 5`).
  - **Font loading**: `C64Pixel` loaded via HTTP `200` (`font/ttf`, `document.fonts.check('16px C64Pixel') === true`).
  - **Responsive layout** (`1024x768`, `1280x800`, `1920x1080` across both `c64` and `ega`): `0` document overflow, `0` top-bar/tab-bar overflow, `0` clipped buttons, tabs, or callsigns.
  - **Errors**: `0` console errors, `0` exceptions, `0` CSP violations, `0` HTTP 4xx/5xx responses.
- **Earlier v1 browser checks**: WebRTC manual loopback (`MW1Z-` offer 691 chars / answer 621 chars), optional signaling relay E2E over `127.0.0.1`, literal-text XSS chat escape (`<img src=x onerror=window.__xss=1> HELLO`), and Game Film replay (`ALL` / `BLUE` / `RED`).

## Security Audit

**Manual and Static Audit Status**: Completed across all files in `public/` and `server/`.

| ID | File | Issue | Severity | Status | Remediation |
| --- | --- | --- | --- | --- | --- |
| MW-SEC-001 | [signaling.mjs](../server/signaling.mjs) | `/signal` and `/poll` previously checked room existence (`404`) before validating the `Authorization: Bearer` token, letting unauthenticated callers probe whether a room code existed. | Low | Fixed | Checked Bearer token presence and format before room lookup, performed constant-time `timingSafeEqual` comparison (including a dummy compare on missing rooms), and returned a uniform `401` for missing, malformed, expired, and unauthorized rooms. |
| MW-SEC-002 | [public/index.html](../public/index.html) | Meta CSP cannot enforce `frame-ancestors`, and `connect-src` allows `https:` so the optional user-configured relay works out of the box. | Info | Documented | Added a `TODO(security)` comment in `index.html` and concrete HTTP header examples in [HOSTING.md](../HOSTING.md) to set `frame-ancestors 'none'`, `X-Frame-Options: DENY`, and pin `connect-src` to `'none'` or the exact relay origin. |

### Verified Controls

- **XSS and DOM safety**: Zero occurrences of `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, native `alert`/`confirm`/`prompt`, inline `on*=` handlers, or inline `style=` attributes. Live chat payload confirmed rendered strictly via `textContent`.
- **Protocol and deserialization**: Strict allow-listed runtime validation in [protocol.js](../public/src/protocol.js) strips prototype-pollution keys, caps message/film sizes, enforces coordinate/enum bounds, and bounds `deflate-raw` dial-code inflation in [transport.js](../public/src/transport.js) against decompression bombs.
- **Secrets and storage**: Zero hardcoded secrets or external CDN scripts. `localStorage` is wrapped in `try/catch` and stores only UI preferences (`palette`, `scanlines`, `muted`, `callsign`, `bridges`, `fogShade`). Relay bearer tokens and optional TURN credentials stay strictly in memory, are never placed in URL query strings, and are cleared on teardown.
- **Optional relay hardening**: Binds to `127.0.0.1` by default, rejects wildcard `*` CORS origins, allows only `GET`/`POST`/`OPTIONS`, applies strict security headers (`nosniff`, `DENY`, `no-referrer`, `Permissions-Policy`, `no-store`, `default-src 'none'`), enforces 32 KB body / 18 KB payload / 500-room / 10-minute TTL / per-IP rate limits, avoids logging tokens or SDPs, and runs as non-root `node` in [server/Dockerfile](../server/Dockerfile).
