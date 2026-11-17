# sub v1.0.0 — Magic Remote Controlling of Machine

Full-screen remote desktop, hardware commands, system audio, and OS mouse/keyboard control built with **Node.js + Client JS**, supporting direct LAN connections, strict-NAT outbound WebSocket bridging, multi-monitor switching, and WebRTC signaling.

If you use default input parameters you can take remote control on your machine from:
Just add good session name and pin to protect remote access.

https://sub-co54.onrender.com

---

## Architecture Overview: Native Node.js + Client JS

- **Node.js standard library (`node:http`, `node:net`, `node:zlib`)** handles HTTP, WebSockets, room routing, binary framing, and signaling, but has **no built-in OS display capture or HID input injection APIs**.
- **Native Node.js Host (`desktop-host.mjs` / `agent-nat.mjs`)** runs capture, JPEG encoding, WebSocket transport, and OS input inside a single `node` process:
  - **Full-screen capture:** `node-screenshots` (prebuilt Rust N-API module wrapping Windows DXGI Desktop Duplication, macOS CoreGraphics/ScreenCaptureKit, and Linux X11/Wayland) or `koffi` calling `gdi32.dll` (`BitBlt` / `GetDIBits`) directly from JS.
  - **OS mouse & keyboard injection:** `koffi` C FFI calling native OS APIs directly (`user32.dll` on Windows, `libX11` + `libXtst` on Linux X11, `CoreGraphics` on macOS).
- **Client JS Remote Viewer:** Decodes binary WebSocket image packets off the main thread via `createImageBitmap(blob)` + `<canvas>`, supports browser **Fullscreen** (`requestFullscreen()`) and **Standalone New-Tab Client** (`?view=studio&client=1`), and sends normalized `[0..1]` pointer, drag, wheel, and keyboard events back to Node.js.

### Supported Node.js Native Desktop Architectures

| Stack | Screen Capture | Input Injection | Client JS Decoder | External Binaries | LAN Latency | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Direct Node.js (`node-screenshots + koffi + ws`)** | `node-screenshots` (Rust N-API: DXGI / CoreGraphics / X11) | `koffi` calling `user32.dll` / `libXtst` / `CoreGraphics` | `createImageBitmap()` + `<canvas>` | None (npm N-API/FFI) | 20–45 ms | Direct Node -> Browser |
| **Direct Node.js (Pure `koffi` Win32 + `sharp`)** | `gdi32.dll BitBlt / GetDIBits` via `koffi` | `user32.dll` `SetCursorPos` / `mouse_event` / `keybd_event` | `createImageBitmap()` + `<canvas>` | None (Windows DLLs) | 25–60 ms | Direct Node -> Browser |
| **Direct Node.js (`@nut-tree-fork/nut-js + sharp`)** | `nut-js` `screen.grab()` | `nut-js` mouse & keyboard automation | `createImageBitmap()` + `<canvas>` | None (npm packages) | 30–70 ms | Direct Node -> Browser |
| **Pure Node.js Stdlib (`node:*`)** | Not available (no OS framebuffer API) | Not available (no OS HID API) | `createImageBitmap()` + `<canvas>` | None | N/A | Transport Only |
| **Node.js WebRTC + Client WebCodecs** | DXGI / PipeWire via `node-datachannel` or `werift` | WebRTC DataChannel -> `koffi` | WebCodecs `VideoDecoder` -> Canvas/WebGL | Optional encoder addon | 12–30 ms | Hybrid / Reference |
| **Audio-Only (`audio-host.mjs`)** | OS Audio Loopback (WASAPI / `parec` / BlackHole) | None (audio-only) | Web Audio API (`AudioContext`) | `parec` or `ffmpeg` | 25–55 ms | Direct Node -> Browser |

### 4-Stage Native Node.js -> Client JS Pipeline

1. **Screen Grab (`node-screenshots` / `BitBlt`)**: Call `monitor.captureImage()` in Node.js (Rust DXGI/CoreGraphics/X11) or `koffi` `gdi32.dll BitBlt`.
2. **Frame Encoding (In-Process JPEG / WebP)**: Encode directly in Node.js via `image.toJpeg()` or `sharp(rgba).jpeg()` with a 13-byte binary header (`0x01`) over `ws`.
3. **Client JS Decode (`createImageBitmap()` + Canvas)**: Remote browser receives binary `ArrayBuffer`, decodes off-thread via `createImageBitmap()`, and draws onto `<canvas>`.
4. **Mouse, Keyboard & Hardware (`koffi` OS FFI)**: Invoke `koffi.load('user32.dll')` or `libXtst` to run `SetCursorPos`, `mouse_event`, `keybd_event`, plus Win32 machine controls (`winmm.dll`, `user32.dll`, `kernel32.dll`).

---

## Technical Internals

### 1. Multi-Monitor Full-Screen Capture & Selection
- At startup, the Node.js host enumerates all displays via `Monitor.all()`, capturing each monitor's `{ index, name, width, height, x, y, isPrimary }` metadata and selecting the primary display by default.
- The host advertises `monitors` and `activeMonitorIndex` in `session:join` / `session:joined` / `session:state`.
- When the remote browser switches displays, it sends `{ "type": "monitor:select", "index": N }`. The host switches the capture target to `monitors[N]` and immediately updates the input driver bounds `(x, y, width, height)` so mouse coordinates map accurately onto the selected screen.

### 2. Remote Mouse & Keyboard Injection (`koffi` FFI)
- **Browser capture:** Pointer coordinates `(clientX, clientY)` are normalized against `canvas.getBoundingClientRect()` into `[0.0 .. 1.0]`. Pointer `move` events are throttled at **60 Hz (`16 ms`)**; `down`, `up`, `wheel` (with `e.preventDefault()` to lock page scroll), and `setPointerCapture` drags are sent immediately.
- **Host de-normalization:** Normalized coordinates map to physical screen pixels using the active monitor's virtual desktop origin:
  ```js
  px = bounds.x + Math.round(clamp01(msg.x) * (bounds.w - 1))
  py = bounds.y + Math.round(clamp01(msg.y) * (bounds.h - 1))
  ```
- **Platform FFI drivers:**
  - **Windows (`win32`):** Calls `SetProcessDPIAware()` in `user32.dll` at startup so `SetCursorPos(px, py)` matches `node-screenshots` physical pixels 1:1 on 125%–200% DPI displays; injects left/right/middle clicks and `WHEEL_DELTA (120)` scroll via `mouse_event`, and keys via `keybd_event` + `VkKeyScanW`.
  - **Linux (`X11`):** Opens `DISPLAY` via `libX11.so.6` (`XOpenDisplay`) and injects absolute motion, button presses/releases (including wheel buttons `4`/`5`), and keycodes via `libXtst.so.6` (`XTestFakeMotionEvent`, `XTestFakeButtonEvent`, `XTestFakeKeyEvent`, `XFlush`).
  - **macOS (`darwin`):** Calls `CoreGraphics` (`CGEventCreateMouseEvent` for move, left/right/middle click, and drag events; `CGEventCreateScrollWheelEvent`; `CGEventCreateKeyboardEvent`; `CGEventPost`).

### 3. Native Windows API Calls (`koffi` DLL FFI)
Node.js can invoke Win32 system DLLs directly from JavaScript (no C# or PowerShell):
- **Open / Close CD Tray (`winmm.dll`):** `mciSendStringA('set cdaudio door open', null, 0, null)` and `'set cdaudio door closed'`.
- **Rotate Screen 0° / 90° / 180° / 270° (`user32.dll`):** `EnumDisplaySettingsA` reads `DEVMODEA`, updates `dmDisplayOrientation` (swapping `dmPelsWidth` / `dmPelsHeight` between landscape and portrait), and commits with `ChangeDisplaySettingsA`.
- **Session & Hardware (`user32.dll` / `kernel32.dll`):** `LockWorkStation()`, monitor sleep via `PostMessageA(0xffff, WM_SYSCOMMAND, SC_MONITORPOWER, 2)`, `VK_VOLUME_MUTE`, and `Beep(freq, duration)`.

### 4. Backpressure & Frame-Drop Control
- **Host side:** A capture-in-flight guard prevents overlapping async screen grabs, and frames are skipped whenever `ws.bufferedAmount` exceeds `1.5 MB` (direct host) or `2.0 MB` (relay bridge) to prevent TCP buffer bloat and multi-second input lag.
- **Client side:** An in-flight decode flag (`decodingBusy`) drops intermediate frames if `createImageBitmap()` is still decoding a previous packet, keeping the browser main thread responsive for pointer and keyboard dispatch.

---

## Network & Deployment Scenarios

### Scenario 1: Direct LAN / Open Port (`Node.js -> Remote Browser`)
**Best for:** Home/office LAN, VPN (WireGuard/Tailscale), or hosts with an open port.  
**No bridge server and no Host browser tab needed.**

```text
[Target PC: node desktop-host.mjs (:8080)]  <==== Binary WS + Input ====>  [Remote Browser]
```

1. Generate/download `desktop-host.mjs` (or `desktop-host-win32.mjs` / `desktop-host-nut.mjs`) from the **Host Code** tab.
2. On the target PC:
   ```bash
   npm install ws node-screenshots koffi
   node desktop-host.mjs
   ```
3. Open `http://<HOST_IP>:8080` from any Remote Browser (or switch **Remote Desktop** to **Direct LAN Host (`ws://`)** and connect to `ws://<HOST_IP>:8080/ws`).

---

### Scenario 2: Strict NAT / Corporate Firewall / CGNAT — Zero Open Ports (`Outbound WSS Bridge`)
**Best for:** Target PC behind a strict router, CGNAT, or firewall where **no inbound ports can be opened**.  
Both the Host PC and the Remote Browser make **outbound** TLS/WebSocket connections (`wss://` over port `443`) to this Signaling & Bridge server.

```text
[Target PC (Strict NAT, 0 open ports)]          [Public Bridge Server]          [Remote Browser]
  node agent-nat.mjs  --- outbound wss:// --->   server.ts / signaling-bridge  <--- outbound wss:// ---  Viewer
```

1. Deploy `signaling-bridge.mjs` (or run this repo's `server.ts`) on any public HTTPS host (Cloud Run, Fly.io, Railway, Render, or a VPS behind Nginx/Caddy).
2. Download the pre-configured `agent-nat.mjs` directly from the **Remote Desktop** waiting screen (or the **Host Code** tab) and run on the target PC:
   ```bash
   npm install ws node-screenshots koffi
   node agent-nat.mjs
   ```
   `agent-nat.mjs` automatically reconnects every 3 seconds if the connection drops.
3. The session appears under **Active Remote PC Sessions**; click **Fullscreen** for full-screen desktop control or **Open Client in New Tab** (`?view=studio&client=1`) for a dedicated viewer window.

---

### Scenario 3: Strict NAT + WebRTC P2P Hole Punching (`SDP/ICE Signaling + TURN Fallback`)
**Best for:** Lowest WAN latency (UDP instead of TCP head-of-line blocking) when peers are behind cone/restricted NATs.

```text
1. Signaling Phase (via /ws):
   Host  <-- rtc:offer / rtc:answer / rtc:ice -->  Signaling Server (server.ts)  <-- rtc:* -->  Remote Browser

2a. Cone NAT (Hole Punch Succeeds):
   Host (node-datachannel / werift)  <======== Direct P2P UDP Media/DataChannel ========>  Remote Browser

2b. Symmetric NAT (UDP Blocked):
   Option A: Configure TURN_URL / TURN_USERNAME / TURN_CREDENTIAL in .env for UDP/TCP TURN relay.
   Option B: Automatic fallback to Scenario 2 (WSS Binary Frame Bridge on /ws).
```

- `server.ts` exposes `GET /api/ice-servers` (returns STUN + optional TURN config from `.env`) and routes `rtc:offer`, `rtc:answer`, and `rtc:ice` messages between `host` and `viewer` peers in the same `sessionId` room.

---

### Scenario 4: Zero-Port Tunneling (Cloudflare Tunnel / Tailscale / Reverse SSH)
**Best for:** Using Scenario 1's single-file `desktop-host.mjs` over the internet without deploying a bridge server.

- **Cloudflare Tunnel (`cloudflared`):**
  ```bash
  node desktop-host.mjs
  cloudflared tunnel --url http://localhost:8080
  ```
- **Tailscale / ZeroTier:** Run `node desktop-host.mjs` and open `http://<tailscale-ip>:8080` directly over WireGuard.
- **Reverse SSH (`ssh -R`):**
  ```bash
  ssh -N -R 8080:127.0.0.1:8080 user@your-vps.example.com
  ```

---

### Scenario 5: Audio-Only System Audio Stream (`audio-host.mjs` -> Web Audio API)
**Best for:** Streaming PC system audio (`48 kHz` 16-bit stereo PCM) with zero screen capture or FFI dependencies (`npm install ws` only).

```text
[Target PC: node audio-host.mjs]  --- 0x02 Binary 48kHz Stereo PCM --->  [Browser Web Audio API AudioContext]
```

- **Strict-NAT Bridge mode (default):** `node audio-host.mjs` connects outbound via WSS to `/ws` on `sessionId`.
- **Direct LAN mode:** `node audio-host.mjs --direct` serves an embedded Web Audio listener on `http://<HOST_IP>:8080`.
- **Synthetic Verification Tone:** `node audio-host.mjs --test-tone` emits a clean `48 kHz` stereo chord if no OS loopback driver (`parec` / `ffmpeg` WASAPI/dshow / BlackHole) is present.

---

### Scenario 6: Headless Loopback Diagnostic (`NodeHostEngine`)
Because cloud containers run headless with no physical monitor, `src/server/nodeHostEngine.ts` exposes an optional loopback diagnostic stream at `/ws/direct-node` (triggered explicitly via **Test Loopback Engine Only**) to verify binary `0x01` PNG framing, `0x02` PCM audio synthesis, and pointer/keyboard round-trips without connecting a physical PC.

---

## Wire Protocol Specification

### Binary Frame Packet (`0x01` Video · `Host -> Bridge -> Viewer`)
Every video frame is sent as a binary WebSocket message (`ws.binaryType = 'arraybuffer'`), avoiding the +33% Base64 JSON overhead:

| Offset | Size | Type | Description |
| :--- | :--- | :--- | :--- |
| `0` | 1 byte | `uint8` | Packet type (`0x01` = full frame JPEG/WebP/PNG) |
| `1` | 4 bytes | `uint32BE` | Frame width in pixels |
| `5` | 4 bytes | `uint32BE` | Frame height in pixels |
| `9` | 4 bytes | `uint32BE` | Monotonic frame sequence number |
| `13` | `N` bytes | `bytes` | Raw encoded image bytes (JPEG, WebP, or PNG) |

### Binary Audio Packet (`0x02` PCM · `Host -> Bridge -> Viewer`)
System audio chunks use a matching 13-byte big-endian header decoded by Web Audio API (`AudioContext` + `AudioBufferSourceNode`):

| Offset | Size | Type | Description |
| :--- | :--- | :--- | :--- |
| `0` | 1 byte | `uint8` | Packet type (`0x02` = interleaved PCM audio chunk) |
| `1` | 4 bytes | `uint32BE` | Sample rate in Hz (e.g., `48000`) |
| `5` | 2 bytes | `uint16BE` | Channel count (`1` = mono, `2` = stereo) |
| `7` | 2 bytes | `uint16BE` | Bits per sample (`16` = signed `Int16LE`, `32` = `Float32LE`) |
| `9` | 4 bytes | `uint32BE` | Monotonic audio packet sequence number |
| `13` | `N` bytes | `bytes` | Interleaved PCM audio samples |

### JSON Control & Signaling Messages
- **Room Join:** `{ "type": "session:join", "sessionId": "desk-main", "role": "host" | "viewer", "pin": "...", "audioCapable": true, "audioOnly": false, "monitors": [...], "activeMonitorIndex": 0 }`
- **Monitor Switch (`Viewer -> Host`):** `{ "type": "monitor:select", "index": 0 }`
- **Audio Transmission Toggle (`Viewer -> Host`):** `{ "type": "audio:toggle", "enabled": true }` -> `{ "type": "audio:state", "streaming": true, "sampleRate": 48000, "channels": 2 }`
- **Pointer Input (`[0..1]` normalized):** `{ "type": "input:pointer", "action": "move" | "down" | "up" | "wheel", "x": 0.5, "y": 0.5, "button": 0, "deltaY": 0 }`
- **Keyboard Input:** `{ "type": "input:key", "action": "down" | "up", "key": "a", "code": "KeyA", "ctrlKey": false, "shiftKey": false, "altKey": false }`
- **Clipboard Sync:** `{ "type": "clipboard:text", "text": "..." }`
- **WebRTC Signaling:** `{ "type": "rtc:offer" | "rtc:answer" | "rtc:ice", "sdp": "...", "candidate": {...}, "toPeerId": "..." }`
- **RTT Heartbeat:** `{ "type": "ping", "ts": 1700000000000 }` -> `{ "type": "pong", "ts": ..., "serverTs": ... }`

---

## OS Permissions & Caveats

| Platform | Screen Capture | Mouse / Keyboard Injection | Notes |
| :--- | :--- | :--- | :--- |
| **Windows 10/11** | `node-screenshots` (DXGI) or `gdi32.dll BitBlt` | `user32.dll` (`SetProcessDPIAware`, `SetCursorPos`, `mouse_event`, `keybd_event`) | Run elevated if you need to control UAC prompts or Administrator windows (UIPI). |
| **Linux (X11)** | `node-screenshots` or `XGetImage` | `libX11` + `libXtst` (`XTestFake*`) | Requires `DISPLAY` env var and `libxtst` installed (`sudo apt install libxtst6`). |
| **Linux (Wayland)** | PipeWire / `xdg-desktop-portal` | `libei` / `uinput` | Wayland blocks XTest across apps; use an X11 session or `xdg-desktop-portal` + `uinput`. |
| **macOS** | `node-screenshots` (CoreGraphics / ScreenCaptureKit) | `CoreGraphics` (`CGEventCreate*`, `CGEventPost`) | Grant **Screen Recording** and **Accessibility** permissions to Terminal / Node in System Settings. |

---

## Running This Project Locally

```bash
npm install
npm run dev
```

- Web UI & Relay / Signaling Server: `http://localhost:3000`
- Standalone Client View: `http://localhost:3000/?view=studio&client=1&mode=nat-relay&session=desk-main`
- Strict-NAT Bridge & WebRTC Signaling WebSocket: `ws://localhost:3000/ws`
- Loopback Diagnostic WebSocket: `ws://localhost:3000/ws/direct-node`
- Active Sessions API: `GET /api/sessions`
- STUN/TURN Config API: `GET /api/ice-servers`
- Health Check API: `GET /api/health`
