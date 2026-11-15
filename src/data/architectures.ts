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

// --- Native Windows API Driver via koffi (CD Tray, Rotate Screen, Lock, Monitor Power, Beep, Mute) ---
function createWinApiDriver() {
  if (process.platform !== 'win32') {
    return {
      run(command) {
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
      'Run this single file on the host PC — no Host browser tab needed.',
      'Open http://<host-ip>:PORT from any Remote Browser on your LAN/VPN.',
      'Supports direct ws:// connecting from sub Live Studio as well as its built-in viewer HTML.',
    ],
    generateCode: ({ port, pin, fps }) => `// Direct Node.js -> Remote Browser Host Server (Native N-API + FFI)
// 1. npm install ws node-screenshots koffi
// 2. node desktop-host.mjs
// 3. Open http://<HOST_IP>:${port} in any Remote Browser (or connect from sub Live Studio)
import http from 'node:http';
import os from 'node:os';
import { spawn as spawnCaptureProcess } from 'node:child_process';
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
const collectHostStats = createHostStatsSampler(os);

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
const winApi = createWinApiDriver();

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(VIEWER_HTML);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 * 1024 });
let seq = 0;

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
    if (msg.type === 'host:stats-request') {
      ws.send(JSON.stringify(collectHostStats()));
      return;
    }
    if (msg.type === 'input:pointer') input.pointer(msg);
    if (msg.type === 'input:key') input.key(msg);
  });

  ws.on('close', () => {
    if (wss.clients.size === 0 && audioStreamer.isRunning()) audioStreamer.stop();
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
import os from 'node:os';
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
const collectHostStats = createHostStatsSampler(os);
const input = createInputDriver(screenW, screenH);
const winApi = createWinApiDriver();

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
    if (msg.type === 'host:command') {
      const result = winApi.run(msg.command);
      ws.send(JSON.stringify({ type: 'host:command-result', command: msg.command, ...result }));
      return;
    }
    if (msg.type === 'host:stats-request') {
      ws.send(JSON.stringify(collectHostStats()));
      return;
    }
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
import os from 'node:os';
import { WebSocketServer, WebSocket } from 'ws';
import { screen, mouse, keyboard, Button, Key, Point } from '@nut-tree-fork/nut-js';
import sharp from 'sharp';

const PORT = ${port};
const TARGET_FPS = ${fps};
const VIEWER_HTML = ${JSON.stringify(EMBEDDED_CLIENT_HTML)};

${SHARED_HOST_STATS_DRIVER}
const collectHostStats = createHostStatsSampler(os);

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
    if (msg.type === 'host:stats-request') return ws.send(JSON.stringify(collectHostStats()));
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
import os from 'node:os';
import { spawn as spawnCaptureProcess } from 'node:child_process';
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
const collectHostStats = createHostStatsSampler(os);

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
const winApi = createWinApiDriver();

function connectToBridge() {
  const ws = new WebSocket(WS_URL);
  let seq = 0;
  let timer = null;
  let capturing = false;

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
    if (msg.type === 'host:stats-request') {
      ws.send(JSON.stringify(collectHostStats()));
      return;
    }
    if (msg.type === 'input:pointer') input.pointer(msg);
    if (msg.type === 'input:key') input.key(msg);
  });

  ws.on('close', () => {
    if (timer) clearInterval(timer);
    audioStreamer.stop();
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

    // Route remote mouse/keyboard/monitor/audio/Win32/telemetry command events from Viewer -> Host
    if (
      (msg.type === 'input:pointer' ||
        msg.type === 'input:key' ||
        msg.type === 'monitor:select' ||
        msg.type === 'audio:toggle' ||
        msg.type === 'host:command' ||
        msg.type === 'host:stats-request') &&
      role === 'viewer'
    ) {
      return sendJson(currentRoom.host, { ...msg, viewerId: peerId });
    }
    if ((msg.type === 'host:command-result' || msg.type === 'audio:state' || msg.type === 'host:stats') && role === 'host') {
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
