export type AgentStackId =
  | 'direct-screenshots-koffi'
  | 'direct-koffi-win32'
  | 'direct-nutjs-sharp'
  | 'nat-relay-agent'
  | 'audio-only-agent'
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
    externalBinaries: 'None (all npm N-API / FFI packages)',
    typicalLatency: '20 – 45 ms LAN',
    verdict: 'Direct Node -> Browser',
    summary:
      'Single-process Node.js remote desktop host: serves the Remote Browser viewer, captures the OS screen natively, and executes mouse/keyboard events.',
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
      'Calls Windows GDI and User32 C APIs straight from JavaScript via koffi with zero external native toolchains.',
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
    externalBinaries: 'Optional hardware encoder addon',
    typicalLatency: '12 – 30 ms LAN/WAN',
    verdict: 'Hybrid / Reference',
    summary:
      'Low-latency upgrade path for 60fps video playback or gaming over WAN using hardware H.264/VP9 streams over UDP.',
  },
  {
    id: 'audio-only-agent',
    name: 'Audio-Only System Streamer (audio-host.mjs -> Web Audio API)',
    captureLayer: 'OS Audio Loopback (WASAPI / PulseAudio parec / BlackHole)',
    inputLayer: 'None (audio-only zero-video footprint)',
    encoding: '0x02 Binary 48 kHz 16-bit Stereo PCM chunks',
    clientDecoder: 'Web Audio API (AudioContext + AudioBufferSourceNode)',
    externalBinaries: 'parec (Linux) or ffmpeg / optional naudiodon',
    typicalLatency: '25 – 55 ms LAN/WSS',
    verdict: 'Direct Node -> Browser',
    summary:
      'Dedicated lightweight Node.js audio host with zero video dependencies; streams OS loopback audio to Remote Browser over LAN or strict-NAT WSS.',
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

const SHARED_KOFFI_INPUT_DRIVER = `// --- Cross-Platform OS Native Input Driver via koffi FFI (Windows / Linux X11 / macOS) ---
function createInputDriver(initialW, initialH, initialX = 0, initialY = 0) {
  let bounds = { x: initialX, y: initialY, w: initialW, h: initialH };
  const setBounds = (x, y, w, h) => {
    bounds = { x, y, w, h };
  };

  if (process.platform === 'win32') {
    const user32 = koffi.load('user32.dll');
    try {
      const SetProcessDPIAware = user32.func('bool __stdcall SetProcessDPIAware()');
      SetProcessDPIAware();
    } catch {}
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
      setBounds,
      pointer(msg) {
        const px = bounds.x + Math.round(Math.max(0, Math.min(1, msg.x)) * Math.max(1, bounds.w - 1));
        const py = bounds.y + Math.round(Math.max(0, Math.min(1, msg.y)) * Math.max(1, bounds.h - 1));
        SetCursorPos(px, py);
        if (msg.action === 'down') {
          const flag = msg.button === 2 ? 0x0008 : msg.button === 1 ? 0x0020 : 0x0002;
          mouse_event(flag, 0, 0, 0, 0);
        } else if (msg.action === 'up') {
          const flag = msg.button === 2 ? 0x0010 : msg.button === 1 ? 0x0040 : 0x0004;
          mouse_event(flag, 0, 0, 0, 0);
        } else if (msg.action === 'wheel' && msg.deltaY) {
          const delta = Math.round(Math.max(-3, Math.min(3, -(msg.deltaY || 0) / 100)) * 120);
          mouse_event(0x0800, 0, 0, delta, 0);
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
      setBounds,
      pointer(msg) {
        if (!display) return;
        const px = bounds.x + Math.round(Math.max(0, Math.min(1, msg.x)) * Math.max(1, bounds.w - 1));
        const py = bounds.y + Math.round(Math.max(0, Math.min(1, msg.y)) * Math.max(1, bounds.h - 1));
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

  if (process.platform === 'darwin') {
    const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
    const CGPoint = koffi.struct('CGPoint', { x: 'double', y: 'double' });
    const CGEventCreateMouseEvent = cg.func('void* CGEventCreateMouseEvent(void* source, uint32 mouseType, CGPoint mouseCursorPosition, uint32 mouseButton)');
    const CGEventCreateScrollWheelEvent = cg.func('void* CGEventCreateScrollWheelEvent(void* source, uint32 units, uint32 wheelCount, int32 wheel1)');
    const CGEventCreateKeyboardEvent = cg.func('void* CGEventCreateKeyboardEvent(void* source, uint16 virtualKey, bool keyDown)');
    const CGEventPost = cg.func('void CGEventPost(uint32 tap, void* event)');
    const CFRelease = cg.func('void CFRelease(void* cf)');

    let leftHeld = false;
    let rightHeld = false;
    const MAC_KEYCODE = {
      Enter: 36, Tab: 48, ' ': 49, Backspace: 51, Escape: 53,
      ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126,
      a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12,
      w: 13, e: 14, r: 15, y: 16, t: 17, '1': 18, '2': 19, '3': 20, '4': 21,
      '6': 22, '5': 23, '=': 24, '9': 25, '7': 26, '-': 27, '8': 28, '0': 29,
      ']': 30, o: 31, u: 32, '[': 33, i: 34, p: 35, l: 37, j: 38, "'": 39,
      k: 40, ';': 41, '\\\\': 42, ',': 43, '/': 44, n: 45, m: 46, '.': 47,
    };

    return {
      setBounds,
      pointer(msg) {
        const pt = {
          x: bounds.x + Math.max(0, Math.min(1, msg.x)) * Math.max(1, bounds.w - 1),
          y: bounds.y + Math.max(0, Math.min(1, msg.y)) * Math.max(1, bounds.h - 1),
        };
        if (msg.action === 'wheel' && msg.deltaY) {
          const ev = CGEventCreateScrollWheelEvent(null, 0, 1, Math.round(-msg.deltaY / 20));
          if (ev) { CGEventPost(0, ev); CFRelease(ev); }
          return;
        }
        let type = 5; // kCGEventMouseMoved
        let btn = 0;
        if (msg.action === 'down') {
          if (msg.button === 2) { type = 3; btn = 1; rightHeld = true; }
          else if (msg.button === 1) { type = 25; btn = 2; }
          else { type = 1; btn = 0; leftHeld = true; }
        } else if (msg.action === 'up') {
          if (msg.button === 2) { type = 4; btn = 1; rightHeld = false; }
          else if (msg.button === 1) { type = 26; btn = 2; }
          else { type = 2; btn = 0; leftHeld = false; }
        } else if (leftHeld) {
          type = 6; // kCGEventLeftMouseDragged
        } else if (rightHeld) {
          type = 7; // kCGEventRightMouseDragged
        }
        const ev = CGEventCreateMouseEvent(null, type, pt, btn);
        if (ev) { CGEventPost(0, ev); CFRelease(ev); }
      },
      key(msg) {
        const code = MAC_KEYCODE[msg.key] ?? MAC_KEYCODE[msg.key?.toLowerCase()];
        if (typeof code !== 'number') return;
        const ev = CGEventCreateKeyboardEvent(null, code, msg.action === 'down');
        if (ev) { CGEventPost(0, ev); CFRelease(ev); }
      },
    };
  }

  return { setBounds, pointer() {}, key() {} };
}

// --- Native Windows API Driver via koffi (CD Tray, Rotate Screen, Cursor Hide, Chromatic FX, Lock, Monitor Power, Beep, Mute) ---
function createWinApiDriver(execFileFn) {
  let linuxChromaticTimer = null;
  let linuxHueDeg = 0;

  if (process.platform !== 'win32') {
    const clearLinuxFx = () => {
      if (linuxChromaticTimer) {
        clearInterval(linuxChromaticTimer);
        linuxChromaticTimer = null;
      }
      if (process.platform === 'linux' && typeof execFileFn === 'function') {
        try { execFileFn('xgamma', ['-gamma', '1.0'], () => {}); } catch {}
      }
    };
    process.on('exit', clearLinuxFx);

    return {
      run(command) {
        if (command === 'cursor:hide') {
          if (process.platform === 'linux' && typeof execFileFn === 'function') {
            execFileFn('unclutter', ['-idle', '0', '-root'], () => {});
            return { ok: true, detail: 'Requested X11 cursor hide (unclutter); viewer cursor toggle updated' };
          }
          return { ok: false, detail: \`System cursor hide requires Windows/X11 host (current: \${process.platform})\` };
        }
        if (command === 'cursor:show') {
          if (process.platform === 'linux' && typeof execFileFn === 'function') {
            execFileFn('pkill', ['-f', 'unclutter'], () => {});
            return { ok: true, detail: 'Restored X11 cursor visibility' };
          }
          return { ok: false, detail: \`System cursor restore requires Windows/X11 host (current: \${process.platform})\` };
        }
        if (command === 'screen:chromatic-on') {
          if (process.platform === 'linux' && typeof execFileFn === 'function') {
            clearLinuxFx();
            linuxChromaticTimer = setInterval(() => {
              linuxHueDeg = (linuxHueDeg + 24) % 360;
              const r = (0.75 + 0.45 * Math.sin((linuxHueDeg * Math.PI) / 180)).toFixed(2);
              const g = (0.75 + 0.45 * Math.sin(((linuxHueDeg + 120) * Math.PI) / 180)).toFixed(2);
              const b = (0.75 + 0.45 * Math.sin(((linuxHueDeg + 240) * Math.PI) / 180)).toFixed(2);
              execFileFn('xgamma', ['-rgamma', r, '-ggamma', g, '-bgamma', b], () => {});
            }, 140);
            return { ok: true, detail: 'X11 chromatic gamma wave active (viewer chromatic shader also enabled)' };
          }
          return { ok: true, detail: \`Viewer chromatic FX active (OS Magnification API requires Windows; host: \${process.platform})\` };
        }
        if (command === 'screen:chromatic-off') {
          clearLinuxFx();
          return { ok: true, detail: 'Chromatic screen effect disabled' };
        }
        return { ok: false, detail: \`Win32 API command "\${command}" requires a Windows host (current: \${process.platform})\` };
      },
    };
  }

  const user32 = koffi.load('user32.dll');
  const winmm = koffi.load('winmm.dll');
  const kernel32 = koffi.load('kernel32.dll');

  const mciSendStringA = winmm.func('uint32 __stdcall mciSendStringA(const char* cmd, void* ret, uint32 len, void* cb)');
  const LockWorkStation = user32.func('bool __stdcall LockWorkStation()');
  const PostMessageA = user32.func('bool __stdcall PostMessageA(uintptr hWnd, uint32 Msg, uintptr wParam, intptr lParam)');
  const keybd_event = user32.func('void __stdcall keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr dwExtraInfo)');
  const BeepWin32 = kernel32.func('bool __stdcall Beep(uint32 dwFreq, uint32 dwDuration)');

  const CreateCursor = user32.func('uintptr __stdcall CreateCursor(uintptr hInst, int xHotSpot, int yHotSpot, int nWidth, int nHeight, const uint8* pvANDPlane, const uint8* pvXORPlane)');
  const CopyIcon = user32.func('uintptr __stdcall CopyIcon(uintptr hIcon)');
  const SetSystemCursor = user32.func('bool __stdcall SetSystemCursor(uintptr hcur, uint32 id)');
  const DestroyCursor = user32.func('bool __stdcall DestroyCursor(uintptr hCursor)');
  const SystemParametersInfoA = user32.func('bool __stdcall SystemParametersInfoA(uint32 uiAction, uint32 uiParam, void* pvParam, uint32 fWinIni)');

  const OCR_CURSOR_IDS = [32512, 32513, 32514, 32515, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650];
  let cursorHidden = false;

  function hideSystemCursor() {
    const andPlane = Buffer.alloc(128, 0xff);
    const xorPlane = Buffer.alloc(128, 0x00);
    const blank = CreateCursor(0, 0, 0, 32, 32, andPlane, xorPlane);
    if (!blank) return { ok: false, detail: 'CreateCursor failed' };
    let replaced = 0;
    for (const id of OCR_CURSOR_IDS) {
      const copy = CopyIcon(blank);
      if (copy && SetSystemCursor(copy, id)) {
        replaced += 1;
      }
    }
    DestroyCursor(blank);
    cursorHidden = replaced > 0;
    return {
      ok: replaced > 0,
      detail: replaced > 0 ? \`System mouse cursor hidden (\${replaced} OS cursor slots)\` : 'SetSystemCursor failed',
    };
  }

  function showSystemCursor() {
    const ok = SystemParametersInfoA(0x0057, 0, null, 0); // SPI_SETCURSORS
    cursorHidden = false;
    return { ok, detail: ok ? 'System mouse cursor restored (SPI_SETCURSORS)' : 'SystemParametersInfoA restore failed' };
  }

  let magApi = null;
  let magInitialized = false;
  let chromaticTimer = null;
  let chromaticDeg = 0;

  function ensureMagApi() {
    if (magApi !== null) return magApi;
    try {
      const mag = koffi.load('Magnification.dll');
      magApi = {
        MagInitialize: mag.func('bool __stdcall MagInitialize()'),
        MagUninitialize: mag.func('bool __stdcall MagUninitialize()'),
        MagSetFullscreenColorEffect: mag.func('bool __stdcall MagSetFullscreenColorEffect(const uint8* pEffect)'),
      };
    } catch {
      magApi = false;
    }
    return magApi;
  }

  function buildHueMatrixBuffer(deg) {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const m = new Float32Array(25);
    m[0] = 0.213 + c * 0.787 - s * 0.213;
    m[1] = 0.213 - c * 0.213 + s * 0.143;
    m[2] = 0.213 - c * 0.213 - s * 0.787;
    m[5] = 0.715 - c * 0.715 - s * 0.715;
    m[6] = 0.715 + c * 0.285 + s * 0.140;
    m[7] = 0.715 - c * 0.715 + s * 0.715;
    m[10] = 0.072 - c * 0.072 + s * 0.928;
    m[11] = 0.072 - c * 0.072 - s * 0.283;
    m[12] = 0.072 + c * 0.928 + s * 0.072;
    m[18] = 1;
    m[24] = 1;
    const buf = Buffer.allocUnsafe(100);
    for (let i = 0; i < 25; i++) buf.writeFloatLE(m[i], i * 4);
    return buf;
  }

  function buildIdentityMatrixBuffer() {
    const buf = Buffer.alloc(100);
    buf.writeFloatLE(1, 0 * 4);
    buf.writeFloatLE(1, 6 * 4);
    buf.writeFloatLE(1, 12 * 4);
    buf.writeFloatLE(1, 18 * 4);
    buf.writeFloatLE(1, 24 * 4);
    return buf;
  }

  function stopChromaticEffect() {
    if (chromaticTimer) {
      clearInterval(chromaticTimer);
      chromaticTimer = null;
    }
    if (magApi && magInitialized) {
      try {
        magApi.MagSetFullscreenColorEffect(buildIdentityMatrixBuffer());
        magApi.MagUninitialize();
      } catch {}
      magInitialized = false;
    }
    return { ok: true, detail: 'Chromatic screen color effect disabled' };
  }

  function startChromaticEffect() {
    const api = ensureMagApi();
    if (!api) {
      return { ok: true, detail: 'Magnification.dll unavailable; viewer chromatic shader enabled' };
    }
    if (!magInitialized) {
      magInitialized = Boolean(api.MagInitialize());
    }
    if (!magInitialized) {
      return { ok: true, detail: 'MagInitialize declined; viewer chromatic shader enabled' };
    }
    if (chromaticTimer) clearInterval(chromaticTimer);
    api.MagSetFullscreenColorEffect(buildHueMatrixBuffer(chromaticDeg));
    chromaticTimer = setInterval(() => {
      chromaticDeg = (chromaticDeg + 12) % 360;
      try {
        api.MagSetFullscreenColorEffect(buildHueMatrixBuffer(chromaticDeg));
      } catch {}
    }, 90);
    return { ok: true, detail: 'Fullscreen chromatic color effect ON (Magnification.dll)' };
  }

  process.on('exit', () => {
    if (cursorHidden) {
      try { SystemParametersInfoA(0x0057, 0, null, 0); } catch {}
    }
    if (chromaticTimer || magInitialized) {
      stopChromaticEffect();
    }
  });

  const DEVMODEA = koffi.struct('DEVMODEA', {
    dmDeviceName: koffi.array('char', 32),
    dmSpecVersion: 'uint16',
    dmDriverVersion: 'uint16',
    dmSize: 'uint16',
    dmDriverExtra: 'uint16',
    dmFields: 'uint32',
    dmPositionX: 'int32',
    dmPositionY: 'int32',
    dmDisplayOrientation: 'uint32',
    dmDisplayFixedOutput: 'uint32',
    dmColor: 'int16',
    dmDuplex: 'int16',
    dmYResolution: 'int16',
    dmTTOption: 'int16',
    dmCollate: 'int16',
    dmFormName: koffi.array('char', 32),
    dmLogPixels: 'uint16',
    dmBitsPerPel: 'uint32',
    dmPelsWidth: 'uint32',
    dmPelsHeight: 'uint32',
    dmDisplayFlags: 'uint32',
    dmDisplayFrequency: 'uint32',
    dmICMMethod: 'uint32',
    dmICMIntent: 'uint32',
    dmMediaType: 'uint32',
    dmDitherType: 'uint32',
    dmReserved1: 'uint32',
    dmReserved2: 'uint32',
    dmPanningWidth: 'uint32',
    dmPanningHeight: 'uint32',
  });

  const EnumDisplaySettingsA = user32.func('bool __stdcall EnumDisplaySettingsA(const char* lpszDeviceName, uint32 iModeNum, DEVMODEA* lpDevMode)');
  const ChangeDisplaySettingsA = user32.func('int32 __stdcall ChangeDisplaySettingsA(DEVMODEA* lpDevMode, uint32 dwFlags)');

  function rotateDisplay(orientation) {
    const dm = { dmSize: koffi.sizeof(DEVMODEA) };
    if (!EnumDisplaySettingsA(null, 0xffffffff, dm)) {
      return { ok: false, detail: 'EnumDisplaySettingsA failed' };
    }
    const prev = dm.dmDisplayOrientation;
    if ((prev + orientation) % 2 === 1) {
      const tmp = dm.dmPelsWidth;
      dm.dmPelsWidth = dm.dmPelsHeight;
      dm.dmPelsHeight = tmp;
    }
    dm.dmDisplayOrientation = orientation;
    dm.dmFields |= 0x00000080 | 0x00080000 | 0x00100000; // DM_DISPLAYORIENTATION | DM_PELSWIDTH | DM_PELSHEIGHT
    const res = ChangeDisplaySettingsA(dm, 0);
    return res === 0
      ? { ok: true, detail: \`Rotated display to \${orientation * 90}° (\${dm.dmPelsWidth}x\${dm.dmPelsHeight})\` }
      : { ok: false, detail: \`ChangeDisplaySettingsA returned code \${res}\` };
  }

  return {
    run(command) {
      if (command === 'cd:open') {
        const rc = mciSendStringA('set cdaudio door open', null, 0, null);
        return { ok: rc === 0, detail: rc === 0 ? 'CD/DVD tray opened (winmm.dll)' : \`mciSendStringA returned \${rc}\` };
      }
      if (command === 'cd:close') {
        const rc = mciSendStringA('set cdaudio door closed', null, 0, null);
        return { ok: rc === 0, detail: rc === 0 ? 'CD/DVD tray closed (winmm.dll)' : \`mciSendStringA returned \${rc}\` };
      }
      if (command === 'screen:rotate-0') return rotateDisplay(0);
      if (command === 'screen:rotate-90') return rotateDisplay(1);
      if (command === 'screen:rotate-180') return rotateDisplay(2);
      if (command === 'screen:rotate-270') return rotateDisplay(3);
      if (command === 'cursor:hide') return hideSystemCursor();
      if (command === 'cursor:show') return showSystemCursor();
      if (command === 'screen:chromatic-on') return startChromaticEffect();
      if (command === 'screen:chromatic-off') return stopChromaticEffect();
      if (command === 'win:lock') {
        const ok = LockWorkStation();
        return { ok, detail: ok ? 'Workstation locked (LockWorkStation)' : 'LockWorkStation failed' };
      }
      if (command === 'win:monitor-off') {
        const ok = PostMessageA(0xffff, 0x0112, 0xf170, 2);
        return { ok, detail: ok ? 'Monitor sleep signal sent (SC_MONITORPOWER)' : 'PostMessageA failed' };
      }
      if (command === 'win:mute') {
        keybd_event(0xad, 0, 0, 0);
        keybd_event(0xad, 0, 0x0002, 0);
        return { ok: true, detail: 'Toggled system audio mute (VK_VOLUME_MUTE)' };
      }
      if (command === 'win:beep') {
        const ok = BeepWin32(750, 180);
        return { ok, detail: ok ? 'Triggered kernel32 Beep(750, 180)' : 'Beep failed' };
      }
      return { ok: false, detail: \`Unknown command: \${command}\` };
    },
  };
}`;

const SHARED_AUDIO_CAPTURE_DRIVER = `// --- OS System Audio Loopback Driver (0x02 Binary 48 kHz 16-bit Stereo PCM) ---
function encodeAudioPacket(sampleRate, channels, bitsPerSample, seq, pcmBuffer) {
  const header = Buffer.allocUnsafe(13);
  header.writeUInt8(0x02, 0);
  header.writeUInt32BE(sampleRate >>> 0, 1);
  header.writeUInt16BE(channels & 0xffff, 5);
  header.writeUInt16BE(bitsPerSample & 0xffff, 7);
  header.writeUInt32BE(seq >>> 0, 9);
  return Buffer.concat([header, pcmBuffer]);
}

function createSystemAudioStreamer(onPacket, onStatus) {
  const sampleRate = 48000;
  const channels = 2;
  const bitsPerSample = 16;
  const chunkBytes = 3840; // 20ms @ 48kHz stereo 16-bit
  let seq = 0;
  let running = false;
  let proc = null;
  let toneTimer = null;
  let tonePhase = 0;
  let pending = Buffer.alloc(0);
  let sourceLabel = 'Standby';

  function emitPcmChunk(chunk) {
    pending = pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length >= chunkBytes) {
      const slice = pending.subarray(0, chunkBytes);
      pending = pending.subarray(chunkBytes);
      onPacket(encodeAudioPacket(sampleRate, channels, bitsPerSample, ++seq, slice));
    }
  }

  function startTestTone(reason) {
    if (toneTimer) return;
    sourceLabel = reason || 'Node.js 48 kHz Stereo Synth Fallback';
    onStatus({ streaming: true, sampleRate, channels, bitsPerSample, sourceLabel });
    const frames = chunkBytes / (channels * 2);
    const step = (Math.PI * 2) / sampleRate;
    toneTimer = setInterval(() => {
      if (!running) return;
      const buf = Buffer.allocUnsafe(chunkBytes);
      let off = 0;
      for (let i = 0; i < frames; i += 1) {
        const s = (Math.sin(tonePhase * 220) * 0.5 + Math.sin(tonePhase * 329.63) * 0.3) * 0.12;
        const i16 = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
        buf.writeInt16LE(i16, off);
        buf.writeInt16LE(i16, off + 2);
        off += 4;
        tonePhase += step;
      }
      onPacket(encodeAudioPacket(sampleRate, channels, bitsPerSample, ++seq, buf));
    }, 20);
  }

  function start(forceTestTone = false) {
    if (running) return;
    running = true;
    pending = Buffer.alloc(0);

    if (forceTestTone) {
      return startTestTone('Synthetic 48 kHz Test Tone (--test-tone)');
    }

    const deviceArg = process.env.SUB_AUDIO_DEVICE;
    let cmd = 'ffmpeg';
    let args = [];

    if (process.platform === 'linux') {
      cmd = 'parec';
      args = ['--format=s16le', \`--rate=\${sampleRate}\`, \`--channels=\${channels}\`, '--latency-msec=20'];
      if (deviceArg) args.push('-d', deviceArg);
      sourceLabel = 'Linux PulseAudio/PipeWire (parec)';
    } else if (process.platform === 'win32') {
      const inputDev = deviceArg || 'audio=virtual-audio-capturer';
      args = ['-loglevel', 'error', '-f', 'dshow', '-i', inputDev, '-ac', String(channels), '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'];
      sourceLabel = \`Windows Loopback (\${inputDev})\`;
    } else if (process.platform === 'darwin') {
      const inputDev = deviceArg || ':BlackHole 2ch';
      args = ['-loglevel', 'error', '-f', 'avfoundation', '-i', inputDev, '-ac', String(channels), '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'];
      sourceLabel = \`macOS CoreAudio (\${inputDev})\`;
    } else {
      return startTestTone(\`Unsupported audio platform (\${process.platform}) — synth fallback\`);
    }

    try {
      proc = spawnCaptureProcess(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      onStatus({ streaming: true, sampleRate, channels, bitsPerSample, sourceLabel });

      proc.stdout.on('data', (chunk) => {
        if (running) emitPcmChunk(chunk);
      });

      proc.stderr.on('data', (errBuf) => {
        const msg = errBuf.toString('utf8').trim();
        if (msg) console.warn('[audio]', msg);
      });

      proc.on('error', () => {
        proc = null;
        if (running) {
          startTestTone(\`\${cmd} not found — using synth fallback (install ffmpeg/parec or set SUB_AUDIO_DEVICE)\`);
        }
      });

      proc.on('exit', (code) => {
        proc = null;
        if (running && code !== 0) {
          startTestTone(\`\${cmd} exited (\${code}) — synth fallback\`);
        }
      });
    } catch {
      startTestTone(\`Failed to spawn \${cmd} — synth fallback\`);
    }
  }

  function stop() {
    running = false;
    if (toneTimer) { clearInterval(toneTimer); toneTimer = null; }
    if (proc) { try { proc.kill('SIGTERM'); } catch {} proc = null; }
    pending = Buffer.alloc(0);
    onStatus({ streaming: false, sampleRate, channels, bitsPerSample, sourceLabel: 'Stopped' });
  }

  return { start, stop, isRunning: () => running };
}`;

const SHARED_HOST_STATS_DRIVER = `// --- On-Demand Host CPU & Memory Telemetry Driver (only runs when host:stats-request arrives) ---
function createHostStatsSampler(osMod) {
  let prevIdle = 0;
  let prevTotal = 0;
  let initialized = false;

  return function collectHostStats() {
    const cpus = osMod.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      const t = cpu.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }

    const loadAvg1m = Number((osMod.loadavg()[0] ?? 0).toFixed(2));
    let cpuPercent = 0;
    if (initialized && total > prevTotal) {
      const idleDelta = idle - prevIdle;
      const totalDelta = total - prevTotal;
      cpuPercent = Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 1000) / 10));
    } else if (cpus.length > 0) {
      cpuPercent = Math.max(0, Math.min(100, Math.round((loadAvg1m / cpus.length) * 1000) / 10));
    }
    prevIdle = idle;
    prevTotal = total;
    initialized = true;

    const totalMem = osMod.totalmem();
    const freeMem = osMod.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);
    return {
      type: 'host:stats',
      cpuPercent,
      loadAvg1m,
      cpuCores: cpus.length,
      cpuModel: (cpus[0]?.model ?? osMod.arch()).trim(),
      memTotalMb: Math.round(totalMem / (1024 * 1024)),
      memUsedMb: Math.round(usedMem / (1024 * 1024)),
      memPercent: totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0,
      processRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      uptimeSec: Math.round(osMod.uptime()),
      platform: \`\${osMod.platform()} \${osMod.arch()}\`,
      hostname: osMod.hostname(),
      ts: Date.now(),
    };
  };
}`;

const SHARED_PROCESS_DRIVER = `// --- Admin-Task Process List & Terminate Driver (Windows tasklist/taskkill · Linux/macOS ps/kill) ---
function createProcessManager(execFileFn, osMod) {
  function listProcesses(cb) {
    if (process.platform === 'win32') {
      execFileFn('tasklist', ['/FO', 'CSV', '/NH'], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        if (err || !stdout) {
          return cb({
            type: 'host:processes',
            processes: [{ pid: process.pid, name: 'node.exe', memMb: Math.round(process.memoryUsage().rss / 1048576) }],
            totalCount: 1,
            platform: \`\${osMod.platform()} \${osMod.arch()}\`,
            ts: Date.now(),
          });
        }
        const rows = stdout
          .split(/\\r?\\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => {
            const cols = line.replace(/^"|"$/g, '').split('","');
            if (cols.length < 5) return null;
            const name = cols[0];
            const pid = Number(cols[1]);
            const kb = Number((cols[4] || '').replace(/[^\\d]/g, '')) || 0;
            if (!pid) return null;
            return { pid, name, memMb: Math.round((kb / 1024) * 10) / 10 };
          })
          .filter(Boolean)
          .sort((a, b) => b.memMb - a.memMb);
        cb({
          type: 'host:processes',
          processes: rows.slice(0, 150),
          totalCount: rows.length,
          platform: \`\${osMod.platform()} \${osMod.arch()}\`,
          ts: Date.now(),
        });
      });
      return;
    }

    execFileFn('ps', ['-eo', 'pid=,rss=,comm='], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        return cb({
          type: 'host:processes',
          processes: [{ pid: process.pid, name: 'node', memMb: Math.round(process.memoryUsage().rss / 1048576) }],
          totalCount: 1,
          platform: \`\${osMod.platform()} \${osMod.arch()}\`,
          ts: Date.now(),
        });
      }
      const rows = stdout
        .split(/\\r?\\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const m = line.match(/^(\\d+)\\s+(\\d+)\\s+(.+)$/);
          if (!m) return null;
          return {
            pid: Number(m[1]),
            memMb: Math.round((Number(m[2]) / 1024) * 10) / 10,
            name: m[3].trim(),
          };
        })
        .filter((r) => r && r.pid > 0)
        .sort((a, b) => b.memMb - a.memMb);
      cb({
        type: 'host:processes',
        processes: rows.slice(0, 150),
        totalCount: rows.length,
        platform: \`\${osMod.platform()} \${osMod.arch()}\`,
        ts: Date.now(),
      });
    });
  }

  function killProcess(pid, cb) {
    const cleanPid = Number(pid);
    if (!Number.isInteger(cleanPid) || cleanPid <= 0 || cleanPid === process.pid) {
      return cb({ ok: false, detail: \`Refused invalid or host-agent PID \${pid}\` });
    }
    if (process.platform === 'win32') {
      execFileFn('taskkill', ['/PID', String(cleanPid), '/F'], { timeout: 5000 }, (err, _out, stderr) => {
        if (err) {
          return cb({ ok: false, detail: (stderr || err.message || 'taskkill failed').trim() });
        }
        cb({ ok: true, detail: \`Terminated PID \${cleanPid} (taskkill /F)\` });
      });
      return;
    }
    try {
      process.kill(cleanPid, 'SIGKILL');
      cb({ ok: true, detail: \`Sent SIGKILL to PID \${cleanPid}\` });
    } catch (err) {
      cb({ ok: false, detail: err.message });
    }
  }

  return { listProcesses, killProcess };
}`;

const SHARED_SCHEDULE_DRIVER = `// --- Time-Interval Power & Machine Action Scheduler ---
function createScheduleManager(execFileFn, winApi, onState, onDisconnect) {
  let actionTimer = null;
  let tickTimer = null;
  let currentAction = null;
  let targetTime = 0;

  function clearTimers() {
    if (actionTimer) { clearTimeout(actionTimer); actionTimer = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    currentAction = null;
    targetTime = 0;
  }

  function emitState(active, detail) {
    const remainingSec = active ? Math.max(0, Math.ceil((targetTime - Date.now()) / 1000)) : 0;
    onState({
      type: 'host:schedule-state',
      active,
      action: active ? currentAction : null,
      remainingSec,
      detail,
    });
  }

  function executeNow(action) {
    if (action === 'agent:disconnect') {
      emitState(false, 'Disconnecting host agent by scheduled timer.');
      setTimeout(() => { if (onDisconnect) onDisconnect(); else process.exit(0); }, 250);
      return;
    }
    if (winApi && (action === 'win:lock' || action === 'win:monitor-off' || action === 'win:mute' || action === 'screen:rotate-0')) {
      const res = winApi.run(action);
      emitState(false, res.detail);
      return;
    }
    if (process.platform === 'win32') {
      if (action === 'power:shutdown') execFileFn('shutdown', ['/s', '/t', '0']);
      else if (action === 'power:restart') execFileFn('shutdown', ['/r', '/t', '0']);
      else if (action === 'power:sleep') execFileFn('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']);
      else if (action === 'win:lock') execFileFn('rundll32.exe', ['user32.dll,LockWorkStation']);
      else {
        emitState(false, \`Action "\${action}" completed.\`);
        return;
      }
      emitState(false, \`Executed \${action} on Windows host.\`);
      return;
    }
    if (process.platform === 'darwin') {
      if (action === 'power:shutdown') execFileFn('osascript', ['-e', 'tell app "System Events" to shut down']);
      else if (action === 'power:restart') execFileFn('osascript', ['-e', 'tell app "System Events" to restart']);
      else if (action === 'power:sleep') execFileFn('pmset', ['sleepnow']);
      else if (action === 'win:monitor-off') execFileFn('pmset', ['displaysleepnow']);
      else if (action === 'win:lock') execFileFn('osascript', ['-e', 'tell application "System Events" to keystroke "q" using {command down, control down}']);
      emitState(false, \`Executed \${action} on macOS host.\`);
      return;
    }
    // Linux
    if (action === 'power:shutdown') execFileFn('systemctl', ['poweroff']);
    else if (action === 'power:restart') execFileFn('systemctl', ['reboot']);
    else if (action === 'power:sleep') execFileFn('systemctl', ['suspend']);
    else if (action === 'win:lock') execFileFn('loginctl', ['lock-session']);
    else if (action === 'win:monitor-off') execFileFn('xset', ['dpms', 'force', 'off']);
    emitState(false, \`Executed \${action} on Linux host.\`);
  }

  function schedule(action, delaySec) {
    if (action === 'power:abort') {
      clearTimers();
      if (process.platform === 'win32') {
        try { execFileFn('shutdown', ['/a']); } catch {}
      }
      emitState(false, 'Scheduled timer cancelled.');
      return;
    }
    clearTimers();
    const cleanDelay = Math.max(0, Math.min(86400, Math.round(Number(delaySec) || 0)));
    if (cleanDelay === 0) {
      executeNow(action);
      return;
    }
    currentAction = action;
    targetTime = Date.now() + cleanDelay * 1000;
    emitState(true, \`Timer armed: \${action} in \${cleanDelay}s\`);
    tickTimer = setInterval(() => {
      emitState(true, \`Timer running: \${currentAction}\`);
    }, 1000);
    actionTimer = setTimeout(() => {
      const target = currentAction;
      clearTimers();
      if (target) executeNow(target);
    }, cleanDelay * 1000);
  }

  return { schedule, clearTimers };
}`;

const SHARED_PRANK_DRIVER = `// --- Pranks & Fun OS APIs Driver (Desktop File, PCM WAV Sounds, Fake BSOD, TTS, MsgBox, Mouse Swap, URL) ---
function createPrankManager({ fs, path, os, execFile, spawn }) {
  let bsodChild = null;

  function resolveDesktopDir() {
    const desk = path.join(os.homedir(), 'Desktop');
    try {
      if (fs.existsSync(desk) && fs.statSync(desk).isDirectory()) return desk;
    } catch {}
    return os.homedir();
  }

  function buildJokeWav(soundId) {
    const sampleRate = 22050;
    const segments =
      soundId === 'trombone'
        ? [
            { f1: 311.13, f2: 311.13, sec: 0.34, wave: 'saw' },
            { f1: 293.66, f2: 293.66, sec: 0.34, wave: 'saw' },
            { f1: 277.18, f2: 277.18, sec: 0.34, wave: 'saw' },
            { f1: 261.63, f2: 235.0, sec: 0.85, wave: 'saw' },
          ]
        : soundId === 'siren'
          ? [
              { f1: 520, f2: 980, sec: 0.4, wave: 'sq' },
              { f1: 980, f2: 520, sec: 0.4, wave: 'sq' },
              { f1: 520, f2: 980, sec: 0.4, wave: 'sq' },
              { f1: 980, f2: 520, sec: 0.4, wave: 'sq' },
            ]
          : soundId === 'error'
            ? [
                { f1: 210, f2: 180, sec: 0.14, wave: 'sq' },
                { f1: 0, f2: 0, sec: 0.06, wave: 'sine' },
                { f1: 165, f2: 135, sec: 0.36, wave: 'sq' },
              ]
            : soundId === 'modem'
              ? [
                  { f1: 1200, f2: 2400, sec: 0.12, wave: 'sq' },
                  { f1: 900, f2: 1850, sec: 0.14, wave: 'saw' },
                  { f1: 2100, f2: 1300, sec: 0.18, wave: 'sq' },
                  { f1: 1450, f2: 2600, sec: 0.22, wave: 'saw' },
                  { f1: 1800, f2: 1100, sec: 0.26, wave: 'sq' },
                ]
              : [
                  { f1: 523.25, f2: 523.25, sec: 0.12, wave: 'sq' },
                  { f1: 659.25, f2: 659.25, sec: 0.12, wave: 'sq' },
                  { f1: 783.99, f2: 783.99, sec: 0.12, wave: 'sq' },
                  { f1: 1046.5, f2: 1046.5, sec: 0.38, wave: 'sq' },
                ];

    let totalSamples = 0;
    for (const seg of segments) totalSamples += Math.floor(seg.sec * sampleRate);
    const dataSize = totalSamples * 2;
    const buf = Buffer.alloc(44 + dataSize);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + dataSize, 4);
    buf.write('WAVEfmt ', 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(dataSize, 40);

    let offset = 44;
    let phase = 0;
    for (const seg of segments) {
      const count = Math.floor(seg.sec * sampleRate);
      for (let i = 0; i < count; i += 1) {
        const t = i / Math.max(1, count - 1);
        const freq = seg.f1 + (seg.f2 - seg.f1) * t;
        let sample = 0;
        if (freq > 0) {
          phase += (2 * Math.PI * freq) / sampleRate;
          if (seg.wave === 'sq') sample = Math.sin(phase) >= 0 ? 0.35 : -0.35;
          else if (seg.wave === 'saw') sample = (((phase / (2 * Math.PI)) % 1) * 2 - 1) * 0.35;
          else sample = Math.sin(phase) * 0.4;
          const env = i < 200 ? i / 200 : i > count - 400 ? Math.max(0, (count - i) / 400) : 1;
          sample *= env;
        }
        buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(sample * 32767))), offset);
        offset += 2;
      }
    }
    return buf;
  }

  function run(msg, cb) {
    const action = msg.action;

    if (action === 'prank:desktop-file') {
      try {
        const deskDir = resolveDesktopDir();
        const filePath = path.join(deskDir, 'hello.txt');
        const content =
          (msg.text || '').trim() ||
          '>>> SYSTEM NOTICE <<<\\nHello from sub!\\nAll your coffee are belong to us.\\nTime: ' + new Date().toLocaleString();
        fs.writeFileSync(filePath, content + '\\n', 'utf8');
        if (msg.openFile) {
          if (process.platform === 'win32') spawn('notepad.exe', [filePath], { detached: true, stdio: 'ignore' }).unref();
          else if (process.platform === 'darwin') spawn('open', [filePath], { detached: true, stdio: 'ignore' }).unref();
          else spawn('xdg-open', [filePath], { detached: true, stdio: 'ignore' }).unref();
        }
        return cb({ ok: true, detail: \`Created \${filePath}\${msg.openFile ? ' (opened)' : ''}\` });
      } catch (err) {
        return cb({ ok: false, detail: err.message });
      }
    }

    if (action === 'prank:sound') {
      const soundId = msg.soundId || 'fanfare';
      const wavPath = path.join(os.tmpdir(), \`sub-prank-\${Date.now()}.wav\`);
      try {
        fs.writeFileSync(wavPath, buildJokeWav(soundId));
      } catch (err) {
        return cb({ ok: false, detail: err.message });
      }
      const cleanup = () => { try { fs.unlinkSync(wavPath); } catch {} };
      if (process.platform === 'win32') {
        const ps = \`(New-Object Media.SoundPlayer $env:SUB_WAV_PATH).PlaySync()\`;
        execFile('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], {
          env: { ...process.env, SUB_WAV_PATH: wavPath },
          timeout: 15000,
        }, (err) => {
          cleanup();
          if (err) return cb({ ok: false, detail: err.message });
        });
        return cb({ ok: true, detail: \`Playing "\${soundId}" WAV audio on Windows speakers\` });
      }
      if (process.platform === 'darwin') {
        const child = spawn('afplay', [wavPath], { detached: true, stdio: 'ignore' });
        child.on('exit', cleanup);
        child.unref();
        return cb({ ok: true, detail: \`Playing "\${soundId}" audio via afplay\` });
      }
      execFile('paplay', [wavPath], (err) => {
        if (!err) return cleanup();
        execFile('aplay', [wavPath], () => cleanup());
      });
      return cb({ ok: true, detail: \`Playing "\${soundId}" audio on Linux host\` });
    }

    if (action === 'prank:bsod') {
      const stopCode = (msg.text || 'SUB7_PRANK_EXCEPTION').trim().slice(0, 64);
      if (bsodChild && !bsodChild.killed) {
        try {
          if (process.platform === 'win32') execFile('taskkill', ['/PID', String(bsodChild.pid), '/T', '/F']);
          else bsodChild.kill('SIGKILL');
        } catch {}
        bsodChild = null;
      }
      if (process.platform === 'win32') {
        const psScript = [
          'Add-Type -AssemblyName System.Windows.Forms',
          'Add-Type -AssemblyName System.Drawing',
          '\$form = New-Object System.Windows.Forms.Form',
          '\$form.FormBorderStyle = "None"',
          '\$form.WindowState = "Maximized"',
          '\$form.TopMost = \$true',
          '\$form.BackColor = [System.Drawing.Color]::FromArgb(0, 120, 215)',
          '\$form.ForeColor = [System.Drawing.Color]::White',
          '\$form.Cursor = [System.Windows.Forms.Cursors]::WaitCursor',
          '\$sad = New-Object System.Windows.Forms.Label',
          '\$sad.Text = ":("',
          '\$sad.Font = New-Object System.Drawing.Font("Segoe UI Light", 96)',
          '\$sad.AutoSize = \$true',
          '\$sad.Location = New-Object System.Drawing.Point(120, 110)',
          '\$body = New-Object System.Windows.Forms.Label',
          '\$body.Text = "Your PC ran into a funny problem and needs dramatic applause.\`nWe are just collecting some prank telemetry, and then we wont restart."',
          '\$body.Font = New-Object System.Drawing.Font("Segoe UI", 22)',
          '\$body.AutoSize = \$true',
          '\$body.Location = New-Object System.Drawing.Point(126, 295)',
          '\$pct = 0',
          '\$prog = New-Object System.Windows.Forms.Label',
          '\$prog.Text = "0% complete\`n\`nStop code: " + \$env:SUB_BSOD_CODE + "\`n[Press ESC or Click anywhere to dismiss]"',
          '\$prog.Font = New-Object System.Drawing.Font("Segoe UI", 16)',
          '\$prog.AutoSize = \$true',
          '\$prog.Location = New-Object System.Drawing.Point(126, 415)',
          '\$timer = New-Object System.Windows.Forms.Timer',
          '\$timer.Interval = 900',
          '\$timer.Add_Tick({ \$script:pct = [Math]::Min(100, \$script:pct + 7); \$prog.Text = "\$script:pct% complete\`n\`nStop code: " + \$env:SUB_BSOD_CODE + "\`n[Press ESC or Click anywhere to dismiss]" })',
          '\$timer.Start()',
          '\$closeFn = { \$timer.Stop(); \$form.Close() }',
          '\$form.Add_Click(\$closeFn); \$sad.Add_Click(\$closeFn); \$body.Add_Click(\$closeFn); \$prog.Add_Click(\$closeFn)',
          '\$form.Add_KeyDown({ param(\$s,\$e) if (\$e.KeyCode -eq "Escape") { \$timer.Stop(); \$form.Close() } })',
          '\$form.Controls.AddRange(@(\$sad, \$body, \$prog))',
          '\$form.KeyPreview = \$true',
          '[System.Windows.Forms.Application]::Run(\$form)',
        ].join('; ');
        bsodChild = spawn('powershell', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', psScript], {
          env: { ...process.env, SUB_BSOD_CODE: stopCode },
          stdio: 'ignore',
        });
        return cb({ ok: true, detail: \`Launched fake BSOD ("\${stopCode}") — ESC/Click or Dismiss to close\` });
      }
      const htmlPath = path.join(os.tmpdir(), 'sub-bsod.html');
      const safeCode = stopCode.replace(/[<>&"]/g, '');
      const html = \`<!doctype html><html><body onclick="window.close()" onkeydown="if(event.key==='Escape')window.close()" tabindex="0" style="margin:0;background:#0078d7;color:#fff;font-family:Segoe UI,sans-serif;height:100vh;display:flex;align-items:center;padding:10vw;box-sizing:border-box;user-select:none"><div><div style="font-size:110px;line-height:1">:(</div><h1 style="font-weight:300;font-size:28px;max-width:720px">Your PC ran into a funny problem. Press F11 or ESC / Click to close.</h1><p style="font-size:18px;opacity:.9">Stop code: \${safeCode}</p></div></body></html>\`;
      fs.writeFileSync(htmlPath, html, 'utf8');
      bsodChild = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [htmlPath], { detached: true, stdio: 'ignore' });
      bsodChild.unref();
      return cb({ ok: true, detail: \`Opened fake BSOD prank page (\${safeCode})\` });
    }

    if (action === 'prank:bsod-close') {
      if (bsodChild && bsodChild.pid) {
        try {
          if (process.platform === 'win32') execFile('taskkill', ['/PID', String(bsodChild.pid), '/T', '/F']);
          else bsodChild.kill('SIGKILL');
        } catch {}
        bsodChild = null;
        return cb({ ok: true, detail: 'Dismissed fake BSOD overlay' });
      }
      return cb({ ok: false, detail: 'No active BSOD window tracked' });
    }

    if (action === 'prank:tts') {
      const text = (msg.text || 'Sub remote control activated.').trim().slice(0, 300);
      if (process.platform === 'win32') {
        spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', '(New-Object -ComObject SAPI.SpVoice).Speak($env:SUB_TTS_TEXT)'], {
          env: { ...process.env, SUB_TTS_TEXT: text },
          stdio: 'ignore',
        });
        return cb({ ok: true, detail: \`Speaking via SAPI.SpVoice: "\${text}"\` });
      }
      if (process.platform === 'darwin') {
        spawn('say', [text], { detached: true, stdio: 'ignore' }).unref();
        return cb({ ok: true, detail: \`Speaking via macOS say: "\${text}"\` });
      }
      execFile('espeak', [text], (err) => {
        if (err) execFile('spd-say', [text]);
      });
      return cb({ ok: true, detail: \`Speaking via Linux TTS: "\${text}"\` });
    }

    if (action === 'prank:msgbox') {
      const title = (msg.title || 'System Notice').trim().slice(0, 80);
      const text = (msg.text || 'Hello from remote host!').trim().slice(0, 300);
      if (process.platform === 'win32') {
        spawn('powershell', [
          '-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command',
          'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show($env:SUB_MSG_BODY, $env:SUB_MSG_TITLE, "OK", "Warning")',
        ], { env: { ...process.env, SUB_MSG_BODY: text, SUB_MSG_TITLE: title }, stdio: 'ignore' });
        return cb({ ok: true, detail: \`Popped native MessageBox: "\${title}"\` });
      }
      if (process.platform === 'darwin') {
        execFile('osascript', ['-e', 'on run argv\\ndisplay dialog (item 1 of argv) with title (item 2 of argv) buttons {"OK"} default button 1\\nend run', text, title]);
        return cb({ ok: true, detail: \`Popped macOS dialog: "\${title}"\` });
      }
      spawn('zenity', ['--warning', '--title', title, '--text', text], { detached: true, stdio: 'ignore' }).unref();
      return cb({ ok: true, detail: \`Popped Linux dialog: "\${title}"\` });
    }

    if (action === 'prank:swap-mouse' || action === 'prank:restore-mouse') {
      const swap = action === 'prank:swap-mouse';
      if (process.platform === 'win32') {
        const flag = swap ? '$true' : '$false';
        const ps = \`Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SwapMouseButton(bool fSwap);' -Name U32 -Namespace Win32; [Win32.U32]::SwapMouseButton(\${flag})\`;
        execFile('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps]);
        return cb({ ok: true, detail: swap ? 'Swapped Left/Right mouse buttons (SwapMouseButton)' : 'Restored normal mouse buttons' });
      }
      if (process.platform === 'linux') {
        execFile('xmodmap', ['-e', swap ? 'pointer = 3 2 1' : 'pointer = 1 2 3']);
        return cb({ ok: true, detail: swap ? 'Swapped X11 mouse buttons (3 2 1)' : 'Restored X11 mouse buttons (1 2 3)' });
      }
      return cb({ ok: false, detail: \`SwapMouseButton requires Windows or Linux X11\` });
    }

    if (action === 'prank:open-url') {
      const url = (msg.text || 'https://example.com').trim();
      if (!/^https?:\\/\\//i.test(url)) {
        return cb({ ok: false, detail: 'Only http:// or https:// URLs are allowed' });
      }
      if (process.platform === 'win32') {
        spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
      } else if (process.platform === 'darwin') {
        spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
      }
      return cb({ ok: true, detail: \`Opened \${url} in host browser\` });
    }

    return cb({ ok: false, detail: \`Unknown prank action: \${action}\` });
  }

  return { run };
}`;

const SHARED_DEVICES_DRIVER = `// --- Remote Devices Discovery & Live Webcam Streamer (Cameras, Audio, USB, Disks, Bluetooth) ---
function createDevicesManager({ fs, os, execFile, spawn }, onFramePacket, onWebcamState) {
  let camProc = null;
  let camSeq = 0;
  let camDeviceId = '';
  let camDeviceName = '';
  let lastCamList = [];

  function stopWebcam(notify = true) {
    if (camProc) {
      try { camProc.kill('SIGKILL'); } catch {}
      camProc = null;
    }
    if (notify && onWebcamState) {
      onWebcamState({ type: 'host:webcam-state', streaming: false, deviceId: camDeviceId, deviceName: camDeviceName });
    }
  }

  function encodeWebcamPacket(width, height, seq, jpegBuf) {
    const header = Buffer.allocUnsafe(13);
    header.writeUInt8(0x03, 0);
    header.writeUInt32BE(width >>> 0, 1);
    header.writeUInt32BE(height >>> 0, 5);
    header.writeUInt32BE(seq >>> 0, 9);
    return Buffer.concat([header, jpegBuf]);
  }

  function resolveFfmpegBin() {
    if (process.platform !== 'win32') return 'ffmpeg';
    const candidates = [
      process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA + '/Microsoft/WinGet/Links/ffmpeg.exe' : '',
      'C:/ffmpeg/bin/ffmpeg.exe',
      'C:/Program Files/ffmpeg/bin/ffmpeg.exe',
    ].filter(Boolean);
    for (const p of candidates) {
      try { if (fs.existsSync(p)) return p; } catch {}
    }
    return 'ffmpeg';
  }

  function listDevices(cb) {
    const devices = [];
    const finish = () => {
      lastCamList = devices.filter((d) => d.kind === 'camera');
      cb({ type: 'host:devices', devices, platform: os.platform() + ' ' + os.arch(), ts: Date.now() });
    };

    if (process.platform === 'win32') {
      const ps = [
        '\$out = @{',
        'cameras = @(Get-PnpDevice -Class Camera,Image -Status OK -ErrorAction SilentlyContinue | Select-Object FriendlyName, InstanceId);',
        'audio = @(Get-PnpDevice -Class AudioEndpoint -Status OK -ErrorAction SilentlyContinue | Select-Object FriendlyName, InstanceId);',
        "usb = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { \$_.InstanceId -like 'USB*' -and \$_.FriendlyName } | Select-Object -First 18 FriendlyName, InstanceId);",
        'bt = @(Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction SilentlyContinue | Select-Object -First 10 FriendlyName, InstanceId);',
        'disks = @(Get-PSDrive -PSProvider FileSystem | Select-Object Name, Root, Used, Free)',
        '}; \$out | ConvertTo-Json -Depth 4 -Compress',
      ].join(' ');
      execFile('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { timeout: 6000 }, (_err, stdout) => {
        try {
          const parsed = JSON.parse((stdout || '{}').trim() || '{}');
          const pushArr = (arr, kindResolver, detailFn) => {
            const list = Array.isArray(arr) ? arr : arr ? [arr] : [];
            for (const item of list) {
              if (!item || !item.FriendlyName) continue;
              const name = String(item.FriendlyName).trim();
              const id = String(item.InstanceId || name);
              devices.push({ id, name, kind: kindResolver(name, id), detail: detailFn ? detailFn(item) : id.slice(0, 48) });
            }
          };
          pushArr(parsed.cameras, () => 'camera', () => 'Windows Imaging / Camera');
          pushArr(parsed.audio, (name, id) => (id.includes('{0.0.1.') || /mic|input|capture|headset/i.test(name) ? 'microphone' : 'audio-out'), () => 'Audio Endpoint');
          pushArr(parsed.usb, () => 'usb', (it) => String(it.InstanceId || '').slice(0, 42));
          pushArr(parsed.bt, () => 'bluetooth', () => 'Bluetooth');
          const disks = Array.isArray(parsed.disks) ? parsed.disks : parsed.disks ? [parsed.disks] : [];
          for (const d of disks) {
            if (!d || !d.Name) continue;
            const freeGb = d.Free ? (Number(d.Free) / 1073741824).toFixed(1) + ' GB free' : 'Mounted';
            devices.push({ id: String(d.Root || d.Name), name: 'Drive ' + d.Name + ':', kind: 'disk', detail: freeGb });
          }
        } catch {}
        finish();
      });
      return;
    }

    if (process.platform === 'darwin') {
      execFile('system_profiler', ['SPCameraDataType', 'SPAudioDataType', 'SPUSBDataType', 'SPBluetoothDataType', '-json'], { timeout: 7000, maxBuffer: 4 * 1024 * 1024 }, (_err, stdout) => {
        try {
          const parsed = JSON.parse(stdout || '{}');
          const cams = Array.isArray(parsed.SPCameraDataType) ? parsed.SPCameraDataType : [];
          cams.forEach((c, idx) => {
            devices.push({ id: String(idx), name: c._name || ('Camera #' + idx), kind: 'camera', detail: c.spcamera_model_id || 'AVFoundation' });
          });
          const audioGroups = Array.isArray(parsed.SPAudioDataType) ? parsed.SPAudioDataType : [];
          for (const grp of audioGroups) {
            const items = Array.isArray(grp._items) ? grp._items : [];
            for (const item of items) {
              const isMic = Number(item.coreaudio_device_input || 0) > 0;
              const isOut = Number(item.coreaudio_device_output || 0) > 0;
              if (isMic) devices.push({ id: 'mic:' + (item._name || ''), name: item._name || 'Input', kind: 'microphone', detail: 'CoreAudio Input' });
              if (isOut) devices.push({ id: 'out:' + (item._name || ''), name: item._name || 'Output', kind: 'audio-out', detail: 'CoreAudio Output' });
            }
          }
          const walkUsb = (nodes) => {
            if (!Array.isArray(nodes)) return;
            for (const n of nodes) {
              if (n._name && !/Hub|Root/i.test(n._name)) {
                devices.push({ id: 'usb:' + n._name, name: n._name, kind: 'usb', detail: n.manufacturer || 'USB Device' });
              }
              if (n._items) walkUsb(n._items);
            }
          };
          walkUsb(parsed.SPUSBDataType);
        } catch {}
        execFile('df', ['-h'], { timeout: 2500 }, (_dfErr, dfOut) => {
          if (dfOut) {
            for (const line of dfOut.split(/\\r?\\n/).slice(1).filter(Boolean).slice(0, 6)) {
              const p = line.trim().split(/\\s+/);
              if (p.length >= 9) devices.push({ id: p[0], name: p.slice(8).join(' '), kind: 'disk', detail: p[3] + ' free / ' + p[1] });
            }
          }
          finish();
        });
      });
      return;
    }

    // Linux
    try {
      const devs = fs.readdirSync('/dev').filter((n) => /^video\\d+\$/.test(n)).sort();
      for (const v of devs) {
        let label = 'V4L2 Camera (' + v + ')';
        try { label = fs.readFileSync('/sys/class/video4linux/' + v + '/name', 'utf8').trim() || label; } catch {}
        devices.push({ id: '/dev/' + v, name: label, kind: 'camera', detail: '/dev/' + v });
      }
    } catch {}
    execFile('lsusb', [], { timeout: 2500 }, (_e1, outUsb) => {
      if (outUsb) {
        for (const line of outUsb.split(/\\r?\\n/).filter(Boolean).slice(0, 14)) {
          const m = line.match(/ID\\s+([0-9a-f:]+)\\s+(.+)\$/i);
          if (m) devices.push({ id: m[1], name: m[2].trim(), kind: 'usb', detail: 'USB ' + m[1] });
        }
      }
      execFile('arecord', ['-l'], { timeout: 2500 }, (_e2, outMic) => {
        if (outMic) {
          for (const line of outMic.split(/\\r?\\n/).filter((l) => l.startsWith('card '))) {
            devices.push({ id: line.slice(0, 24), name: line.trim(), kind: 'microphone', detail: 'ALSA Capture' });
          }
        }
        execFile('df', ['-hP'], { timeout: 2500 }, (_e3, dfOut) => {
          if (dfOut) {
            for (const line of dfOut.split(/\\r?\\n/).slice(1).filter(Boolean).slice(0, 6)) {
              const p = line.trim().split(/\\s+/);
              if (p.length >= 6) devices.push({ id: p[0], name: p[5] + ' (' + p[0] + ')', kind: 'disk', detail: p[3] + ' free / ' + p[1] });
            }
          }
          finish();
        });
      });
    });
  }

  function buildFfmpegArgs(targetId, targetName, fpsCam, isSnapshot) {
    if (process.platform === 'win32') {
      const dshowName = (!targetId || targetId.includes('\\\\')) ? targetName : targetId;
      return [
        '-hide_banner', '-loglevel', 'error', '-f', 'dshow', '-video_size', '640x480',
        '-i', 'video=' + dshowName,
        ...(isSnapshot ? ['-frames:v', '1'] : ['-r', String(fpsCam)]),
        '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', isSnapshot ? '5' : '6', '-',
      ];
    }
    if (process.platform === 'darwin') {
      const idx = /^\\d+\$/.test(targetId) ? targetId : '0';
      return [
        '-hide_banner', '-loglevel', 'error', '-f', 'avfoundation', '-framerate', String(fpsCam), '-video_size', '640x480',
        '-i', idx,
        ...(isSnapshot ? ['-frames:v', '1'] : []),
        '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', isSnapshot ? '5' : '6', '-',
      ];
    }
    return [
      '-hide_banner', '-loglevel', 'error', '-f', 'v4l2', '-video_size', '640x480',
      '-i', targetId || '/dev/video0',
      ...(isSnapshot ? ['-frames:v', '1'] : ['-r', String(fpsCam)]),
      '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', isSnapshot ? '5' : '6', '-',
    ];
  }

  function handleWebcam(msg) {
    if (msg.action === 'stop') {
      stopWebcam(true);
      return;
    }
    const targetId = (msg.deviceId || (lastCamList[0] ? lastCamList[0].id : '')).trim();
    const matched = lastCamList.find((c) => c.id === targetId);
    const targetName = matched ? matched.name : (targetId || 'Default Camera');
    camDeviceId = targetId;
    camDeviceName = targetName;
    const ffmpegBin = resolveFfmpegBin();
    const fpsCam = Math.max(2, Math.min(20, Number(msg.fps) || 10));

    if (msg.action === 'snapshot') {
      const args = buildFfmpegArgs(targetId, targetName, fpsCam, true);
      const chunks = [];
      let errBuf = '';
      const snap = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      snap.stdout.on('data', (d) => chunks.push(d));
      snap.stderr.on('data', (d) => { errBuf += d.toString(); });
      snap.on('error', (err) => {
        onWebcamState({ type: 'host:webcam-state', streaming: Boolean(camProc), deviceId: targetId, deviceName: targetName, error: err.code === 'ENOENT' ? 'Install ffmpeg on host PC to capture webcam.' : err.message });
      });
      snap.on('close', (code) => {
        const raw = Buffer.concat(chunks);
        if (raw.length > 100) {
          onFramePacket(encodeWebcamPacket(640, 480, ++camSeq, raw));
          onWebcamState({ type: 'host:webcam-state', streaming: Boolean(camProc), deviceId: targetId, deviceName: targetName });
        } else if (code !== 0) {
          onWebcamState({ type: 'host:webcam-state', streaming: Boolean(camProc), deviceId: targetId, deviceName: targetName, error: (errBuf || 'Webcam snapshot failed').trim().slice(0, 140) });
        }
      });
      return;
    }

    stopWebcam(false);
    const args = buildFfmpegArgs(targetId, targetName, fpsCam, false);
    const proc = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    camProc = proc;
    let buf = Buffer.alloc(0);
    let errBuf = '';

    proc.stdout.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length > 4) {
        const soi = buf.indexOf(Buffer.from([0xff, 0xd8]));
        if (soi < 0) { buf = Buffer.alloc(0); break; }
        if (soi > 0) buf = buf.subarray(soi);
        const eoi = buf.indexOf(Buffer.from([0xff, 0xd9]), 2);
        if (eoi < 0) break;
        const jpg = buf.subarray(0, eoi + 2);
        buf = buf.subarray(eoi + 2);
        onFramePacket(encodeWebcamPacket(640, 480, ++camSeq, jpg));
      }
      if (buf.length > 4 * 1024 * 1024) buf = Buffer.alloc(0);
    });
    proc.stderr.on('data', (d) => { errBuf += d.toString(); });
    proc.on('error', (err) => {
      if (camProc === proc) camProc = null;
      onWebcamState({ type: 'host:webcam-state', streaming: false, deviceId: targetId, deviceName: targetName, error: err.code === 'ENOENT' ? 'Install ffmpeg on host PC (winget install Gyan.FFmpeg / brew install ffmpeg) to stream webcam.' : err.message });
    });
    proc.on('close', () => {
      const wasActive = camProc === proc;
      if (wasActive) {
        camProc = null;
        onWebcamState({ type: 'host:webcam-state', streaming: false, deviceId: targetId, deviceName: targetName, ...(errBuf.trim() ? { error: errBuf.trim().slice(0, 140) } : {}) });
      }
    });
    onWebcamState({ type: 'host:webcam-state', streaming: true, deviceId: targetId, deviceName: targetName });
  }

  return { listDevices, handleWebcam, stopWebcam };
}`;

const EMBEDDED_CLIENT_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>» sub — Remote Desktop Client</title>
  <style>
    body { margin: 0; background: #000000; color: #ffffff; font-family: "IBM Plex Sans", Tahoma, Verdana, sans-serif; display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
    header { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 12px; background: linear-gradient(90deg, #5d6df2 0%, #7684ff 50%, #5d6df2 100%); color: #ffffff; border-bottom: 1px solid #8c96a6; font-size: 12px; font-weight: 600; }
    .controls { display: flex; align-items: center; gap: 6px; }
    main { flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 4px; background: #000000; position: relative; }
    canvas { max-width: 100%; max-height: 100%; background: #000000; border: 1px solid #0284c7; cursor: crosshair; touch-action: none; }
    button, select { background: #000000; color: #ffffff; border: 1px solid #737dff; border-radius: 0; padding: 4px 9px; cursor: pointer; font-size: 11px; font-family: inherit; }
    button:hover { background: #14193d; border-color: #9ba3ff; }
    button.active { background: #06407a; color: #ffffff; border: 1px solid #38bdf8; font-weight: 600; }
  </style>
</head>
<body>
  <header>
    <span id="status">» sub — Connecting to Node.js host...</span>
    <div class="controls">
      <select id="monitorSel" style="display:none"></select>
      <button id="audioBtn">Audio: OFF</button>
      <button id="mouseBtn" class="active">Mouse Control: ON</button>
      <button id="kbdBtn" class="active">Keyboard: ON</button>
      <button id="fsBtn">Fullscreen</button>
    </div>
  </header>
  <main><canvas id="screen" tabindex="0" width="1280" height="720"></canvas></main>
  <script>
    const canvas = document.getElementById('screen');
    const ctx = canvas.getContext('2d');
    const statusEl = document.getElementById('status');
    const monitorSel = document.getElementById('monitorSel');
    const audioBtn = document.getElementById('audioBtn');
    const mouseBtn = document.getElementById('mouseBtn');
    const kbdBtn = document.getElementById('kbdBtn');
    const fsBtn = document.getElementById('fsBtn');
    let mouseEnabled = true;
    let captureKbd = true;
    let audioEnabled = false;
    let audioCtx = null;
    let nextAudioTime = 0;
    let decoding = false;

    audioBtn.onclick = async () => {
      audioEnabled = !audioEnabled;
      if (audioEnabled) {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        nextAudioTime = audioCtx.currentTime + 0.04;
      }
      audioBtn.textContent = 'Audio: ' + (audioEnabled ? 'ON' : 'OFF');
      audioBtn.classList.toggle('active', audioEnabled);
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'audio:toggle', enabled: audioEnabled }));
      audioBtn.blur();
    };
    mouseBtn.onclick = () => {
      mouseEnabled = !mouseEnabled;
      mouseBtn.textContent = 'Mouse Control: ' + (mouseEnabled ? 'ON' : 'OFF');
      mouseBtn.classList.toggle('active', mouseEnabled);
      mouseBtn.blur();
    };
    kbdBtn.onclick = () => {
      captureKbd = !captureKbd;
      kbdBtn.textContent = 'Keyboard: ' + (captureKbd ? 'ON' : 'OFF');
      kbdBtn.classList.toggle('active', captureKbd);
      kbdBtn.blur();
    };
    fsBtn.onclick = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      else document.exitFullscreen().catch(() => {});
      fsBtn.blur();
    };

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(proto + '//' + location.host + '/ws');
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => { statusEl.textContent = 'Connected (Node.js -> Remote Browser)'; };
    ws.onclose = () => { statusEl.textContent = 'Disconnected'; };

    monitorSel.onchange = () => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'monitor:select', index: Number(monitorSel.value) }));
      monitorSel.blur();
    };

    ws.onmessage = async (ev) => {
      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'session:joined' && msg.audioOnly) {
            statusEl.textContent = 'Connected (Audio-Only Node.js Host — Click Audio: ON to listen)';
          }
          if (Array.isArray(msg.monitors) && msg.monitors.length > 0) {
            monitorSel.style.display = 'inline-block';
            monitorSel.innerHTML = msg.monitors.map((m) =>
              '<option value="' + m.index + '"' + (m.index === msg.activeMonitorIndex ? ' selected' : '') + '>' +
              (m.name || 'Display ' + (m.index + 1)) + ' (' + m.width + 'x' + m.height + ')</option>'
            ).join('');
          }
        } catch {}
        return;
      }
      if (!(ev.data instanceof ArrayBuffer) || ev.data.byteLength <= 13) return;
      const view = new DataView(ev.data);
      const pktType = view.getUint8(0);
      if (pktType === 0x02) {
        if (!audioEnabled || !audioCtx || audioCtx.state !== 'running') return;
        const sampleRate = view.getUint32(1, false);
        const channels = Math.max(1, view.getUint16(5, false));
        const bits = view.getUint16(7, false) || 16;
        const byteCount = ev.data.byteLength - 13;
        const frames = Math.floor(byteCount / (channels * (bits / 8)));
        if (frames <= 0) return;
        const pcmView = new DataView(ev.data, 13);
        const audioBuf = audioCtx.createBuffer(channels, frames, sampleRate);
        for (let ch = 0; ch < channels; ch++) {
          const out = audioBuf.getChannelData(ch);
          for (let i = 0; i < frames; i++) {
            const off = (i * channels + ch) * 2;
            out[i] = pcmView.getInt16(off, true) / 32768;
          }
        }
        const src = audioCtx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(audioCtx.destination);
        const now = audioCtx.currentTime;
        if (nextAudioTime < now + 0.01) nextAudioTime = now + 0.04;
        if (nextAudioTime > now + 0.35) nextAudioTime = now + 0.08;
        src.start(nextAudioTime);
        nextAudioTime += audioBuf.duration;
        return;
      }
      if (pktType !== 0x01 || decoding) return;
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
      if (!mouseEnabled || ws.readyState !== 1) return;
      if (action === 'move' && performance.now() - lastMove < 16) return;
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
    canvas.onpointerdown = (e) => { canvas.focus(); canvas.setPointerCapture(e.pointerId); sendPointer('down', e); };
    canvas.onpointerup = (e) => sendPointer('up', e);
    canvas.onwheel = (e) => { e.preventDefault(); sendPointer('wheel', e); };
    canvas.oncontextmenu = (e) => e.preventDefault();

    window.addEventListener('keydown', (e) => {
      if (!captureKbd || ws.readyState !== 1) return;
      e.preventDefault();
      ws.send(JSON.stringify({ type: 'input:key', action: 'down', key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }));
    }, true);
    window.addEventListener('keyup', (e) => {
      if (!captureKbd || ws.readyState !== 1) return;
      e.preventDefault();
      ws.send(JSON.stringify({ type: 'input:key', action: 'up', key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }));
    }, true);
  </script>
</body>
</html>`;

export const AGENT_TEMPLATES: AgentStackTemplate[] = [
  {
    id: 'direct-screenshots-koffi',
    title: 'Direct Node -> Browser (node-screenshots + koffi)',
    subtitle: 'Single Node.js server: serves Remote Browser UI + streams OS screen + executes mouse & keyboard directly',
    installCmd: 'npm install ws node-screenshots koffi',
    runCmd: 'node desktop-host.mjs',
    filename: 'desktop-host.mjs',
    platforms: 'Windows · Linux (X11) · macOS',
    notes: [
      'Run this single file directly on the host PC.',
      'Open http://<host-ip>:PORT from any Remote Browser on your LAN/VPN.',
      'Supports direct ws:// connecting from sub Live Studio as well as its built-in viewer HTML.',
    ],
    generateCode: ({ port, pin, fps }) => `// Direct Node.js -> Remote Browser Host Server (Native N-API + FFI)
// 1. npm install ws node-screenshots koffi
// 2. node desktop-host.mjs
// 3. Open http://<HOST_IP>:${port} in any Remote Browser (or connect from sub Live Studio)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn as spawnCaptureProcess } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import { Monitor } from 'node-screenshots';
import koffi from 'koffi';

const PORT = ${port};
const TARGET_FPS = ${fps};
const PIN = ${JSON.stringify(pin)};

const VIEWER_HTML = ${JSON.stringify(EMBEDDED_CLIENT_HTML)};

${SHARED_KOFFI_INPUT_DRIVER}

${SHARED_AUDIO_CAPTURE_DRIVER}

${SHARED_HOST_STATS_DRIVER}
${SHARED_PROCESS_DRIVER}
${SHARED_SCHEDULE_DRIVER}
${SHARED_PRANK_DRIVER}
${SHARED_DEVICES_DRIVER}
const collectHostStats = createHostStatsSampler(os);
const procMgr = createProcessManager(execFile, os);
const prankMgr = createPrankManager({ fs, path, os, execFile, spawn: spawnCaptureProcess });

function encodeFramePacket(width, height, seq, jpegBuffer) {
  const header = Buffer.allocUnsafe(13);
  header.writeUInt8(0x01, 0);
  header.writeUInt32BE(width >>> 0, 1);
  header.writeUInt32BE(height >>> 0, 5);
  header.writeUInt32BE(seq >>> 0, 9);
  return Buffer.concat([header, jpegBuffer]);
}

const monitors = Monitor.all();
if (monitors.length === 0) throw new Error('No display monitor detected');
let activeIdx = Math.max(0, monitors.findIndex((m) => m.isPrimary()));
const monitorMeta = monitors.map((m, index) => ({
  index,
  name: m.name() || \`Display \${index + 1}\`,
  width: m.width(),
  height: m.height(),
  x: m.x(),
  y: m.y(),
  isPrimary: m.isPrimary(),
}));

const activeMonitor = () => monitors[activeIdx] ?? monitors[0];
const input = createInputDriver(activeMonitor().width(), activeMonitor().height(), activeMonitor().x(), activeMonitor().y());
const winApi = createWinApiDriver(execFile);
const scheduleMgr = createScheduleManager(
  execFile,
  winApi,
  (state) => {
    const payload = JSON.stringify(state);
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN) c.send(payload);
    }
  },
  () => process.exit(0),
);

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(VIEWER_HTML);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 * 1024 });
let seq = 0;

const devicesMgr = createDevicesManager(
  { fs, os, execFile, spawn: spawnCaptureProcess },
  (packet) => {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 1_000_000) {
        client.send(packet, { binary: true });
      }
    }
  },
  (state) => {
    const payload = JSON.stringify(state);
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN) c.send(payload);
    }
  },
);

const audioStreamer = createSystemAudioStreamer(
  (packet) => {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 512_000) {
        client.send(packet, { binary: true });
      }
    }
  },
  (state) => {
    const payload = JSON.stringify({ type: 'audio:state', ...state });
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN) c.send(payload);
    }
  },
);

function broadcastMonitorState() {
  const payload = JSON.stringify({
    type: 'session:state',
    sessionId: 'direct-host',
    hostConnected: true,
    viewerCount: wss.clients.size,
    hostLabel: \`Direct Node.js (\${process.platform})\`,
    hostKind: 'nodejs-native',
    remoteControlCapable: true,
    audioCapable: true,
    audioEnabled: audioStreamer.isRunning(),
    monitors: monitorMeta,
    activeMonitorIndex: activeIdx,
    framesRelayed: seq,
    bytesRelayed: 0,
  });
  for (const c of wss.clients) {
    if (c.readyState === WebSocket.OPEN) c.send(payload);
  }
}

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
    audioCapable: true,
    audioEnabled: audioStreamer.isRunning(),
    monitors: monitorMeta,
    activeMonitorIndex: activeIdx,
  }));

  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(raw.toString('utf8'));
    if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
      return;
    }
    if (PIN && msg.pin && msg.pin !== PIN) return;
    if (msg.type === 'audio:toggle') {
      if (msg.enabled) audioStreamer.start(process.argv.includes('--test-tone'));
      else audioStreamer.stop();
      return;
    }
    if (msg.type === 'monitor:select' && monitors[msg.index]) {
      activeIdx = msg.index;
      const m = activeMonitor();
      input.setBounds(m.x(), m.y(), m.width(), m.height());
      broadcastMonitorState();
      return;
    }
    if (msg.type === 'host:command') {
      const result = winApi.run(msg.command);
      ws.send(JSON.stringify({ type: 'host:command-result', command: msg.command, ...result }));
      return;
    }
    if (msg.type === 'host:prank') {
      prankMgr.run(msg, (result) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'host:command-result', command: msg.action, ...result }));
        }
      });
      return;
    }
    if (msg.type === 'host:stats-request') {
      ws.send(JSON.stringify(collectHostStats()));
      return;
    }
    if (msg.type === 'host:processes-request') {
      procMgr.listProcesses((payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      });
      return;
    }
    if (msg.type === 'host:process-kill') {
      procMgr.killProcess(msg.pid, (result) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'host:command-result', command: 'win:lock', ...result }));
        }
        procMgr.listProcesses((payload) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
        });
      });
      return;
    }
    if (msg.type === 'host:devices-request') {
      devicesMgr.listDevices((payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      });
      return;
    }
    if (msg.type === 'host:webcam') {
      devicesMgr.handleWebcam(msg);
      return;
    }
    if (msg.type === 'host:schedule') {
      scheduleMgr.schedule(msg.action, msg.delaySec);
      return;
    }
    if (msg.type === 'input:pointer') input.pointer(msg);
    if (msg.type === 'input:key') input.key(msg);
  });

  ws.on('close', () => {
    if (wss.clients.size === 0) {
      if (audioStreamer.isRunning()) audioStreamer.stop();
      devicesMgr.stopWebcam(false);
    }
  });
});

let capturing = false;
setInterval(async () => {
  if (capturing || wss.clients.size === 0) return;
  capturing = true;
  try {
    const image = await activeMonitor().captureImage();
    const jpeg = await image.toJpeg();
    const packet = encodeFramePacket(image.width, image.height, ++seq, jpeg);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 1_500_000) {
        client.send(packet, { binary: true });
      }
    }
  } catch (err) {
    console.error('Capture error:', err.message);
  } finally {
    capturing = false;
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
      'Zero external native toolchains required—calls system DLLs directly via koffi FFI.',
      'Serves the Client JS viewer directly on the configured port.',
    ],
    generateCode: ({ port, fps }) => `// Direct Node.js -> Remote Browser (Pure koffi Win32 GDI + User32)
// Run on Windows: npm install ws koffi sharp && node desktop-host-win32.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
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
${SHARED_HOST_STATS_DRIVER}
${SHARED_PROCESS_DRIVER}
${SHARED_SCHEDULE_DRIVER}
${SHARED_PRANK_DRIVER}
${SHARED_DEVICES_DRIVER}
const collectHostStats = createHostStatsSampler(os);
const procMgr = createProcessManager(execFile, os);
const prankMgr = createPrankManager({ fs, path, os, execFile, spawn });
const input = createInputDriver(screenW, screenH);
const winApi = createWinApiDriver(execFile);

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
const devicesMgr = createDevicesManager(
  { fs, os, execFile, spawn },
  (packet) => {
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN && c.bufferedAmount < 1_000_000) c.send(packet, { binary: true });
    }
  },
  (state) => {
    const payload = JSON.stringify(state);
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN) c.send(payload);
    }
  },
);
const scheduleMgr = createScheduleManager(
  execFile,
  winApi,
  (state) => {
    const payload = JSON.stringify(state);
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN) c.send(payload);
    }
  },
  () => process.exit(0),
);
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
    if (msg.type === 'host:command') {
      const result = winApi.run(msg.command);
      ws.send(JSON.stringify({ type: 'host:command-result', command: msg.command, ...result }));
      return;
    }
    if (msg.type === 'host:prank') {
      prankMgr.run(msg, (result) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'host:command-result', command: msg.action, ...result }));
        }
      });
      return;
    }
    if (msg.type === 'host:stats-request') {
      ws.send(JSON.stringify(collectHostStats()));
      return;
    }
    if (msg.type === 'host:processes-request') {
      procMgr.listProcesses((payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      });
      return;
    }
    if (msg.type === 'host:process-kill') {
      procMgr.killProcess(msg.pid, (result) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'host:command-result', command: 'win:lock', ...result }));
        }
        procMgr.listProcesses((payload) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
        });
      });
      return;
    }
    if (msg.type === 'host:devices-request') {
      devicesMgr.listDevices((payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      });
      return;
    }
    if (msg.type === 'host:webcam') {
      devicesMgr.handleWebcam(msg);
      return;
    }
    if (msg.type === 'host:schedule') {
      scheduleMgr.schedule(msg.action, msg.delaySec);
      return;
    }
    if (msg.type === 'input:pointer') input.pointer(msg);
    if (msg.type === 'input:key') input.key(msg);
  });
  ws.on('close', () => {
    if (wss.clients.size === 0) devicesMgr.stopWebcam(false);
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
      'Serves the Client JS viewer directly from the host Node.js process.',
    ],
    generateCode: ({ port, fps }) => `// Direct Node.js -> Remote Browser Server (@nut-tree-fork/nut-js + sharp)
// Run: npm install ws @nut-tree-fork/nut-js sharp && node desktop-host-nut.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import { screen, mouse, keyboard, Button, Key, Point } from '@nut-tree-fork/nut-js';
import sharp from 'sharp';

const PORT = ${port};
const TARGET_FPS = ${fps};
const VIEWER_HTML = ${JSON.stringify(EMBEDDED_CLIENT_HTML)};

${SHARED_HOST_STATS_DRIVER}
${SHARED_PROCESS_DRIVER}
${SHARED_SCHEDULE_DRIVER}
${SHARED_PRANK_DRIVER}
${SHARED_DEVICES_DRIVER}
const collectHostStats = createHostStatsSampler(os);
const procMgr = createProcessManager(execFile, os);
const prankMgr = createPrankManager({ fs, path, os, execFile, spawn });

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
const devicesMgr = createDevicesManager(
  { fs, os, execFile, spawn },
  (packet) => {
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN && c.bufferedAmount < 1_000_000) c.send(packet, { binary: true });
    }
  },
  (state) => {
    const payload = JSON.stringify(state);
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN) c.send(payload);
    }
  },
);
const scheduleMgr = createScheduleManager(
  execFile,
  null,
  (state) => {
    const payload = JSON.stringify(state);
    for (const c of wss.clients) {
      if (c.readyState === WebSocket.OPEN) c.send(payload);
    }
  },
  () => process.exit(0),
);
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
    if (msg.type === 'host:stats-request') return ws.send(JSON.stringify(collectHostStats()));
    if (msg.type === 'host:processes-request') {
      return procMgr.listProcesses((payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      });
    }
    if (msg.type === 'host:process-kill') {
      return procMgr.killProcess(msg.pid, (result) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'host:command-result', command: 'win:lock', ...result }));
        }
        procMgr.listProcesses((payload) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
        });
      });
    }
    if (msg.type === 'host:devices-request') {
      return devicesMgr.listDevices((payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      });
    }
    if (msg.type === 'host:webcam') {
      return devicesMgr.handleWebcam(msg);
    }
    if (msg.type === 'host:schedule') return scheduleMgr.schedule(msg.action, msg.delaySec);
    if (msg.type === 'host:prank') {
      return prankMgr.run(msg, (result) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'host:command-result', command: msg.action, ...result }));
        }
      });
    }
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
  ws.on('close', () => {
    if (wss.clients.size === 0) devicesMgr.stopWebcam(false);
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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn as spawnCaptureProcess } from 'node:child_process';
import WebSocket from 'ws';
import { Monitor } from 'node-screenshots';
import koffi from 'koffi';

const WS_URL = ${JSON.stringify(wsUrl)};
const SESSION_ID = ${JSON.stringify(sessionId)};
const PIN = ${JSON.stringify(pin)};
const TARGET_FPS = ${fps};

${SHARED_KOFFI_INPUT_DRIVER}

${SHARED_AUDIO_CAPTURE_DRIVER}

${SHARED_HOST_STATS_DRIVER}
${SHARED_PROCESS_DRIVER}
${SHARED_SCHEDULE_DRIVER}
${SHARED_PRANK_DRIVER}
${SHARED_DEVICES_DRIVER}
const collectHostStats = createHostStatsSampler(os);
const procMgr = createProcessManager(execFile, os);
const prankMgr = createPrankManager({ fs, path, os, execFile, spawn: spawnCaptureProcess });

function encodeFramePacket(width, height, seq, jpegBuffer) {
  const header = Buffer.allocUnsafe(13);
  header.writeUInt8(0x01, 0);
  header.writeUInt32BE(width >>> 0, 1);
  header.writeUInt32BE(height >>> 0, 5);
  header.writeUInt32BE(seq >>> 0, 9);
  return Buffer.concat([header, jpegBuffer]);
}

const monitors = Monitor.all();
if (monitors.length === 0) throw new Error('No display monitor found');
let activeIdx = Math.max(0, monitors.findIndex((m) => m.isPrimary()));
const monitorMeta = monitors.map((m, index) => ({
  index,
  name: m.name() || \`Display \${index + 1}\`,
  width: m.width(),
  height: m.height(),
  x: m.x(),
  y: m.y(),
  isPrimary: m.isPrimary(),
}));

const activeMonitor = () => monitors[activeIdx] ?? monitors[0];
const input = createInputDriver(activeMonitor().width(), activeMonitor().height(), activeMonitor().x(), activeMonitor().y());
const winApi = createWinApiDriver(execFile);

function connectToBridge() {
  const ws = new WebSocket(WS_URL);
  let seq = 0;
  let timer = null;
  let capturing = false;
  let manualDisconnect = false;

  const devicesMgr = createDevicesManager(
    { fs, os, execFile, spawn: spawnCaptureProcess },
    (packet) => {
      if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 1_000_000) {
        ws.send(packet, { binary: true });
      }
    },
    (state) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(state));
      }
    },
  );

  const scheduleMgr = createScheduleManager(
    execFile,
    winApi,
    (state) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(state));
      }
    },
    () => {
      manualDisconnect = true;
      ws.close();
      setTimeout(() => process.exit(0), 250);
    },
  );

  const audioStreamer = createSystemAudioStreamer(
    (packet) => {
      if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 512_000) {
        ws.send(packet, { binary: true });
      }
    },
    (state) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'audio:state', ...state }));
      }
    },
  );

  ws.on('open', () => {
    console.log(\`Connected outbound to Bridge \${WS_URL} (session: \${SESSION_ID})\`);
    ws.send(JSON.stringify({
      type: 'session:join', sessionId: SESSION_ID, role: 'host', pin: PIN,
      hostLabel: \`Node.js Native (\${process.platform})\`, hostKind: 'nodejs-native', remoteControlCapable: true,
      audioCapable: true, audioEnabled: false,
      monitors: monitorMeta, activeMonitorIndex: activeIdx,
    }));
    timer = setInterval(async () => {
      if (capturing || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 1_500_000) return;
      capturing = true;
      try {
        const image = await activeMonitor().captureImage();
        const jpeg = await image.toJpeg();
        ws.send(encodeFramePacket(image.width, image.height, ++seq, jpeg), { binary: true });
      } catch (err) {
        console.error('Capture error:', err.message);
      } finally {
        capturing = false;
      }
    }, Math.max(16, Math.round(1000 / TARGET_FPS)));
  });

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(data.toString('utf8'));
    if (msg.type === 'audio:toggle') {
      if (msg.enabled) audioStreamer.start(process.argv.includes('--test-tone'));
      else audioStreamer.stop();
      return;
    }
    if (msg.type === 'monitor:select' && monitors[msg.index]) {
      activeIdx = msg.index;
      const m = activeMonitor();
      input.setBounds(m.x(), m.y(), m.width(), m.height());
      ws.send(JSON.stringify({
        type: 'session:capabilities',
        remoteControlCapable: true,
        audioCapable: true,
        audioEnabled: audioStreamer.isRunning(),
        monitors: monitorMeta,
        activeMonitorIndex: activeIdx,
      }));
      return;
    }
    if (msg.type === 'host:command') {
      const result = winApi.run(msg.command);
      ws.send(JSON.stringify({ type: 'host:command-result', command: msg.command, ...result }));
      return;
    }
    if (msg.type === 'host:prank') {
      prankMgr.run(msg, (result) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'host:command-result', command: msg.action, ...result }));
        }
      });
      return;
    }
    if (msg.type === 'host:stats-request') {
      ws.send(JSON.stringify(collectHostStats()));
      return;
    }
    if (msg.type === 'host:processes-request') {
      procMgr.listProcesses((payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      });
      return;
    }
    if (msg.type === 'host:process-kill') {
      procMgr.killProcess(msg.pid, (result) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'host:command-result', command: 'win:lock', ...result }));
        }
        procMgr.listProcesses((payload) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
        });
      });
      return;
    }
    if (msg.type === 'host:devices-request') {
      devicesMgr.listDevices((payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      });
      return;
    }
    if (msg.type === 'host:webcam') {
      devicesMgr.handleWebcam(msg);
      return;
    }
    if (msg.type === 'host:schedule') {
      scheduleMgr.schedule(msg.action, msg.delaySec);
      return;
    }
    if (msg.type === 'input:pointer') input.pointer(msg);
    if (msg.type === 'input:key') input.key(msg);
  });

  ws.on('close', () => {
    if (timer) clearInterval(timer);
    scheduleMgr.clearTimers();
    devicesMgr.stopWebcam(false);
    audioStreamer.stop();
    if (manualDisconnect) return;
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
    id: 'audio-only-agent',
    title: 'Audio-Only System Streamer (Web Audio PCM)',
    subtitle: 'Special zero-video Node.js build: captures OS system audio only & streams 48 kHz stereo PCM (Direct LAN or Strict-NAT Bridge)',
    installCmd: 'npm install ws',
    runCmd: 'node audio-host.mjs',
    filename: 'audio-host.mjs',
    platforms: 'Windows (WASAPI/dshow) · Linux (parec/PipeWire) · macOS (BlackHole)',
    notes: [
      'Zero screen capture or FFI dependencies — installs only ws and streams pure 0x02 48 kHz 16-bit PCM packets.',
      'Supports both Strict-NAT Outbound Bridge (default) and Direct LAN server mode (run with --direct or PORT).',
      'Pass --test-tone (or omit OS loopback driver) to verify Web Audio API playback immediately with a 48 kHz synth test signal.',
    ],
    generateCode: ({ port, wsUrl, sessionId, pin }) => `// Dedicated Audio-Only Host Streamer (Node.js -> Web Audio API)
// Zero video/screen dependencies — captures OS loopback audio and emits 0x02 PCM packets.
// Install: npm install ws
// Strict-NAT Bridge mode (default): node audio-host.mjs
// Direct LAN HTTP+WS mode:         node audio-host.mjs --direct
// Synthetic 48kHz test signal:     node audio-host.mjs --test-tone
import http from 'node:http';
import os from 'node:os';
import { spawn as spawnCaptureProcess } from 'node:child_process';
import WebSocket, { WebSocketServer } from 'ws';

const DIRECT_MODE = process.argv.includes('--direct');
const FORCE_TEST_TONE = process.argv.includes('--test-tone');
const PORT = ${port};
const WS_URL = ${JSON.stringify(wsUrl)};
const SESSION_ID = ${JSON.stringify(sessionId)};
const PIN = ${JSON.stringify(pin)};
const VIEWER_HTML = ${JSON.stringify(EMBEDDED_CLIENT_HTML)};

${SHARED_AUDIO_CAPTURE_DRIVER}

${SHARED_HOST_STATS_DRIVER}
const collectHostStats = createHostStatsSampler(os);

if (DIRECT_MODE) {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(VIEWER_HTML);
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 * 1024 });

  const audioStreamer = createSystemAudioStreamer(
    (packet) => {
      for (const c of wss.clients) {
        if (c.readyState === WebSocket.OPEN && c.bufferedAmount < 512_000) c.send(packet, { binary: true });
      }
    },
    (state) => {
      const msg = JSON.stringify({ type: 'audio:state', ...state });
      for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
    },
  );

  wss.on('connection', (ws) => {
    console.log('Audio listener connected (Direct LAN)');
    ws.send(JSON.stringify({
      type: 'session:joined',
      sessionId: 'audio-direct',
      role: 'viewer',
      peerId: 'listener-1',
      hostConnected: true,
      viewerCount: wss.clients.size,
      hostLabel: \`Audio-Only Host (\${process.platform})\`,
      hostKind: 'nodejs-native',
      remoteControlCapable: false,
      audioCapable: true,
      audioEnabled: audioStreamer.isRunning(),
      audioOnly: true,
    }));

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'ping') return ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
      if (msg.type === 'host:stats-request') return ws.send(JSON.stringify(collectHostStats()));
      if (msg.type === 'audio:toggle') {
        if (msg.enabled) audioStreamer.start(FORCE_TEST_TONE);
        else audioStreamer.stop();
      }
    });

    ws.on('close', () => {
      if (wss.clients.size === 0 && audioStreamer.isRunning()) audioStreamer.stop();
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(\`Audio-Only Direct Host listening on http://0.0.0.0:\${PORT}\`);
  });
} else {
  function connectBridge() {
    const ws = new WebSocket(WS_URL);
    const audioStreamer = createSystemAudioStreamer(
      (packet) => {
        if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 512_000) ws.send(packet, { binary: true });
      },
      (state) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'audio:state', ...state }));
      },
    );

    ws.on('open', () => {
      console.log(\`Audio-Only Host connected to bridge \${WS_URL} (session: \${SESSION_ID})\`);
      ws.send(JSON.stringify({
        type: 'session:join',
        sessionId: SESSION_ID,
        role: 'host',
        pin: PIN,
        hostLabel: \`Audio-Only Host (\${process.platform})\`,
        hostKind: 'nodejs-native',
        remoteControlCapable: false,
        audioCapable: true,
        audioEnabled: true,
        audioOnly: true,
      }));
      // Start streaming immediately so viewers hear audio as soon as they unmute Web Audio
      audioStreamer.start(FORCE_TEST_TONE);
    });

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'host:stats-request') {
        ws.send(JSON.stringify(collectHostStats()));
        return;
      }
      if (msg.type === 'audio:toggle') {
        if (msg.enabled) audioStreamer.start(FORCE_TEST_TONE);
        else audioStreamer.stop();
      }
    });

    ws.on('close', () => {
      audioStreamer.stop();
      console.log('Bridge disconnected — reconnecting in 3s...');
      setTimeout(connectBridge, 3000);
    });

    ws.on('error', (err) => console.error('Bridge error:', err.message));
  }

  connectBridge();
}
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

    // Route remote mouse/keyboard/monitor/audio/Win32/prank/telemetry/admin-task/schedule events from Viewer -> Host
    if (
      (msg.type === 'input:pointer' ||
        msg.type === 'input:key' ||
        msg.type === 'monitor:select' ||
        msg.type === 'audio:toggle' ||
        msg.type === 'host:command' ||
        msg.type === 'host:prank' ||
        msg.type === 'host:stats-request' ||
        msg.type === 'host:processes-request' ||
        msg.type === 'host:process-kill' ||
        msg.type === 'host:devices-request' ||
        msg.type === 'host:webcam' ||
        msg.type === 'host:schedule') &&
      role === 'viewer'
    ) {
      return sendJson(currentRoom.host, { ...msg, viewerId: peerId });
    }
    if (
      (msg.type === 'host:command-result' ||
        msg.type === 'audio:state' ||
        msg.type === 'host:stats' ||
        msg.type === 'host:processes' ||
        msg.type === 'host:devices' ||
        msg.type === 'host:webcam-state' ||
        msg.type === 'host:schedule-state') &&
      role === 'host'
    ) {
      for (const viewer of currentRoom.viewers.values()) sendJson(viewer, msg);
      return;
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
