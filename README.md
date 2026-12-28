# Modem Wars HD

Modem Wars HD is a high-DPI, zero-dependency browser tribute to the 1988 Ozark Softscape real-time tactics classic *Modem Wars*. It pairs procedural Canvas 2D visuals and Web Audio sound effects with all seven classic scenarios, four playable ComCen consoles, Able-Baker battle groups, fog of war, a built-in Trainer AI, Game Film replay recording, and peer-to-peer multiplayer.

## Screenshots

| `EGA HD` (Default Modern Retro) | `C64 1988` (True-to-C64 VIC-II) |
| --- | --- |
| ![Active EGA battle with Alpha wedge and corrected silhouettes](docs/screenshots/v2_05_battle_alpha_ega.png) | ![C64 active v2 battle with corrected 16x16 sprites](docs/screenshots/v2_10_c64_battle.png) |

<div>
<details>
<summary><strong>EGA HD gallery (12 screenshots)</strong></summary>
<table>
<tr>
<td><img src="docs/screenshots/10_title_v2.png" alt="EGA HD title screen" /><br />Title screen</td>
<td><img src="docs/screenshots/v2_01_menu.png" alt="Main menu with BRIDGES OFF toggle" /><br />Main menu (<code>BRIDGES OFF</code>)</td>
</tr>
<tr>
<td><img src="docs/screenshots/07_dial_code.png" alt="WebRTC manual dial code modal" /><br />WebRTC manual dial code modal</td>
<td><img src="docs/screenshots/v2_02_fullwar_setup.png" alt="Standard Full War setup with BRIDGES OFF" /><br />Full War setup (<code>BRIDGES OFF</code>)</td>
</tr>
<tr>
<td><img src="docs/screenshots/v2_13_bridges_on.png" alt="Standard Full War setup with retro-update BRIDGES ON" /><br />Full War setup (<code>BRIDGES ON</code>)</td>
<td><img src="docs/screenshots/v2_03_group_menu.png" alt="Magenta Group Options menu for Group Delta" /><br />Magenta Group Options menu</td>
</tr>
<tr>
<td><img src="docs/screenshots/v2_04_custom_form.png" alt="Interactive 7x5 Custom Formation editor and cloaked striped pips" /><br />Interactive 7x5 Custom Formation editor</td>
<td><img src="docs/screenshots/v2_05_battle_alpha_ega.png" alt="Active EGA battle with Alpha wedge and corrected silhouettes" /><br />Active battle with Alpha wedge</td>
</tr>
<tr>
<td><img src="docs/screenshots/v2_06_radar.png" alt="Monochrome Radar and Missile Defense console" /><br />Radar and Missile Defense console</td>
<td><img src="docs/screenshots/v2_drone_ega.png" alt="Airborne v2 EGA HD thermal Drone Pilot cockpit over friendly wedge" /><br />Airborne Drone Pilot cockpit</td>
</tr>
<tr>
<td><img src="docs/screenshots/v2_08_stats.png" alt="Support Console STATS table" /><br />Support Console <code>STATS</code> table</td>
<td><img src="docs/screenshots/v2_09_repair.png" alt="Support Console REPAIR ComCen schematic" /><br />Support Console <code>REPAIR</code> schematic</td>
</tr>
</table>
</details>
</div>

<div>
<details>
<summary><strong>C64 1988 gallery (10 screenshots)</strong></summary>
<table>
<tr>
<td><img src="docs/screenshots/c64_01_title.png" alt="C64 320x200 title screen" /><br />320x200 title screen</td>
<td><img src="docs/screenshots/c64_02_menu.png" alt="C64 BASIC-bordered console menu" /><br />BASIC-bordered console menu</td>
</tr>
<tr>
<td><img src="docs/screenshots/c64_06_dial_modal.png" alt="C64 Modem Link Console modal" /><br />Modem Link Console modal</td>
<td><img src="docs/screenshots/c64_03_setup.png" alt="C64 setup phase with midline checkerboard fog" /><br />Setup phase with checkerboard fog</td>
</tr>
<tr>
<td><img src="docs/screenshots/c64_04_battle_comcen.png" alt="C64 ComCen selected view with inverted selection box" /><br />ComCen selected view</td>
<td><img src="docs/screenshots/c64_07_battle_spy.png" alt="C64 Spy three-view telemetry blueprint" /><br />Spy three-view telemetry blueprint</td>
</tr>
<tr>
<td><img src="docs/screenshots/v2_10_c64_battle.png" alt="C64 active v2 battle with corrected 16x16 sprites" /><br />Active v2 battle (16x16 sprites)</td>
<td><img src="docs/screenshots/v2_11_c64_radar.png" alt="C64 Radar console with lit DRONE ALERT" /><br />Radar console (<code>DRONE ALERT</code>)</td>
</tr>
<tr>
<td><img src="docs/screenshots/v2_drone_c64.png" alt="Airborne v2 C64 1988 Drone Pilot cockpit in strict VIC-II palette" /><br />Airborne Drone Pilot cockpit</td>
<td><img src="docs/screenshots/v2_12_c64_repair.png" alt="C64 Repair schematic" /><br />Repair schematic</td>
</tr>
</table>
</details>
</div>

For the full v2 breakdown and all 24 inline screenshots (including `CGA`), see [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md).

## Does It Really Work Without a Backend?

**Yes.** The entire game lives in `public/` as plain static ES modules with zero npm dependencies. Two browsers play head-to-head directly over an encrypted WebRTC DTLS `RTCDataChannel` using compressed, copy-paste dial codes (`MW1Z-...`). Solo matches against the Trainer AI and two-tab local Null-Modem matches (via `BroadcastChannel`) need no network connection at all.

Two real-world caveats apply when running purely static over the open internet:

1. **Out-of-band handshake UX**: without a server, the host copies an offer dial code and sends it to the guest over chat, SMS, or email; the guest sends back an answer dial code to finish connecting.
2. **Strict NATs and firewalls**: roughly 10 to 20% of peer pairs sit behind symmetric NATs or restrictive corporate and mobile firewalls that block direct UDP hole-punching. Those pairs need a TURN relay to forward traffic.

Both caveats have small, optional server-side add-ons that leave gameplay strictly peer-to-peer. See [HOSTING.md](HOSTING.md) for static hosting options and the minimal signaling + TURN architecture, and [server/README.md](server/README.md) to run or deploy the optional room-code signaling relay.

## Quickstart

### 1. Serve `public/` locally

From the project root (Python 3 or Node 24 required):

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

Open `http://127.0.0.1:8080` in a modern browser (swap `8080` for `8090` if that port is already busy).

### 2. Play solo or in two local tabs

- **Solo**: pick a scenario and difficulty to play against the built-in Trainer AI.
- **Two-tab Null-Modem**: open `http://127.0.0.1:8080` in two tabs of the same browser, choose the Null-Modem transport with the same channel name, set one tab to Host, and set the other to Guest.

### 3. Play remotely (zero backend)

1. Choose **DIAL CODE (P2P)** in the multiplayer menu.
2. The **Host** creates an offer and copies the generated `MW1Z-` dial code.
3. The **Guest** pastes the offer, generates an answer dial code, and sends it back.
4. The **Host** pastes the answer to lock the P2P carrier and start the match.

### 4. Run with the optional room-code relay (optional)

In a second terminal, start the local signaling server:

```bash
node server/signaling.mjs
```

It listens on `http://127.0.0.1:8787` by default. Enter that URL in the optional **Relay** tab to pair using 8-character room codes (`XXXX-XXXX`). The static site never contacts a relay server unless you explicitly enter a URL.

### 5. Run tests

Requires Node 24+:

```bash
node --test tests/*.test.mjs
```

## Scenarios and Match Options

All seven classic scenarios are included, with the original rosters, ordnance, match clocks, and per-side rules. Match length is `31`, `63`, `127`, or `254` clicks (10 clicks = 1 minute). Enter or share a compact 5-character **`MAP ID`** (or numeric seed) to replay the exact same battlefield. Blue (Team 0) plays the original side A, Red (Team 1) side B.

| Scenario | Default Length | Force per Side | Drones / Missiles | Special Rules |
| --- | --- | --- | --- | --- |
| `STANDARD SCRIMMAGE` | 63 clicks (6.3 min) | 5 Grunts, 5 Riders, ComCen | 0 / 0 | |
| `QB SNEAK` | 63 clicks (6.3 min) | Blue: 3 Riders, ComCen. Red: 5 Grunts, 5 Riders, ComCen | 0 / 8 | Only Red earns territory points |
| `THE BOMB` | 31 clicks (3.1 min) | ComCen only | 4 / 12 | Missile and drone training duel |
| `FACE OFF` | 127 clicks (12.7 min) | 28 Riders, 3 Spies, ComCen | 3 / 12 | |
| `SLUGGERS` | 127 clicks (12.7 min) | 12 Grunts, 12 Riders, 4 Boomers, 3 Spies, ComCen | 3 / 12 | |
| `STANDARD FULL WAR` | 254 clicks (25.4 min) | 28 Grunts, 12 Riders, 6 Boomers, 3 Spies, ComCen 49 (50 units) | 5 / 20 | Recyclers on by default |
| `DEFENDER` | 254 clicks (25.4 min) | 28 Grunts, 12 Riders, 6 Boomers, 3 Spies, ComCen 49 (50 units) | Blue 2 / 20, Red 5 / 8 | Only Blue earns territory points; only Red gets a Recycler (on by default) |

Key match toggles:

- **`BRIDGES` (retro update)**: available in the Main Menu footer and match setup. `OFF` (classic default) generates continuous fordable rivers with slower crossing speed. `ON` makes rivers impassable off-bridge and carves tactical bridge choke points across midfield.
- **`RECYCLERS`**: defaults to each scenario's original setting (`ON` for `FULL WAR` and `DEFENDER`). A rear pad respawns destroyed units on a cooldown timer and pauses whenever an enemy occupies it. `DEFENDER` gives the pad to Red only; forcing `ON` in a scenario without original pads gives both sides one.
- **`COMSPEED`**: scales match pace across levels `1`, `2`, and `3`.
- **`TER PTS`**: multiplies yard-line crossing territory points (`1x` or `2x`).

## ComCen Consoles

Switch live between four dedicated ComCen stations during play:

- **`[F1]` Battle**: the classic three-pane view (48x48 strategic map, 11x11 tactical viewport, and color-coded telemetry CRT). Also toggles Ready during the setup phase.
- **`[F2]` Radar / Missile Defense**: 1-bit monochrome scanner centered on your ComCen, paired with a flashing `DRONE ALERT` lamp, `FIRE` button, and rolling `MISSILES` odometer. Use it to track blurry stealth contacts and intercept incoming enemy drones; launching a missile briefly reveals your ComCen.
- **`[F3]` Drone Pilot**: manual overhead thermal-camera cockpit with a heading compass, 3-digit `FUEL` odometer, `DRONE` counter, `LAUNCH`, and `STRIKE`. Steer airborne drones with `WASD` or arrow keys for live recon and detonate with `Space` or `STRIKE` to EMP-stun nearby enemy units or the enemy ComCen; launching also reveals your ComCen.
- **`[F4]` Support**: three tabs covering `STATS` (force tallies, kills, ordnance, and recycler state), `REPAIR` (unstun the ComCen or repair `Energy`, `Battle`, `Radar`, and `Drone` subsystems on the interactive wireframe schematic), and `MISC` (match options and utilities).

## Groups, Stances, and Formations

Units organize into six Able-Baker phonetic battle groups: `ALPHA`, `BAKER`, `CHARLIE`, `DELTA`, `EASY`, and `FOX` (keys `1` through `6`).

- **Magenta `GROUP OPTIONS`**: configure `Cloaking` (stealth toggle), `Dig In` (entrenched defense after setup delay), `Blitz` (higher speed and damage at the cost of energy drain), `Membership` (add or remove units), `Formation`, and `Direct Unit`.
- **`FORMATION OPTIONS`**: reshape a group with `Sweep Left`, `Sweep Right`, `Reverse`, or `Custom` slot offsets.

## Visual Palettes and True-to-C64 Mode

Switch between **`DOS EGA`**, **`C64 1988`**, and **`CGA PAL 1`** from the Main Menu footer or in-match settings. `C64 1988` renders strictly inside the 16 opaque Commodore 64 VIC-II Colodore/Pepto colors using integer-pixel virtual buffers (`public/src/c64.js`, `public/src/consoles.js`, and `public/src/c64_font.js`), nearest-neighbor scaling, and the bundled `public/fonts/c64-pixel.ttf` bitmap typeface.

## Controls

| Input | Action |
| --- | --- |
| `F1` | Switch to Battle console (or toggle setup Ready) |
| `F2` / `F3` / `F4` | Switch to Radar, Drone Pilot, or Support console |
| Left-click / drag-box | Select a unit or box-select multiple units |
| Right-click | Move selected units or attack targeted enemy |
| `1` to `6` | Select Able-Baker groups `ALPHA` through `FOX` |
| `D` | Move / Set Destination |
| `H` / `G` / `A` / `R` | Unit actions (Hold, Advance, Attack, Retreat) |
| `M` | Launch ComCen missile (or open aiming from Battle) |
| `X` | Launch or detonate ComCen drone |
| `WASD` / Arrow keys | Aim radar crosshair (`F2`) or steer airborne drone (`F3`) |
| `Space` | Fire radar missile (`F2`), trigger EMP strike (`F3`), or pulse repair (`F4`) |
| `C` | Center tactical view on your ComCen |
| `F` | Toggle fullscreen |
| `T` / `Enter` | Open in-game chat |
| `P` / `Esc` | Pause or open menu |

## Security and Privacy Highlights

- Zero `eval`, `new Function`, or `innerHTML`; zero external runtime CDNs for scripts, fonts, images, or audio.
- Every peer message, command, snapshot, dial code, and Game Film passes strict runtime schema and size validation in `public/src/protocol.js`.
- Compressed dial codes inflate through a bounded `ReadableStream` reader to block decompression bombs.
- Optional relay tokens live strictly in memory (never `localStorage` or URL query strings) and are transmitted only via `Authorization: Bearer` headers.
- Direct WebRTC P2P connections expose each player's public IP address (and any non-mDNS local candidates permitted by the browser) to the opponent. Only connect to peers you trust, or force traffic through a TURN relay; see [HOSTING.md](HOSTING.md) for STUN/TURN and privacy details.

## Project Layout

```text
docs/
  WALKTHROUGH.md        Full v2 walkthrough, verification notes, and inline gallery
  screenshots/          24 PNG captures (EGA HD, C64 1988, and CGA)
public/
  index.html            Entry page
  styles.css            Cabinet layout, CRT bezel, and theme styles
  fonts/
    c64-pixel.ttf       Bundled chunky 8x8 C64-style pixel bitmap font
  src/
    constants.js        Shared map, unit, scenario, scoring, and protocol limits
    protocol.js         Runtime validation, sanitization, and MAP ID codec
    mapgen.js           Deterministic symmetric scenario generator (with bridges toggle)
    simulation.js       Authoritative game loop, fog of war, AI, and Game Film
    transport.js        Dial-code codec, Null-Modem, manual WebRTC, and optional relay
    palettes.js         EGA, C64, and CGA color palettes and pixel font helpers
    sprites.js          Procedural Canvas 2D sprites, blueprints, and title art
    c64_font.js         8x8 bitmap glyph tables and draw/measure helpers for C64 mode
    c64.js              Strict 16-color VIC-II Battle Console and title renderer
    consoles.js         Radar/Missile, Drone thermal-camera, and Repair schematic renderers
    renderer.js         Three-pane HiDPI Canvas renderer
    audio.js            Procedural Web Audio synthesizer
    main.js             Application bootstrap and wiring
    controller.js       Match lifecycle, networking sync, HUD, and replay controller
    input.js            Pointer, selection box, and keyboard input handling
server/
  signaling.mjs         Optional zero-dependency Node 24 signaling relay
  Dockerfile            Minimal non-root container image for Cloud Run or Docker
  README.md             Relay deployment and TURN notes
tests/
  *.test.mjs            Node built-in test suites
HOSTING.md              Static hosting, security headers, privacy, and relay architecture
```
