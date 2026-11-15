// Strict-NAT Outbound Node.js Host Agent (Node -> Outbound WSS Bridge -> Remote Browser)
// Zero open inbound ports required on the Host PC!
// Run: npm install ws node-screenshots koffi && node agent-nat.mjs
import os from 'node:os';
import { spawn as spawnCaptureProcess } from 'node:child_process';
import WebSocket from 'ws';
import { Monitor } from 'node-screenshots';
import koffi from 'koffi';

const WS_URL = "wss://sub-co54.onrender.com/ws";
const SESSION_ID = "desk-main";
const PIN = "";
const TARGET_FPS = 24;

// --- Cross-Platform OS Native Input Driver via koffi FFI (Windows / Linux X11 / macOS) ---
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
      k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45, m: 46, '.': 47,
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
        return { ok: false, detail: `Win32 API command "${command}" requires a Windows host (current: ${process.platform})` };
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
      ? { ok: true, detail: `Rotated display to ${orientation * 90}° (${dm.dmPelsWidth}x${dm.dmPelsHeight})` }
      : { ok: false, detail: `ChangeDisplaySettingsA returned code ${res}` };
  }

  return {
    run(command) {
      if (command === 'cd:open') {
        const rc = mciSendStringA('set cdaudio door open', null, 0, null);
        return { ok: rc === 0, detail: rc === 0 ? 'CD/DVD tray opened (winmm.dll)' : `mciSendStringA returned ${rc}` };
      }
      if (command === 'cd:close') {
        const rc = mciSendStringA('set cdaudio door closed', null, 0, null);
        return { ok: rc === 0, detail: rc === 0 ? 'CD/DVD tray closed (winmm.dll)' : `mciSendStringA returned ${rc}` };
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
      return { ok: false, detail: `Unknown command: ${command}` };
    },
  };
}

// --- OS System Audio Loopback Driver (0x02 Binary 48 kHz 16-bit Stereo PCM) ---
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
      args = ['--format=s16le', `--rate=${sampleRate}`, `--channels=${channels}`, '--latency-msec=20'];
      if (deviceArg) args.push('-d', deviceArg);
      sourceLabel = 'Linux PulseAudio/PipeWire (parec)';
    } else if (process.platform === 'win32') {
      const inputDev = deviceArg || 'audio=virtual-audio-capturer';
      args = ['-loglevel', 'error', '-f', 'dshow', '-i', inputDev, '-ac', String(channels), '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'];
      sourceLabel = `Windows Loopback (${inputDev})`;
    } else if (process.platform === 'darwin') {
      const inputDev = deviceArg || ':BlackHole 2ch';
      args = ['-loglevel', 'error', '-f', 'avfoundation', '-i', inputDev, '-ac', String(channels), '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'];
      sourceLabel = `macOS CoreAudio (${inputDev})`;
    } else {
      return startTestTone(`Unsupported audio platform (${process.platform}) — synth fallback`);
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
          startTestTone(`${cmd} not found — using synth fallback (install ffmpeg/parec or set SUB_AUDIO_DEVICE)`);
        }
      });

      proc.on('exit', (code) => {
        proc = null;
        if (running && code !== 0) {
          startTestTone(`${cmd} exited (${code}) — synth fallback`);
        }
      });
    } catch {
      startTestTone(`Failed to spawn ${cmd} — synth fallback`);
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
}

// --- On-Demand Host CPU & Memory Telemetry Driver (only runs when host:stats-request arrives) ---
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
      platform: `${osMod.platform()} ${osMod.arch()}`,
      hostname: osMod.hostname(),
      ts: Date.now(),
    };
  };
}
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
  name: m.name() || `Display ${index + 1}`,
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
    console.log(`Connected outbound to Bridge ${WS_URL} (session: ${SESSION_ID})`);
    ws.send(JSON.stringify({
      type: 'session:join', sessionId: SESSION_ID, role: 'host', pin: PIN,
      hostLabel: `Node.js Native (${process.platform})`, hostKind: 'nodejs-native', remoteControlCapable: true,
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
