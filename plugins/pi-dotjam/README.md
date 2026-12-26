# DotJam

One shared pixel board in Pi Roam, mirrored to one [Ulanzi TC002 Pixbar](https://www.ulanzi.com/products/tc002-pixbar-smart-pixel-clock-ii). The page talks only to Pi. The server owns the device connection and saves the board even when the clock is offline.

## Use

DotJam is an app of its own: open it from its tile on **Home**, or with ⌘K → **Switch app**. It isn't in Coding's sidebar or a session's tabs. **Share** in its header (Admins) opens the board's settings, where you share the **board itself**, not Global or a coding project, with friends as **Participant** to let them paint. Invites, and links from before DotJam was an app, lead guests straight to the board. Viewers can watch; only a human Admin gets the clear-all control. Inherited roles also apply. Painters can overwrite or erase individual cells, including each other's. The latest committed edit to each touched cell wins.

On a phone, turn the device sideways or tap **Rotate** to turn the editor 90° even with portrait lock on. Tap again to return. This changes only your view, not the clock or anyone else’s board.

Choose a swatch and drag, or use the arrows and Space with the board focused. Black turns a pixel off. Alt-click samples a pixel. Everyone with the board open sees a ring around the cell another's pointer is over, with their name on it (the page only; the clock shows no pointers). On a small screen, **Hide colors** tucks the palette away and **Colors** brings it back. Select DotJam with the clock's dial. Updates don't steal focus from another page. “Synced” means the firmware acknowledged the last still, not that the page is currently visible. The first board starts with the rocket in [the launch card](assets/dotjam-x.png).

## Setup

Run `npm ci --ignore-scripts` here. On the Pi server use the [ulanzi-tc002](https://github.com/doitian/ulanzi-tc002) device cache: `$TC002_DATA_DIR/device.json` or `$XDG_CONFIG_HOME/ulanzi-tc002/device.json` (default `~/.config/ulanzi-tc002/device.json`). Example with placeholders:

```json
{"ip":"192.168.1.30","mac":"001122334455"}
```

Install this directory as a local Pi Roam plugin source. The server uploads on startup and on changes. Reserve the clock's address in DHCP or update the cache if it moves (`TC002_DEVICE_IP` overrides the IP). No subnet sweep. Before each upload `GET /getBase` must return the expected MAC. This guards against an address being reassigned, not impersonation. Keep the clock on a trusted LAN; its HTTP API is unauthenticated. Don't expose it to invitees or the internet.

## Display and transport

- [Panel notes](https://github.com/atomicstack/tc002-customisation/blob/main/LED-SPI.md): 52 × 16 (832) RGB pixels, three 8-bit channel inputs (16,777,216 RGB combinations before the firmware's brightness and level curve). This is not a claim that all those colors look distinct. GIF allows 256 entries per color table; the editor uses 24 fixed colors including off.
- [HTTP API](https://github.com/atomicstack/tc002-customisation/blob/main/HTTP-API.md#custom-apps) and [Ian's uploader](https://github.com/doitian/ulanzi-tc002/blob/main/src/ulanzi_tc002/frames.py): `POST /api/custom?name=DotJam` with `{"image":[{"data":"data:image/gif;base64,…","position":[0,0]}]}` creates or replaces that page only. Success requires HTTP success and JSON `code: 200`. `GET /api/customList` lists pages. `POST /api/switchDiyApp?name=DotJam` selects it on compatible firmware.
- Sample every 60 ms during bursts; collect the first 120 ms, then overlap playback with collecting the next GIF. Allow one upload at a time. Schedule its replacement using estimated round-trip time and the GIF duration. Keep only the most recent six samples under load. Merge identical samples into one delay capped at five ticks (300 ms). A single-frame GIF settles the final state. Failures retry the latest drawing with exponential backoff up to 30 s. No idle frame uploads.

Run `npm run check`, `npm test` and `npm run test:page`. Tests use fake senders, never the physical clock.
