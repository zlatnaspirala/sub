import zlib from 'node:zlib';
import type { KeyInputMessage, PointerInputMessage } from '../types/protocol.ts';
import {
  AUDIO_HEADER_BYTES,
  AUDIO_PACKET_TYPE,
  FRAME_HEADER_BYTES,
  FRAME_PACKET_TYPE,
  WEBCAM_PACKET_TYPE,
} from '../types/protocol.ts';

// Precompute CRC32 table for valid PNG chunks using pure built-in Node.js
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const len = data.byteLength;
  const chunk = Buffer.allocUnsafe(12 + len);
  chunk.writeUInt32BE(len, 0);
  chunk.write(type, 4, 4, 'ascii');
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + len));
  chunk.writeUInt32BE(crc, 8 + len);
  return chunk;
}

// Compact 5x7 bitmap font for crisp server-side text rendering into Node.js RGBA buffer
const FONT_5X7: Record<string, number[]> = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 0, 4],
  ',': [0, 0, 0, 0, 0, 4, 8],
  ':': [0, 4, 0, 0, 0, 4, 0],
  '-': [0, 0, 0, 14, 0, 0, 0],
  '_': [0, 0, 0, 0, 0, 0, 31],
  '/': [1, 2, 4, 4, 8, 16, 0],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '>': [16, 8, 4, 2, 4, 8, 16],
  '=': [0, 0, 31, 0, 31, 0, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '?': [14, 17, 2, 4, 4, 0, 4],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
};

interface Stroke {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  r: number;
  g: number;
  b: number;
}

export class NodeHostEngine {
  readonly width = 800;
  readonly height = 450;
  private readonly fb: Uint8Array;
  private readonly ihdrChunk: Buffer;
  private readonly iendChunk: Buffer;
  private seq = 0;
  private audioSeq = 0;
  private audioPhase = 0;
  private audioEnabled = false;
  private dirty = true;

  // Interactive desktop state maintained in Node.js memory
  private cursorX = 400;
  private cursorY = 225;
  private winX = 48;
  private winY = 58;
  private readonly winW = 430;
  private readonly winH = 310;
  private draggingWin = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private drawingPad = false;
  private lastDrawX = 0;
  private lastDrawY = 0;
  private activeSwatch = 0;
  private readonly swatches: Array<[number, number, number]> = [
    [56, 189, 248],
    [52, 211, 153],
    [251, 191, 36],
    [248, 113, 113],
  ];
  private strokes: Stroke[] = [];
  private lines: string[] = [
    'SUB DIRECT HOST ENGINE',
    `PID: ${process.pid}  PLATFORM: ${process.platform}`,
    'TYPE ANYWHERE OR DRAG WINDOW',
    '> ',
  ];
  private clickCount = 0;

  constructor() {
    this.fb = new Uint8Array(this.width * this.height * 4);

    const ihdr = Buffer.allocUnsafe(13);
    ihdr.writeUInt32BE(this.width, 0);
    ihdr.writeUInt32BE(this.height, 4);
    ihdr.writeUInt8(8, 8); // bit depth
    ihdr.writeUInt8(6, 9); // RGBA
    ihdr.writeUInt8(0, 10);
    ihdr.writeUInt8(0, 11);
    ihdr.writeUInt8(0, 12);
    this.ihdrChunk = makePngChunk('IHDR', ihdr);
    this.iendChunk = makePngChunk('IEND', Buffer.alloc(0));
  }

  isDirty(): boolean {
    return this.dirty;
  }

  markDirty(): void {
    this.dirty = true;
  }

  setAudioEnabled(enabled: boolean): void {
    this.audioEnabled = enabled;
    this.dirty = true;
  }

  isAudioEnabled(): boolean {
    return this.audioEnabled;
  }

  handlePointer(msg: PointerInputMessage): void {
    const px = Math.round(Math.max(0, Math.min(1, msg.x)) * (this.width - 1));
    const py = Math.round(Math.max(0, Math.min(1, msg.y)) * (this.height - 1));
    this.cursorX = px;
    this.cursorY = py;

    const padX = 505;
    const padY = 58;
    const padW = 255;
    const padH = 310;

    if (msg.action === 'down') {
      this.clickCount += 1;

      // Window title bar drag check
      if (px >= this.winX && px <= this.winX + this.winW && py >= this.winY && py <= this.winY + 30) {
        this.draggingWin = true;
        this.dragOffsetX = px - this.winX;
        this.dragOffsetY = py - this.winY;
      }

      // Color swatches above right pad
      for (let i = 0; i < this.swatches.length; i++) {
        const sx = padX + i * 32;
        const sy = padY - 32;
        if (px >= sx && px <= sx + 22 && py >= sy && py <= sy + 22) {
          this.activeSwatch = i;
        }
      }

      // Clear pad button
      if (px >= padX + 140 && px <= padX + 255 && py >= padY - 32 && py <= padY - 10) {
        this.strokes = [];
      }

      // Inside drawing pad
      if (px >= padX && px <= padX + padW && py >= padY && py <= padY + padH) {
        this.drawingPad = true;
        this.lastDrawX = px;
        this.lastDrawY = py;
      }
    } else if (msg.action === 'up') {
      this.draggingWin = false;
      this.drawingPad = false;
    } else if (msg.action === 'move') {
      if (this.draggingWin) {
        this.winX = Math.max(8, Math.min(this.width - this.winW - 8, px - this.dragOffsetX));
        this.winY = Math.max(38, Math.min(this.height - this.winH - 8, py - this.dragOffsetY));
      }
      if (this.drawingPad && px >= padX && px <= padX + padW && py >= padY && py <= padY + padH) {
        const [r, g, b] = this.swatches[this.activeSwatch];
        this.strokes.push({ x1: this.lastDrawX, y1: this.lastDrawY, x2: px, y2: py, r, g, b });
        if (this.strokes.length > 900) {
          this.strokes = this.strokes.slice(-600);
        }
        this.lastDrawX = px;
        this.lastDrawY = py;
      }
    }

    this.dirty = true;
  }

  handleKey(msg: KeyInputMessage): void {
    if (msg.action !== 'down') return;
    if (msg.key === 'Enter') {
      this.lines.push('> ');
      if (this.lines.length > 15) {
        this.lines = this.lines.slice(-15);
      }
    } else if (msg.key === 'Backspace') {
      const idx = this.lines.length - 1;
      if (idx >= 0 && this.lines[idx].length > 2) {
        this.lines[idx] = this.lines[idx].slice(0, -1);
      } else if (this.lines.length > 1) {
        this.lines.pop();
      }
    } else if (msg.key.length === 1) {
      const idx = this.lines.length - 1;
      if (idx < 0) {
        this.lines.push(`> ${msg.key}`);
      } else if (this.lines[idx].length < 44) {
        this.lines[idx] += msg.key;
      }
    }
    this.dirty = true;
  }

  private fillRect(x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(this.width, (x + w) | 0);
    const y1 = Math.min(this.height, (y + h) | 0);
    for (let row = y0; row < y1; row++) {
      let off = (row * this.width + x0) * 4;
      for (let col = x0; col < x1; col++) {
        this.fb[off] = r;
        this.fb[off + 1] = g;
        this.fb[off + 2] = b;
        this.fb[off + 3] = 255;
        off += 4;
      }
    }
  }

  private drawRectBorder(x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
    this.fillRect(x, y, w, 1, r, g, b);
    this.fillRect(x, y + h - 1, w, 1, r, g, b);
    this.fillRect(x, y, 1, h, r, g, b);
    this.fillRect(x + w - 1, y, 1, h, r, g, b);
  }

  private drawLine(x1: number, y1: number, x2: number, y2: number, r: number, g: number, b: number): void {
    const steps = Math.max(1, Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)));
    for (let i = 0; i <= steps; i++) {
      const px = Math.round(x1 + ((x2 - x1) * i) / steps);
      const py = Math.round(y1 + ((y2 - y1) * i) / steps);
      this.fillRect(px - 1, py - 1, 3, 3, r, g, b);
    }
  }

  private drawText(x: number, y: number, text: string, r: number, g: number, b: number, scale = 1): void {
    const upper = text.toUpperCase();
    let cx = x;
    for (let i = 0; i < upper.length; i++) {
      const glyph = FONT_5X7[upper[i]] ?? FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        for (let col = 0; col < 5; col++) {
          if ((bits & (1 << (4 - col))) !== 0) {
            this.fillRect(cx + col * scale, y + row * scale, scale, scale, r, g, b);
          }
        }
      }
      cx += 6 * scale;
    }
  }

  private renderScene(): void {
    // Base background
    this.fillRect(0, 0, this.width, this.height, 11, 17, 32);

    // Subtle grid lines
    for (let x = 0; x < this.width; x += 40) {
      this.fillRect(x, 32, 1, this.height - 32, 20, 30, 52);
    }
    for (let y = 32; y < this.height; y += 40) {
      this.fillRect(0, y, this.width, 1, 20, 30, 52);
    }

    // Top OS bar rendered by Node.js
    this.fillRect(0, 0, this.width, 32, 22, 32, 51);
    this.drawText(14, 11, 'NODE.JS DIRECT HOST FRAMEBUFFER', 226, 232, 240);
    const timeText = new Date().toTimeString().slice(0, 8);
    this.drawText(this.width - 170, 11, `${timeText}  CLK:${this.clickCount}`, 148, 163, 184);

    // Right Panel: Paint Pad
    const padX = 505;
    const padY = 58;
    const padW = 255;
    const padH = 310;
    for (let i = 0; i < this.swatches.length; i++) {
      const [sr, sg, sb] = this.swatches[i];
      const sx = padX + i * 32;
      const sy = padY - 32;
      this.fillRect(sx, sy, 22, 22, sr, sg, sb);
      if (i === this.activeSwatch) {
        this.drawRectBorder(sx - 2, sy - 2, 26, 26, 255, 255, 255);
      }
    }
    this.fillRect(padX + 140, padY - 32, 115, 22, 51, 65, 85);
    this.drawText(padX + 162, padY - 24, 'CLEAR PAD', 241, 245, 249);

    this.fillRect(padX, padY, padW, padH, 2, 6, 23);
    this.drawRectBorder(padX, padY, padW, padH, 51, 65, 85);
    for (const st of this.strokes) {
      this.drawLine(st.x1, st.y1, st.x2, st.y2, st.r, st.g, st.b);
    }

    // Draggable Window (Node.js Terminal)
    this.fillRect(this.winX, this.winY, this.winW, this.winH, 15, 23, 42);
    this.fillRect(this.winX, this.winY, this.winW, 30, 30, 41, 59);
    this.drawRectBorder(this.winX, this.winY, this.winW, this.winH, 56, 189, 248);
    this.drawText(this.winX + 12, this.winY + 11, 'NODE.JS SHELL WINDOW (DRAG ME)', 241, 245, 249);

    const visible = this.lines.slice(-14);
    for (let i = 0; i < visible.length; i++) {
      this.drawText(this.winX + 14, this.winY + 46 + i * 17, visible[i], 148, 226, 255);
    }

    // Footer status
    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    this.drawText(14, this.height - 22, `NODE ${process.version}  RSS:${rssMb}MB  SEQ:${this.seq + 1}`, 100, 116, 139);

    // Cursor arrow
    this.fillRect(this.cursorX, this.cursorY, 10, 10, 56, 189, 248);
    this.fillRect(this.cursorX + 2, this.cursorY + 2, 6, 6, 255, 255, 255);
  }

  encodeNextPacket(): Buffer {
    this.renderScene();
    this.dirty = false;
    this.seq += 1;

    // Build PNG raw scanlines: 1 filter byte (0x00) + width * 4 bytes per row
    const stride = this.width * 4;
    const raw = Buffer.allocUnsafe((stride + 1) * this.height);
    for (let y = 0; y < this.height; y++) {
      const dstOffset = y * (stride + 1);
      raw[dstOffset] = 0;
      const srcStart = y * stride;
      Buffer.from(this.fb.buffer, srcStart, stride).copy(raw, dstOffset + 1);
    }

    const compressed = zlib.deflateSync(raw, { level: 1 });
    const idatChunk = makePngChunk('IDAT', compressed);
    const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const pngBytes = Buffer.concat([pngSig, this.ihdrChunk, idatChunk, this.iendChunk]);

    const packet = Buffer.allocUnsafe(FRAME_HEADER_BYTES + pngBytes.byteLength);
    packet.writeUInt8(FRAME_PACKET_TYPE, 0);
    packet.writeUInt32BE(this.width, 1);
    packet.writeUInt32BE(this.height, 5);
    packet.writeUInt32BE(this.seq, 9);
    pngBytes.copy(packet, FRAME_HEADER_BYTES);
    return packet;
  }

  encodeAudioPacket(sampleRate = 48000, channels = 2, durationMs = 40): Buffer {
    const frames = Math.round((sampleRate * durationMs) / 1000);
    const pcmBytes = frames * channels * 2;
    const packet = Buffer.allocUnsafe(AUDIO_HEADER_BYTES + pcmBytes);
    packet.writeUInt8(AUDIO_PACKET_TYPE, 0);
    packet.writeUInt32BE(sampleRate >>> 0, 1);
    packet.writeUInt16BE(channels, 5);
    packet.writeUInt16BE(16, 7);
    packet.writeUInt32BE(++this.audioSeq >>> 0, 9);

    const twoPi = Math.PI * 2;
    const phaseStep = twoPi / sampleRate;
    let offset = AUDIO_HEADER_BYTES;
    for (let i = 0; i < frames; i += 1) {
      const t = this.audioPhase;
      // Soft diagnostic ambient chord (220Hz + 277.18Hz + 329.63Hz) at gentle level
      const mod = 0.75 + 0.25 * Math.sin(t * 2.0);
      const sampleFloat =
        (Math.sin(t * 220) * 0.45 + Math.sin(t * 277.18) * 0.3 + Math.sin(t * 329.63) * 0.25) * 0.14 * mod;
      const s16 = Math.max(-32768, Math.min(32767, Math.round(sampleFloat * 32767)));
      for (let ch = 0; ch < channels; ch += 1) {
        packet.writeInt16LE(s16, offset);
        offset += 2;
      }
      this.audioPhase += phaseStep;
      if (this.audioPhase > 1000 * twoPi) {
        this.audioPhase -= 1000 * twoPi;
      }
    }
    return packet;
  }

  encodeWebcamPacket(camSeq: number, label = 'LOOPBACK CAM'): Buffer {
    const camW = 320;
    const camH = 240;
    const stride = camW * 4;
    const raw = Buffer.alloc(camH * (stride + 1));
    const phase = camSeq * 0.25;
    for (let y = 0; y < camH; y++) {
      const rowStart = y * (stride + 1);
      raw[rowStart] = 0;
      for (let x = 0; x < camW; x++) {
        const px = rowStart + 1 + x * 4;
        const bar = Math.floor((x / camW) * 6);
        const pulse = Math.round(35 + 25 * Math.sin(phase + y * 0.04));
        const r = bar === 1 || bar === 3 ? 32 : bar === 2 ? 12 : 8;
        const g = bar === 0 || bar === 2 || bar === 4 ? 110 + pulse : 50 + pulse;
        const b = bar >= 3 ? 185 + Math.round(pulse / 2) : 95 + pulse;
        raw[px] = Math.min(255, r);
        raw[px + 1] = Math.min(255, g);
        raw[px + 2] = Math.min(255, b);
        raw[px + 3] = 255;
      }
    }
    // Draw bright moving scanline & crosshair box
    const scanY = (camSeq * 9) % (camH - 20) + 10;
    for (let x = 16; x < camW - 16; x++) {
      const px = scanY * (stride + 1) + 1 + x * 4;
      raw[px] = 56;
      raw[px + 1] = 189;
      raw[px + 2] = 248;
      raw[px + 3] = 255;
    }
    const ihdrData = Buffer.allocUnsafe(13);
    ihdrData.writeUInt32BE(camW, 0);
    ihdrData.writeUInt32BE(camH, 4);
    ihdrData[8] = 8;
    ihdrData[9] = 6;
    ihdrData[10] = 0;
    ihdrData[11] = 0;
    ihdrData[12] = 0;
    const ihdr = makePngChunk('IHDR', ihdrData);
    const idat = makePngChunk('IDAT', zlib.deflateSync(raw, { level: 1 }));
    const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const pngBytes = Buffer.concat([pngSig, ihdr, idat, this.iendChunk]);

    const packet = Buffer.allocUnsafe(FRAME_HEADER_BYTES + pngBytes.byteLength);
    packet.writeUInt8(WEBCAM_PACKET_TYPE, 0);
    packet.writeUInt32BE(camW, 1);
    packet.writeUInt32BE(camH, 5);
    packet.writeUInt32BE(camSeq >>> 0, 9);
    pngBytes.copy(packet, FRAME_HEADER_BYTES);
    void label;
    return packet;
  }
}
