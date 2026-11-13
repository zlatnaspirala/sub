# NodeDesk — Node.js Native Remote Desktop & Signaling Bridge

Remote desktop built with **Node.js + Client JS** (zero C# and zero FFmpeg required), supporting direct LAN connections, strict-NAT outbound WebSocket bridging, and WebRTC signaling.

---

## Can You Build Remote Desktop with Native Node.js + Client JS?

**Yes — with one clear boundary:**

- **Node.js standard library (`node:http`, `node:net`, `node:zlib`)** handles HTTP, WebSockets, room routing, binary framing, and signaling, but has **no built-in OS framebuffer or HID input injection APIs**.
- **Native Node.js (no FFmpeg, no C#)** replaces both FFmpeg and C# inside a single `node` process using:
  - **Screen capture:** `node-screenshots` (prebuilt Rust N-API module wrapping Windows DXGI, macOS CoreGraphics, and Linux X11/Wayland) or `koffi` calling `gdi32.dll` (`BitBlt` / `GetDIBits`) directly from JS.
  - **Mouse & keyboard control:** `koffi` C FFI calling `user32.dll` (`SetCursorPos`, `mouse_event`, `keybd_event`, `VkKeyScanW`) on Windows, `libX11.so.6` + `libXtst.so.6` on Linux X11, or `CoreGraphics` on macOS (or `@nut-tree-fork/nut-js` cross-platform).
- **Client JS viewer:** Decodes binary WebSocket image frames off the main thread via `createImageBitmap(blob)` + `<canvas>` (or hardware H.264/VP9 via `WebCodecs VideoDecoder` / WebRTC), and sends normalized `[0..1]` pointer and keyboard events back to Node.js.

---

## All Network & Deployment Scenarios

### Scenario 1: Direct LAN / Open Port (`Node.js -> Remote Browser`)
**Best for:** Home/office LAN, VPN (WireGuard/Tailscale), or servers with an open port.  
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
3. Open `http://<HOST_IP>:8080` from any Remote Browser (or point the **Live Node -> Browser** viewer at `ws://<HOST_IP>:8080/ws`).

---

### Scenario 2: Strict NAT / Corporate Firewall / CGNAT — Zero Open Ports (`Outbound WSS Bridge`)
**Best for:** Target PC behind strict router/CGNAT/firewall where **no inbound ports can be opened**.  
Both the Host PC and the Remote Browser make **outbound** TLS/WebSocket connections (`wss://` over port `443`) to a public **Signaling & Bridge Server**.

```text
[Target PC (Strict NAT, 0 open ports)]          [Public Bridge Server]          [Remote Browser]
  node agent-nat.mjs  --- outbound wss:// --->   server.ts / signaling-bridge  <--- outbound wss:// ---  Viewer
```

1. Deploy `signaling-bridge.mjs` (or run this repo's `server.ts`) on any public HTTPS host (Cloud Run, Fly.io, Railway, Render, or a VPS behind Nginx/Caddy).
2. On the target PC (behind strict NAT):
   ```bash
   npm install ws node-screenshots koffi
   node agent-nat.mjs
   ```
   `agent-nat.mjs` automatically reconnects every 3 seconds if the network drops.
3. Open the **Signaling & NAT Bridge** tab in **Live Node -> Browser**, enter the same `Session ID` and optional `PIN` (or click `Join` under Active Sessions), and control the machine immediately.

---

### Scenario 3: Strict NAT + WebRTC P2P Hole Punching (`SDP/ICE Signaling + TURN Fallback`)
**Best for:** Lowest possible WAN latency (UDP instead of TCP head-of-line blocking) when both peers are behind cone/restricted NATs.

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
**Best for:** Keeping Scenario 1's single-file `desktop-host.mjs` without deploying your own bridge server.

- **Cloudflare Tunnel (`cloudflared`):**
  ```bash
  node desktop-host.mjs
  cloudflared tunnel --url http://localhost:8080
  ```
  Gives you a public `https://....trycloudflare.com` URL that tunnels straight to your local `Node.js -> Remote Browser` server with zero open router ports.
- **Tailscale / ZeroTier:** Run `node desktop-host.mjs` and open `http://<tailscale-ip>:8080` directly over encrypted WireGuard P2P/DERP.
- **Reverse SSH (`ssh -R`):**
  ```bash
  ssh -N -R 8080:127.0.0.1:8080 user@your-vps.example.com
  ```

---

### Scenario 5: Built-in Server-Side Node.js Demo (`NodeHostEngine`)
This project includes a live zero-Host-browser demo in `src/server/nodeHostEngine.ts` mounted at `/ws/direct-node`:
- Pure Node.js (`node:zlib`) renders an `800×450` RGBA framebuffer in server memory and compresses PNG frames directly to `/ws/direct-node`.
- Remote Browser drags, clicks, paint strokes, and keystrokes are processed directly inside Node.js without any browser screen-share tab.

---

## Wire Protocol Specification

### Binary Video Frame Packet (`Host -> Bridge -> Viewer`)
Every frame is sent as a binary WebSocket message (`ws.binaryType = 'arraybuffer'`), avoiding the +33% Base64 JSON penalty:

| Offset | Size | Type | Description |
| :--- | :--- | :--- | :--- |
| `0` | 1 byte | `uint8` | Packet type (`0x01` = full frame JPEG/WebP/PNG) |
| `1` | 4 bytes | `uint32BE` | Frame width in pixels |
| `5` | 4 bytes | `uint32BE` | Frame height in pixels |
| `9` | 4 bytes | `uint32BE` | Monotonic frame sequence number |
| `13` | `N` bytes | `bytes` | Raw encoded image bytes (JPEG, WebP, or PNG) |

### JSON Control & Signaling Messages
- **Room Join:** `{ "type": "session:join", "sessionId": "desk-main", "role": "host" | "viewer", "pin": "..." }`
- **Pointer Input (`[0..1]` normalized):** `{ "type": "input:pointer", "action": "move" | "down" | "up" | "wheel", "x": 0.5, "y": 0.5, "button": 0, "deltaY": 0 }`
- **Keyboard Input:** `{ "type": "input:key", "action": "down" | "up", "key": "a", "code": "KeyA", "ctrlKey": false, "shiftKey": false, "altKey": false }`
- **Clipboard Sync:** `{ "type": "clipboard:text", "text": "..." }`
- **WebRTC Signaling:** `{ "type": "rtc:offer" | "rtc:answer" | "rtc:ice", "sdp": "...", "candidate": {...}, "toPeerId": "..." }`
- **RTT Heartbeat:** `{ "type": "ping", "ts": 1700000000000 }` -> `{ "type": "pong", "ts": ..., "serverTs": ... }`

---

## OS Permissions & Caveats

| Platform | Screen Capture | Mouse / Keyboard Injection | Notes |
| :--- | :--- | :--- | :--- |
| **Windows 10/11** | `node-screenshots` (DXGI) or `gdi32.dll BitBlt` | `user32.dll` (`SetCursorPos`, `mouse_event`, `keybd_event`) | Run elevated if you need to control UAC prompts or Administrator windows (UIPI). |
| **Linux (X11)** | `node-screenshots` or `XGetImage` | `libX11` + `libXtst` (`XTestFake*`) | Requires `DISPLAY` env var and `libxtst` installed (`sudo apt install libxtst6`). |
| **Linux (Wayland)** | PipeWire / `xdg-desktop-portal` | `libei` / `uinput` | Wayland blocks XTest across apps; use X11 session or `xdg-desktop-portal` + `uinput`. |
| **macOS** | `node-screenshots` (CoreGraphics / ScreenCaptureKit) | `CoreGraphics` (`CGEventPost`) | Grant **Screen Recording** and **Accessibility** permissions to Terminal / Node in System Settings. |

---

## Running This Project Locally

```bash
npm install
npm run dev
```

- Web UI & Relay / Signaling Server: `http://localhost:3000`
- Direct Node.js Demo WebSocket: `ws://localhost:3000/ws/direct-node`
- Strict-NAT Bridge & WebRTC Signaling WebSocket: `ws://localhost:3000/ws`
- Active Sessions API: `GET /api/sessions`
- STUN/TURN Config API: `GET /api/ice-servers`
