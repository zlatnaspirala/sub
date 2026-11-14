export const FRAME_PACKET_TYPE = 0x01;
export const FRAME_HEADER_BYTES = 13;
export const AUDIO_PACKET_TYPE = 0x02;
export const AUDIO_HEADER_BYTES = 13;

export type PeerRole = 'host' | 'viewer';
export type HostSourceKind = 'browser-display' | 'nodejs-native' | 'sandbox';

export interface MonitorInfo {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  isPrimary: boolean;
}

export interface SessionSummary {
  sessionId: string;
  hostConnected: boolean;
  hostLabel: string;
  hostKind: HostSourceKind;
  remoteControlCapable: boolean;
  audioCapable?: boolean;
  audioEnabled?: boolean;
  audioOnly?: boolean;
  monitors?: MonitorInfo[];
  activeMonitorIndex?: number;
  viewerCount: number;
  hasPin: boolean;
  framesRelayed: number;
  bytesRelayed: number;
  inputEventsRelayed: number;
  width: number;
  height: number;
  createdAt: number;
}

export interface PointerInputMessage {
  type: 'input:pointer';
  action: 'move' | 'down' | 'up' | 'wheel';
  x: number;
  y: number;
  button?: number;
  deltaX?: number;
  deltaY?: number;
  viewerId?: string;
}

export interface KeyInputMessage {
  type: 'input:key';
  action: 'down' | 'up';
  key: string;
  code: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  viewerId?: string;
}

export interface MonitorSelectMessage {
  type: 'monitor:select';
  index: number;
  viewerId?: string;
}

export interface AudioToggleMessage {
  type: 'audio:toggle';
  enabled: boolean;
  viewerId?: string;
}

export interface AudioStateMessage {
  type: 'audio:state';
  streaming: boolean;
  sampleRate?: number;
  channels?: number;
  bitsPerSample?: number;
  sourceLabel?: string;
  error?: string;
}

export type WinApiCommandId =
  | 'cd:open'
  | 'cd:close'
  | 'screen:rotate-0'
  | 'screen:rotate-90'
  | 'screen:rotate-180'
  | 'screen:rotate-270'
  | 'win:lock'
  | 'win:monitor-off'
  | 'win:beep'
  | 'win:mute';

export interface HostCommandMessage {
  type: 'host:command';
  command: WinApiCommandId;
  viewerId?: string;
}

export interface HostCommandResultMessage {
  type: 'host:command-result';
  command: WinApiCommandId;
  ok: boolean;
  detail: string;
}

export interface HostStatsRequestMessage {
  type: 'host:stats-request';
  viewerId?: string;
}

export interface HostStatsMessage {
  type: 'host:stats';
  cpuPercent: number;
  loadAvg1m: number;
  cpuCores: number;
  cpuModel: string;
  memTotalMb: number;
  memUsedMb: number;
  memPercent: number;
  processRssMb: number;
  uptimeSec: number;
  platform: string;
  hostname: string;
  ts: number;
}

export interface ClipboardMessage {
  type: 'clipboard:text';
  text: string;
  from?: PeerRole;
}

export interface PingMessage {
  type: 'ping';
  ts: number;
}

export interface PongMessage {
  type: 'pong';
  ts: number;
  serverTs: number;
}

export interface JoinSessionMessage {
  type: 'session:join';
  sessionId: string;
  role: PeerRole;
  pin?: string;
  hostLabel?: string;
  hostKind?: HostSourceKind;
  remoteControlCapable?: boolean;
  audioCapable?: boolean;
  audioEnabled?: boolean;
  audioOnly?: boolean;
  monitors?: MonitorInfo[];
  activeMonitorIndex?: number;
}

export interface HostCapabilitiesMessage {
  type: 'session:capabilities';
  remoteControlCapable: boolean;
  hostLabel?: string;
  audioCapable?: boolean;
  audioEnabled?: boolean;
  audioOnly?: boolean;
  monitors?: MonitorInfo[];
  activeMonitorIndex?: number;
}

export interface SessionJoinedMessage {
  type: 'session:joined';
  sessionId: string;
  role: PeerRole;
  peerId: string;
  hostConnected: boolean;
  viewerCount: number;
  hostLabel: string;
  hostKind: HostSourceKind;
  remoteControlCapable: boolean;
  audioCapable?: boolean;
  audioEnabled?: boolean;
  audioOnly?: boolean;
  monitors?: MonitorInfo[];
  activeMonitorIndex?: number;
}

export interface SessionStateMessage {
  type: 'session:state';
  sessionId: string;
  hostConnected: boolean;
  viewerCount: number;
  hostLabel: string;
  hostKind: HostSourceKind;
  remoteControlCapable: boolean;
  audioCapable?: boolean;
  audioEnabled?: boolean;
  audioOnly?: boolean;
  monitors?: MonitorInfo[];
  activeMonitorIndex?: number;
  framesRelayed: number;
  bytesRelayed: number;
}

export interface RtcOfferMessage {
  type: 'rtc:offer';
  sdp: string;
  toPeerId?: string;
  fromPeerId?: string;
}

export interface RtcAnswerMessage {
  type: 'rtc:answer';
  sdp: string;
  toPeerId: string;
  fromPeerId?: string;
}

export interface RtcIceMessage {
  type: 'rtc:ice';
  candidate: unknown;
  toPeerId?: string;
  fromPeerId?: string;
}

export interface SessionErrorMessage {
  type: 'session:error';
  code: string;
  message: string;
}

export type ClientToServerMessage =
  | JoinSessionMessage
  | HostCapabilitiesMessage
  | PointerInputMessage
  | KeyInputMessage
  | MonitorSelectMessage
  | AudioToggleMessage
  | AudioStateMessage
  | HostCommandMessage
  | HostCommandResultMessage
  | HostStatsRequestMessage
  | HostStatsMessage
  | ClipboardMessage
  | RtcOfferMessage
  | RtcAnswerMessage
  | RtcIceMessage
  | PingMessage;

export type ServerToClientMessage =
  | SessionJoinedMessage
  | SessionStateMessage
  | SessionErrorMessage
  | PointerInputMessage
  | KeyInputMessage
  | MonitorSelectMessage
  | AudioToggleMessage
  | AudioStateMessage
  | HostCommandMessage
  | HostCommandResultMessage
  | HostStatsRequestMessage
  | HostStatsMessage
  | ClipboardMessage
  | RtcOfferMessage
  | RtcAnswerMessage
  | RtcIceMessage
  | PongMessage;

export function encodeFramePacket(
  width: number,
  height: number,
  seq: number,
  payload: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const packet = new Uint8Array(FRAME_HEADER_BYTES + payload.byteLength);
  const view = new DataView(packet.buffer);
  view.setUint8(0, FRAME_PACKET_TYPE);
  view.setUint32(1, width >>> 0, false);
  view.setUint32(5, height >>> 0, false);
  view.setUint32(9, seq >>> 0, false);
  packet.set(payload, FRAME_HEADER_BYTES);
  return packet;
}

export interface DecodedFramePacket {
  width: number;
  height: number;
  seq: number;
  payload: Uint8Array;
}

export function decodeFramePacket(buffer: ArrayBuffer): DecodedFramePacket | null {
  if (buffer.byteLength <= FRAME_HEADER_BYTES) return null;
  const view = new DataView(buffer);
  const packetType = view.getUint8(0);
  if (packetType !== FRAME_PACKET_TYPE) return null;
  const width = view.getUint32(1, false);
  const height = view.getUint32(5, false);
  const seq = view.getUint32(9, false);
  const payload = new Uint8Array(buffer, FRAME_HEADER_BYTES);
  return { width, height, seq, payload };
}

export function encodeAudioPacket(
  sampleRate: number,
  channels: number,
  bitsPerSample: number,
  seq: number,
  pcmBytes: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const packet = new Uint8Array(AUDIO_HEADER_BYTES + pcmBytes.byteLength);
  const view = new DataView(packet.buffer);
  view.setUint8(0, AUDIO_PACKET_TYPE);
  view.setUint32(1, sampleRate >>> 0, false);
  view.setUint16(5, channels & 0xffff, false);
  view.setUint16(7, bitsPerSample & 0xffff, false);
  view.setUint32(9, seq >>> 0, false);
  packet.set(pcmBytes, AUDIO_HEADER_BYTES);
  return packet;
}

export interface DecodedAudioPacket {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  seq: number;
  payload: Uint8Array;
}

export function decodeAudioPacket(buffer: ArrayBuffer): DecodedAudioPacket | null {
  if (buffer.byteLength <= AUDIO_HEADER_BYTES) return null;
  const view = new DataView(buffer);
  const packetType = view.getUint8(0);
  if (packetType !== AUDIO_PACKET_TYPE) return null;
  const sampleRate = view.getUint32(1, false);
  const channels = view.getUint16(5, false);
  const bitsPerSample = view.getUint16(7, false);
  const seq = view.getUint32(9, false);
  const payload = new Uint8Array(buffer, AUDIO_HEADER_BYTES);
  return { sampleRate, channels, bitsPerSample, seq, payload };
}
