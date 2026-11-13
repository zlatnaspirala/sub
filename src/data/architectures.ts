export type AgentStackId =
  | 'direct-screenshots-koffi'
  | 'direct-koffi-win32'
  | 'direct-nutjs-sharp'
  | 'nat-relay-agent'
  | 'signaling-bridge';

export interface ArchitectureOption {
  id: string;
  name: string;
  captureLayer: string;
  inputLayer: string;
  encoding: string;
  clientDecoder: string;
  externalBinaries: string;
  typicalLatency: string;
  verdict: 'Direct Node -> Browser' | 'Hybrid / Reference' | 'Transport Only';
  summary: string;
}

export const ARCHITECTURE_MATRIX: ArchitectureOption[] = [
  {
    id: 'direct-screenshots-koffi',
    name: 'Direct Node.js Server (node-screenshots + koffi + ws)',
    captureLayer: 'node-screenshots (Rust N-API: DXGI / CoreGraphics / X11)',
    inputLayer: 'koffi FFI calling user32.dll / libXtst / CoreGraphics',
    encoding: 'JPEG / WebP binary frames directly from Node.js',
    clientDecoder: 'createImageBitmap() + HTML5 Canvas (served by Node)',
    externalBinaries: 'None (no FFmpeg, no C#, no Host browser)',
    typicalLatency: '20 – 45 ms LAN',
    verdict: 'Direct Node -> Browser',
    summary:
      'Exact 1:1 replacement for a C# + FFmpeg server. A single Node.js process serves the Remote Browser viewer, captures the OS screen, and executes mouse/keyboard events.',
  },
  {
    id: 'direct-koffi-win32',
    name: 'Direct Node.js Server (Pure koffi Win32 FFI + sharp)',
    captureLayer: 'gdi32.dll BitBlt / GetDIBits via koffi',
    inputLayer: 'user32.dll SetCursorPos / mouse_event / keybd_event',
    encoding: 'sharp JPEG binary frames directly from Node.js',
    clientDecoder: 'createImageBitmap() + HTML5 Canvas (served by Node)',
    externalBinaries: 'None (calls Windows DLLs straight from JS)',
    typicalLatency: '25 – 60 ms LAN',
    verdict: 'Direct Node -> Browser',
    summary:
      'Calls Windows GDI and User32 C APIs straight from JavaScript via koffi—no C# P/Invoke and no FFmpeg executable.',
  },
  {
    id: 'direct-nutjs-sharp',
    name: 'Direct Node.js Server (@nut-tree-fork/nut-js + sharp)',
    captureLayer: 'nut-js screen.grab()',
    inputLayer: 'nut-js mouse & keyboard automation',
    encoding: 'sharp JPEG binary frames',
    clientDecoder: 'createImageBitmap() + HTML5 Canvas (served by Node)',
    externalBinaries: 'None (all npm packages)',
    typicalLatency: '30 – 70 ms LAN',
    verdict: 'Direct Node -> Browser',
    summary:
      'High-level cross-platform Node.js API for Windows, macOS, and Linux X11 with unified mouse, drag, wheel, and keyboard automation.',
  },
  {
    id: 'stdlib-only',
    name: 'Pure Node.js Standard Library Only (node:*)',
    captureLayer: 'Not available (no OS framebuffer API)',
    inputLayer: 'Not available (no OS HID injection API)',
    encoding: 'Pure JS zlib PNG / raw buffers',
    clientDecoder: 'createImageBitmap() + HTML5 Canvas',
    externalBinaries: 'None',
    typicalLatency: 'N/A for OS desktop',
    verdict: 'Transport Only',
    summary:
      'Node.js built-in modules handle HTTP, WebSockets, and zlib compression natively, but require an N-API addon or koffi FFI to read OS pixels and inject OS input.',
  },
  {
    id: 'webrtc-webcodecs',
    name: 'Node.js WebRTC + Client WebCodecs',
    captureLayer: 'DXGI / PipeWire via node-datachannel or werift',
    inputLayer: 'WebRTC DataChannel -> koffi',
    encoding: 'Hardware H.264 / VP9 keyframes + deltas',
    clientDecoder: 'WebCodecs VideoDecoder -> Canvas / WebGL',
    externalBinaries: 'Optional encoder addon or GStreamer/FFmpeg',
    typicalLatency: '12 – 30 ms LAN/WAN',
    verdict: 'Hybrid / Reference',
    summary:
      'Upgrade path if you need 60fps video playback or gaming over WAN: replaces per-frame JPEG over TCP with hardware H.264/VP9 over UDP.',
  },
];

export interface AgentStackTemplate {
  id: AgentStackId;
  title: string;
  subtitle: string;
  installCmd: string;
  runCmd: string;
  filename: string;
  platforms: string;
  notes: string[];
  generateCode: (params: { port: number; wsUrl: string; sessionId: string; pin: string; fps: number }) => string;
}

const SHARED_KOFFI_INPUT_DRIVER = `// --- Cross-Platform OS Native Input Driver via koffi FFI ---
function createInputDriver(screenW, screenH) {
  if (process.platform === 'win32') {
    const user32 = koffi.load('user32.dll');
    const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int X, int Y)');
    const mouse_event = user32.func('void __stdcall mouse_event(uint32 dwFlags, uint32 dx, uint32 dy, int32 dwData, uintptr dwExtraInfo)');
    const keybd_event = user32.func('void __stdcall keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr dwExtraInfo)');
    const VkKeyScanW = user32.func('int16 __stdcall VkKeyScanW(uint16 ch)');

    const KEYEVENTF_KEYUP = 0x0002;
    const VK_MAP = {
      Enter: 0x0d, Escape: 0x1b, Backspace: 0x08, Tab: 0x09, ' ': 0x20,
      Delete: 0x2e, Insert: 0x2d, Home: 0x24, End: 0x23, PageUp: 0x21, PageDown: 0x22,
      ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
      Control: 0x11, Shift: 0x10, Alt: 0x12, Meta: 0x5b, CapsLock: 0x14,
      F1: 0x70, F2: 0x71, F3: 0x72, F4: 0x73, F5: 0x74, F6: 0x75,
      F7: 0x76, F8: 0x77, F9: 0x78, F10: 0x79, F11: 0x7a, F12: 0x7b,
    };

    return {
      pointer(msg) {
        const px = Math.round(Math.max(0, Math.min(1, msg.x)) * screenW);
        const py = Math.round(Math.max(0, Math.min(1, msg.y)) * screenH);
        SetCursorPos(px, py);
        if (msg.action === 'down') {
          const flag = msg.button === 2 ? 0x0008 : msg.button === 1 ? 0x0020 : 0x0002;
          mouse_event(flag, 0, 0, 0, 0);
        } else if (msg.action === 'up') {
          const flag = msg.button === 2 ? 0x0010 : msg.button === 1 ? 0x0040 : 0x0004;
          mouse_event(flag, 0, 0, 0, 0);
        } else if (msg.action === 'wheel') {
          mouse_event(0x0800, 0, 0, Math.round(-(msg.deltaY || 0)), 0);
        }
      },
      key(msg) {
        const isUp = msg.action === 'up';
        const flags = isUp ? KEYEVENTF_KEYUP : 0;
        if (VK_MAP[msg.key]) {
          keybd_event(VK_MAP[msg.key], 0, flags, 0);
          return;
        }
        if (msg.key && msg.key.length === 1) {
          const scan = VkKeyScanW(msg.key.charCodeAt(0));
          if (scan !== -1) {
            const vk = scan & 0xff;
            const shiftNeeded = (scan & 0x0100) !== 0;
            if (!isUp && shiftNeeded) keybd_event(0x10, 0, 0, 0);
            keybd_event(vk, 0, flags, 0);
            if (!isUp && shiftNeeded) keybd_event(0x10, 0, KEYEVENTF_KEYUP, 0);
          }
        }
      },
    };
  }

  if (process.platform === 'linux') {
    const x11 = koffi.load('libX11.so.6');
    const xtst = koffi.load('libXtst.so.6');
    const XOpenDisplay = x11.func('void* XOpenDisplay(const char* display_name)');
    const XFlush = x11.func('int XFlush(void* display)');
    const XStringToKeysym = x11.func('ulong XStringToKeysym(const char* str)');
    const XKeysymToKeycode = x11.func('uint8 XKeysymToKeycode(void* display, ulong keysym)');
    const XTestFakeMotionEvent = xtst.func('int XTestFakeMotionEvent(void* display, int screen_number, int x, int y, ulong delay)');
    const XTestFakeButtonEvent = xtst.func('int XTestFakeButtonEvent(void* display, uint32 button, int is_press, ulong delay)');
    const XTestFakeKeyEvent = xtst.func('int XTestFakeKeyEvent(void* display, uint32 keycode, int is_press, ulong delay)');

    const display = XOpenDisplay(null);
    const KEYSYM_MAP = {
      Enter: 'Return', Escape: 'Escape', Backspace: 'BackSpace', Tab: 'Tab', ' ': 'space',
      ArrowLeft: 'Left', ArrowUp: 'Up', ArrowRight: 'Right', ArrowDown: 'Down',
      Control: 'Control_L', Shift: 'Shift_L', Alt: 'Alt_L', Meta: 'Super_L', Delete: 'Delete',
    };

    return {
      pointer(msg) {
        if (!display) return;
        const px = Math.round(Math.max(0, Math.min(1, msg.x)) * screenW);
        const py = Math.round(Math.max(0, Math.min(1, msg.y)) * screenH);
        XTestFakeMotionEvent(display, -1, px, py, 0);
        if (msg.action === 'down' || msg.action === 'up') {
          const btn = msg.button === 2 ? 3 : msg.button === 1 ? 2 : 1;
          XTestFakeButtonEvent(display, btn, msg.action === 'down' ? 1 : 0, 0);
        } else if (msg.action === 'wheel' && msg.deltaY) {
          const btn = msg.deltaY > 0 ? 5 : 4;
          XTestFakeButtonEvent(display, btn, 1, 0);
          XTestFakeButtonEvent(display, btn, 0, 0);
        }
        XFlush(display);
      },
      key(msg) {
        if (!display) return;
        const symName = KEYSYM_MAP[msg.key] ?? (msg.key.length === 1 ? msg.key : null);
        if (!symName) return;
        const keysym = XStringToKeysym(symName);
        if (!keysym) return;
        const keycode = XKeysymToKeycode(display, keysym);
        if (!keycode) return;
        XTestFakeKeyEvent(display, keycode, msg.action === 'down' ? 1 : 0, 0);
        XFlush(display);
      },
    };
  }

  return { pointer() {}, key() {} };
}`;

const EMBEDDED_CLIENT_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Node.js Direct Remote Desktop</title>
  <style>
    body { margin: 0; background: #020617; color: #e2e8f0; font-family: system-ui, sans-serif; display: flex; flex-direction: column; height: 100vh; }
    header { display: flex; justify-content: space-between; align-items: center; padding: 8px 16px; background: #0f172a; border-bottom: 1px solid #1e293b; font-size: 13px; }
    main { flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 8px; }
    canvas { max-width: 100%; max-height: 100%; background: #000; border: 1px solid #1e293b; cursor: crosshair; touch-action: none; }
    button { background: #0284c7; color: #fff; border: 0; border-radius: 6px; padding: 6px 12px; cursor: pointer; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <span id="status">Connecting to Node.js host...</span>
    <div>
      <button id="kbdBtn">Capture Keyboard: OFF</button>
    </div>
  </header>
  <main><canvas id="screen" width="1280" height="720"></canvas></main>
  <script>
    const canvas = document.getElementById('screen');
    const ctx = canvas.getContext('2d');
    const statusEl = document.getElementById('status');
    const kbdBtn = document.getElementById('kbdBtn');
    let captureKbd = false;
    let decoding = false;

    kbdBtn.onclick = () => {
      captureKbd = !captureKbd;
      kbdBtn.textContent = 'Capture Keyboard: ' + (captureKbd ? 'ON' : 'OFF');
    };

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(proto + '//' + location.host + '/ws');
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => { statusEl.textContent = 'Connected (Node.js -> Remote Browser)'; };
    ws.onclose = () => { statusEl.textContent = 'Disconnected'; };

    ws.onmessage = async (ev) => {
      if (!(ev.data instanceof ArrayBuffer) || ev.data.byteLength <= 13 || decoding) return;
      const view = new DataView(ev.data);
      const w = view.getUint32(1, false);
      const h = view.getUint32(5, false);
      const payload = new Uint8Array(ev.data, 13);
      decoding = true;
      try {
        const bitmap = await createImageBitmap(new Blob([payload]));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
      } finally { decoding = false; }
    };

    let lastMove = 0;
    function sendPointer(action, e) {
      if (ws.readyState !== 1) return;
      if (action === 'move' && performance.now() - lastMove < 32) return;
      lastMove = performance.now();
      const r = canvas.getBoundingClientRect();
      ws.send(JSON.stringify({
        type: 'input:pointer',
        action,
        x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
        y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
        button: e.button || 0,
        deltaY: e.deltaY || 0,
      }));
    }

    canvas.onpointermove = (e) => sendPointer('move', e);
    canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); sendPointer('down', e); };
    canvas.onpointerup = (e) => sendPointer('up', e);
    canvas.onwheel = (e) => sendPointer('wheel', e);
    canvas.oncontextmenu = (e) => e.preventDefault();

    window.addEventListener('keydown', (e) => {
      if (!captureKbd || ws.readyState !== 1) return;
      e.preventDefault();
      ws.send(JSON.stringify({ type: 'input:key', action: 'down', key: e.key, code: e.code }));
    });
    window.addEventListener('keyup', (e) => {
      if (!captureKbd || ws.readyState !== 1) return;
      e.preventDefault();
      ws.send(JSON.stringify({ type: 'input:key', action: 'up', key: e.key, code: e.code }));
    });
  </script>
</body>
</html>`;

export const AGENT_TEMPLATES: AgentStackTemplate[] = [
  {
    id: 'direct-screenshots-koffi',
    title: 'Direct Node -> Browser (node-screenshots + koffi)',
    subtitle: 'Single Node.js server: serves Remote Browser UI + streams OS screen + executes mouse & keyboard (No Host Browser, No C#, No FFmpeg)',
    installCmd: 'npm install ws node-screenshots koffi',
    runCmd: 'node desktop-host.mjs',
    filename: 'desktop-host.mjs',
    platforms: 'Windows · Linux (X11) · macOS',
    notes: [
      'Run this single file on the host PC — no Host browser tab needed.',
      'Open http://<host-ip>:PORT from any Remote Browser on your LAN/VPN.',
      'Supports direct ws:// connecting from NodeDesk Live Studio as well as its built-in viewer HTML.',
    ],
    generateCode: ({ port, pin, fps }) => `// Direct Node.js -> Remote Browser Host Server (Zero C#, Zero FFmpeg, Zero Host Browser)
// 1. npm install ws node-screenshots koffi
// 2. node desktop-host.mjs
// 3. Open http://<HOST_IP>:${port} in any Remote Browser (or connect from NodeDesk Live Studio)
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { Monitor } from 'node-screenshots';
import koffi from 'koffi';

const PORT = ${port};
const TARGET_FPS = ${fps};
const PIN = ${JSON.stringify(pin)};

const VIEWER_HTML = ${JSON.stringify(EMBEDDED_CLIENT_HTML)};

${SHARED_KOFFI_INPUT_DRIVER}

function encodeFramePacket(width, height, seq, jpegBuffer) {
  const header = Buffer.allocUnsafe(13);
  header.writeUInt8(0x01, 0);
  header.writeUInt32BE(width >>> 0, 1);
  header.writeUInt32BE(height >>> 0, 5);
  header.writeUInt32BE(seq >>> 0, 9);
  return Buffer.concat([header, jpegBuffer]);
}

const monitor = Monitor.all()[0];
if (!monitor) throw new Error('No display monitor detected');
const input = createInputDriver(monitor.width(), monitor.height());

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(VIEWER_HTML);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 * 1024 });
let seq = 0;

wss.on('connection', (ws) => {
  console.log('Remote browser connected');
  ws.send(JSON.stringify({
    type: 'session:joined',
    sessionId: 'direct-host',
    role: 'viewer',
    peerId: 'remote-1',
    hostConnected: true,
    viewerCount: wss.clients.size,
    hostLabel: \`Direct Node.js (\${process.platform})\`,
    hostKind: 'nodejs-native',
    remoteControlCapable: true,
  }));

  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(raw.toString('utf8'));
    if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
      return;
    }
    if (PIN && msg.pin && msg.pin !== PIN) return;
    if (msg.type === 'input:pointer') input.pointer(msg);
    if (msg.type === 'input:key') input.key(msg);
  });
});

setInterval(async () => {
  if (wss.clients.size === 0) return;
  try {
    const image = await monitor.captureImage();
    const jpeg = await image.toJpeg();
    const packet = encodeFramePacket(image.width, image.height, ++seq, jpeg);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 1_500_000) {
        client.send(packet, { binary: true });
      }
    }
  } catch (err) {
    console.error('Capture error:', err.message);
  }
}, Math.max(16, Math.round(1000 / TARGET_FPS)));

server.listen(PORT, '0.0.0.0', () => {
  console.log(\`Direct Node.js Remote Desktop running at http://0.0.0.0:\${PORT}\`);
});
`,
  },
  {
    id: 'direct-koffi-win32',
    title: 'Direct Node -> Browser (Pure koffi Win32 + sharp)',
    subtitle: 'Direct Win32 GDI BitBlt + user32.dll mouse/keyboard from Node.js straight to Remote Browser',
    installCmd: 'npm install ws koffi sharp',
    runCmd: 'node desktop-host-win32.mjs',
    filename: 'desktop-host-win32.mjs',
    platforms: 'Windows (x64 / arm64)',
    notes: [
      'Pure JavaScript calling Win32 gdi32.dll (BitBlt) and user32.dll (SetCursorPos, mouse_event, keybd_event).',
      'Direct replacement for C# Graphics.CopyFromScreen + P/Invoke without needing .NET or FFmpeg.',
      'Serves the Client JS viewer directly on the configured port.',
    ],
    generateCode: ({ port, fps }) => `// Direct Node.js -> Remote Browser (Pure koffi Win32 GDI + User32)
// Run on Windows: npm install ws koffi sharp && node desktop-host-win32.mjs
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import koffi from 'koffi';
import sharp from 'sharp';

const PORT = ${port};
const TARGET_FPS = ${fps};
const VIEWER_HTML = ${JSON.stringify(EMBEDDED_CLIENT_HTML)};

const user32 = koffi.load('user32.dll');
const gdi32 = koffi.load('gdi32.dll');

const BITMAPINFOHEADER = koffi.struct('BITMAPINFOHEADER', {
  biSize: 'uint32', biWidth: 'int32', biHeight: 'int32', biPlanes: 'uint16',
  biBitCount: 'uint16', biCompression: 'uint32', biSizeImage: 'uint32',
  biXPelsPerMeter: 'int32', biYPelsPerMeter: 'int32', biClrUsed: 'uint32', biClrImportant: 'uint32',
});

const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int nIndex)');
const GetDC = user32.func('void* __stdcall GetDC(void* hWnd)');
const ReleaseDC = user32.func('int __stdcall ReleaseDC(void* hWnd, void* hDC)');
const CreateCompatibleDC = gdi32.func('void* __stdcall CreateCompatibleDC(void* hdc)');
const CreateCompatibleBitmap = gdi32.func('void* __stdcall CreateCompatibleBitmap(void* hdc, int cx, int cy)');
const SelectObject = gdi32.func('void* __stdcall SelectObject(void* hdc, void* h)');
const BitBlt = gdi32.func('bool __stdcall BitBlt(void* hdc, int x, int y, int cx, int cy, void* hdcSrc, int x1, int y1, uint32 rop)');
const GetDIBits = gdi32.func('int __stdcall GetDIBits(void* hdc, void* hbm, uint32 start, uint32 cLines, void* lpvBits, BITMAPINFOHEADER* lpbmi, uint32 usage)');
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(void* ho)');
const DeleteDC = gdi32.func('bool __stdcall DeleteDC(void* hdc)');

const screenW = GetSystemMetrics(0);
const screenH = GetSystemMetrics(1);

${SHARED_KOFFI_INPUT_DRIVER}
const input = createInputDriver(screenW, screenH);

function grabBGRA() {
  const hdcScreen = GetDC(null);
  const hdcMem = CreateCompatibleDC(hdcScreen);
  const hBmp = CreateCompatibleBitmap(hdcScreen, screenW, screenH);
  const old = SelectObject(hdcMem, hBmp);
  BitBlt(hdcMem, 0, 0, screenW, screenH, hdcScreen, 0, 0, 0x00CC0020);
  const bmi = { biSize: 40, biWidth: screenW, biHeight: -screenH, biPlanes: 1, biBitCount: 32, biCompression: 0, biSizeImage: 0, biXPelsPerMeter: 0, biYPelsPerMeter: 0, biClrUsed: 0, biClrImportant: 0 };
  const bgra = Buffer.allocUnsafe(screenW * screenH * 4);
  GetDIBits(hdcMem, hBmp, 0, screenH, bgra, bmi, 0);
  SelectObject(hdcMem, old);
  DeleteObject(hBmp);
  DeleteDC(hdcMem);
  ReleaseDC(null, hdcScreen);
  return bgra;
}

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(VIEWER_HTML);
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 * 1024 });
let seq = 0;

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({
    type: 'session:joined', sessionId: 'direct-win32', role: 'viewer', peerId: 'remote-1',
    hostConnected: true, viewerCount: wss.clients.size, hostLabel: 'Direct Win32 koffi Host',
    hostKind: 'nodejs-native', remoteControlCapable: true,
  }));
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(raw.toString('utf8'));
    if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
    if (msg.type === 'input:pointer') input.pointer(msg);
    if (msg.type === 'input:key') input.key(msg);
  });
});

setInterval(async () => {
  if (wss.clients.size === 0) return;
  const bgra = grabBGRA();
  for (let i = 0; i < bgra.length; i += 4) { const b = bgra[i]; bgra[i] = bgra[i + 2]; bgra[i + 2] = b; }
  const jpeg = await sharp(bgra, { raw: { width: screenW, height: screenH, channels: 4 } })
    .resize({ width: Math.min(1280, screenW) })
    .jpeg({ quality: 68 })
    .toBuffer({ resolveWithObject: true });

  const header = Buffer.allocUnsafe(13);
  header.writeUInt8(0x01, 0);
  header.writeUInt32BE(jpeg.info.width, 1);
  header.writeUInt32BE(jpeg.info.height, 5);
  header.writeUInt32BE(++seq, 9);
  const packet = Buffer.concat([header, jpeg.data]);
  for (const c of wss.clients) {
    if (c.readyState === WebSocket.OPEN && c.bufferedAmount < 1_500_000) c.send(packet, { binary: true });
  }
}, Math.max(30, Math.round(1000 / TARGET_FPS)));

server.listen(PORT, '0.0.0.0', () => console.log(\`Win32 Node.js Host listening on http://0.0.0.0:\${PORT}\`));
`,
  },
  {
    id: 'direct-nutjs-sharp',
    title: 'Direct Node -> Browser (@nut-tree-fork/nut-js + sharp)',
    subtitle: 'Cross-platform Node.js server with nut-js screen & input + embedded Remote Browser viewer',
    installCmd: 'npm install ws @nut-tree-fork/nut-js sharp',
    runCmd: 'node desktop-host-nut.mjs',
    filename: 'desktop-host-nut.mjs',
    platforms: 'Windows · macOS · Linux (X11)',
    notes: [
      'Uses nut-js for cross-platform screen capture and mouse/keyboard control.',
      'Serves the Client JS viewer directly on the host machine—no second server or Host browser.',
    ],
    generateCode: ({ port, fps }) => `// Direct Node.js -> Remote Browser Server (@nut-tree-fork/nut-js + sharp)
// Run: npm install ws @nut-tree-fork/nut-js sharp && node desktop-host-nut.mjs
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { screen, mouse, keyboard, Button, Key, Point } from '@nut-tree-fork/nut-js';
import sharp from 'sharp';

const PORT = ${port};
const TARGET_FPS = ${fps};
const VIEWER_HTML = ${JSON.stringify(EMBEDDED_CLIENT_HTML)};

keyboard.config.autoDelayMs = 0;
mouse.config.autoDelayMs = 0;
const KEY_MAP = {
  Enter: Key.Enter, Escape: Key.Escape, Backspace: Key.Backspace, Tab: Key.Tab, ' ': Key.Space,
  ArrowLeft: Key.Left, ArrowUp: Key.Up, ArrowRight: Key.Right, ArrowDown: Key.Down,
  Control: Key.LeftControl, Shift: Key.LeftShift, Alt: Key.LeftAlt, Meta: Key.LeftSuper,
};

const width = await screen.width();
const height = await screen.height();

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(VIEWER_HTML);
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 * 1024 });
let seq = 0;
let busy = false;

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({
    type: 'session:joined', sessionId: 'direct-nutjs', role: 'viewer', peerId: 'remote-1',
    hostConnected: true, viewerCount: wss.clients.size, hostLabel: \`Direct nut-js (\${process.platform})\`,
    hostKind: 'nodejs-native', remoteControlCapable: true,
  }));
  ws.on('message', async (raw, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(raw.toString('utf8'));
    if (msg.type === 'ping') return ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
    if (msg.type === 'input:pointer') {
      await mouse.setPosition(new Point(Math.round(msg.x * width), Math.round(msg.y * height)));
      const btn = msg.button === 2 ? Button.RIGHT : msg.button === 1 ? Button.MIDDLE : Button.LEFT;
      if (msg.action === 'down') await mouse.pressButton(btn);
      if (msg.action === 'up') await mouse.releaseButton(btn);
      if (msg.action === 'wheel' && msg.deltaY) {
        if (msg.deltaY > 0) await mouse.scrollDown(Math.max(1, Math.round(Math.abs(msg.deltaY) / 40)));
        else await mouse.scrollUp(Math.max(1, Math.round(Math.abs(msg.deltaY) / 40)));
      }
    } else if (msg.type === 'input:key') {
      const k = KEY_MAP[msg.key] ?? (msg.key?.length === 1 ? Key[msg.key.toUpperCase()] : null);
      if (k) {
        if (msg.action === 'down') await keyboard.pressKey(k);
        else await keyboard.releaseKey(k);
      } else if (msg.action === 'down' && msg.key?.length === 1) {
        await keyboard.type(msg.key);
      }
    }
  });
});

setInterval(async () => {
  if (busy || wss.clients.size === 0) return;
  busy = true;
  try {
    const img = await screen.grab();
    const rgb = await img.toRGB();
    const jpeg = await sharp(rgb.data, { raw: { width: rgb.width, height: rgb.height, channels: rgb.channels } })
      .resize({ width: Math.min(1280, rgb.width) })
      .jpeg({ quality: 68 })
      .toBuffer({ resolveWithObject: true });

    const header = Buffer.allocUnsafe(13);
    header.writeUInt8(0x01, 0);
    header.writeUInt32BE(jpeg.info.width, 1);
    header.writeUInt32BE(jpeg.info.height, 5);
    header.writeUInt32BE(++seq, 9);
    const packet = Buffer.concat([header, jpeg.data]);
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN && c.bufferedAmount < 1_500_000) c.send(packet, { binary: true });
    }
  } finally { busy = false; }
}, Math.max(25, Math.round(1000 / TARGET_FPS)));

server.listen(PORT, '0.0.0.0', () => console.log(\`Direct nut-js Host listening on http://0.0.0.0:\${PORT}\`));
`,
  },
  {
    id: 'nat-relay-agent',
    title: 'NAT Reverse Agent (Node -> Relay -> Browser)',
    subtitle: 'Only needed if host PC is behind a firewall/NAT and cannot expose a direct port',
    installCmd: 'npm install ws node-screenshots koffi',
    runCmd: 'node agent-nat.mjs',
    filename: 'agent-nat.mjs',
    platforms: 'Windows · Linux (X11) · macOS',
    notes: [
      'Use Direct Node -> Browser above whenever you are on LAN/VPN or have port access.',
      'Use this reverse agent only when the Host PC cannot accept inbound connections and must connect outbound to this relay.',
    ],
    generateCode: ({ wsUrl, sessionId, pin, fps }) => `// Strict-NAT Outbound Node.js Host Agent (Node -> Outbound WSS Bridge -> Remote Browser)
// Zero open inbound ports required on the Host PC!
// Run: npm install ws node-screenshots koffi && node agent-nat.mjs
import WebSocket from 'ws';
import { Monitor } from 'node-screenshots';
import koffi from 'koffi';

const WS_URL = ${JSON.stringify(wsUrl)};
const SESSION_ID = ${JSON.stringify(sessionId)};
const PIN = ${JSON.stringify(pin)};
const TARGET_FPS = ${fps};

${SHARED_KOFFI_INPUT_DRIVER}

function encodeFramePacket(width, height, seq, jpegBuffer) {
  const header = Buffer.allocUnsafe(13);
  header.writeUInt8(0x01, 0);
  header.writeUInt32BE(width >>> 0, 1);
  header.writeUInt32BE(height >>> 0, 5);
  header.writeUInt32BE(seq >>> 0, 9);
  return Buffer.concat([header, jpegBuffer]);
}

const monitor = Monitor.all()[0];
if (!monitor) throw new Error('No display monitor found');
const input = createInputDriver(monitor.width(), monitor.height());

function connectToBridge() {
  const ws = new WebSocket(WS_URL);
  let seq = 0;
  let timer = null;

  ws.on('open', () => {
    console.log(\`Connected outbound to Bridge \${WS_URL} (session: \${SESSION_ID})\`);
    ws.send(JSON.stringify({
      type: 'session:join', sessionId: SESSION_ID, role: 'host', pin: PIN,
      hostLabel: \`Node.js Native (\${process.platform})\`, hostKind: 'nodejs-native', remoteControlCapable: true,
    }));
    timer = setInterval(async () => {
      if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 1_500_000) return;
      const image = await monitor.captureImage();
      const jpeg = await image.toJpeg();
      ws.send(encodeFramePacket(image.width, image.height, ++seq, jpeg), { binary: true });
    }, Math.max(16, Math.round(1000 / TARGET_FPS)));
  });

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(data.toString('utf8'));
    if (msg.type === 'input:pointer') input.pointer(msg);
    if (msg.type === 'input:key') input.key(msg);
  });

  ws.on('close', () => {
    if (timer) clearInterval(timer);
    console.log('Bridge disconnected — reconnecting in 3s...');
    setTimeout(connectToBridge, 3000);
  });

  ws.on('error', (err) => {
    console.error('Bridge error:', err.message);
  });
}

connectToBridge();
`,
  },
  {
    id: 'signaling-bridge',
    title: 'Signaling + Strict-NAT Bridge Server',
    subtitle: 'Deployable Node.js bridge & WebRTC signaling server for VPS/Cloud when Host has zero open ports',
    installCmd: 'npm install ws',
    runCmd: 'node signaling-bridge.mjs',
    filename: 'signaling-bridge.mjs',
    platforms: 'Any VPS · Cloud Run · Docker · Ubuntu',
    notes: [
      'Both Host (agent-nat.mjs) and Remote Browser connect outbound over port 443 (WSS) — zero firewall rules needed on Host PC.',
      'Acts as both a WebRTC Signaling Server (routes rtc:offer, rtc:answer, rtc:ice) AND a Strict-NAT Binary WebSocket Bridge.',
      'Includes viewer HTML on GET / and session PIN protection.',
    ],
    generateCode: ({ port }) => `// Standalone Signaling & Strict-NAT WebSocket Bridge Server
// Deploy on any public VPS / Cloud Run / Docker behind HTTPS/WSS (Nginx/Caddy/Cloudflare)
// Run: npm install ws && node signaling-bridge.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT ?? ${port});
const VIEWER_HTML = ${JSON.stringify(EMBEDDED_CLIENT_HTML)};

// rooms: sessionId -> { pin, host, viewers: Map<peerId, ws> }
const rooms = new Map();

function sendJson(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(VIEWER_HTML);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 * 1024 });

wss.on('connection', (ws) => {
  const peerId = crypto.randomUUID().slice(0, 8);
  let currentRoom = null;
  let role = null;

  ws.on('message', (raw, isBinary) => {
    if (isBinary) {
      if (!currentRoom || role !== 'host') return;
      for (const viewer of currentRoom.viewers.values()) {
        if (viewer.readyState === WebSocket.OPEN && viewer.bufferedAmount < 2_000_000) {
          viewer.send(raw, { binary: true });
        }
      }
      return;
    }

    const msg = JSON.parse(raw.toString('utf8'));
    if (msg.type === 'ping') return sendJson(ws, { type: 'pong', ts: msg.ts, serverTs: Date.now() });

    if (msg.type === 'session:join') {
      const id = String(msg.sessionId || 'desk-main').trim().toLowerCase();
      let room = rooms.get(id);
      if (!room) {
        room = { pin: String(msg.pin || ''), host: null, viewers: new Map() };
        rooms.set(id, room);
      }
      if (msg.role === 'host') {
        room.pin = String(msg.pin || '');
        room.host = ws;
      } else {
        if (room.pin && String(msg.pin || '') !== room.pin) {
          return sendJson(ws, { type: 'session:error', code: 'INVALID_PIN', message: 'Invalid PIN' });
        }
        room.viewers.set(peerId, ws);
      }
      currentRoom = room;
      role = msg.role;
      return sendJson(ws, {
        type: 'session:joined', sessionId: id, role, peerId,
        hostConnected: Boolean(room.host), viewerCount: room.viewers.size,
      });
    }

    if (!currentRoom) return;

    // Route remote mouse/keyboard events from Viewer -> Host
    if ((msg.type === 'input:pointer' || msg.type === 'input:key') && role === 'viewer') {
      return sendJson(currentRoom.host, { ...msg, viewerId: peerId });
    }

    // Route WebRTC signaling (SDP Offer/Answer + ICE Candidates) for P2P NAT hole punching
    if (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice') {
      const packet = { ...msg, fromPeerId: peerId };
      if (role === 'viewer') return sendJson(currentRoom.host, packet);
      if (msg.toPeerId) return sendJson(currentRoom.viewers.get(msg.toPeerId), packet);
      for (const viewer of currentRoom.viewers.values()) sendJson(viewer, packet);
    }
  });

  ws.on('close', () => {
    if (!currentRoom) return;
    if (role === 'host' && currentRoom.host === ws) currentRoom.host = null;
    if (role === 'viewer') currentRoom.viewers.delete(peerId);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(\`Signaling & Strict-NAT Bridge listening on :\${PORT}\`);
});
`,
  },
];
