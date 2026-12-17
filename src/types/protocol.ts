export const FRAME_PACKET_TYPE = 0x01;
export const FRAME_HEADER_BYTES = 13;
export const AUDIO_PACKET_TYPE = 0x02;
export const AUDIO_HEADER_BYTES = 13;
export const WEBCAM_PACKET_TYPE = 0x03;

export type PeerRole = 'host' | 'viewer';
export type HostSourceKind = 'browser-display' | 'nodejs-native' | 'sandbox';
export type PlanTier = 'free' | 'pack' | 'pro';
export type BillingItemId = 'pro_monthly' | 'pack_10h';

export interface SessionQuotaInfo {
  planTier: PlanTier;
  source: 'direct-lan' | 'cloud-relay';
  sessionRemainingSec: number | null;
  dailyRemainingSec: number | null;
  packSecondsRemaining: number;
  packBytesRemaining: number;
  maxFps: number;
  maxViewers: number;
  lockedFeatures: string[];
  bytesUsedThisSession: number;
}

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
  | 'screen:chromatic-on'
  | 'screen:chromatic-off'
  | 'cursor:hide'
  | 'cursor:show'
  | 'win:lock'
  | 'win:monitor-off'
  | 'win:beep'
  | 'win:mute';

export type PrankActionId =
  | 'prank:desktop-file'
  | 'prank:sound'
  | 'prank:bsod'
  | 'prank:bsod-close'
  | 'prank:ww3'
  | 'prank:scary'
  | 'prank:cc0-gif'
  | 'prank:matrix'
  | 'prank:win-update'
  | 'prank:overlay-close'
  | 'prank:tts'
  | 'prank:msgbox'
  | 'prank:swap-mouse'
  | 'prank:restore-mouse'
  | 'prank:open-url';

export type PrankSoundId =
  | 'fanfare'
  | 'error'
  | 'siren'
  | 'modem'
  | 'trombone'
  | 'nuke-eas'
  | 'horror-screech'
  | 'geiger';

export interface HostPrankMessage {
  type: 'host:prank';
  action: PrankActionId;
  text?: string;
  title?: string;
  soundId?: PrankSoundId;
  preset?: string;
  gifId?: string;
  countdownSec?: number;
  delaySec?: number;
  openFile?: boolean;
  viewerId?: string;
}

export interface HostCommandMessage {
  type: 'host:command';
  command: WinApiCommandId;
  viewerId?: string;
}

export interface HostCommandResultMessage {
  type: 'host:command-result';
  command: WinApiCommandId | PrankActionId;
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

export interface RemoteProcessInfo {
  pid: number;
  name: string;
  memMb: number;
  detail?: string;
}

export interface HostProcessesRequestMessage {
  type: 'host:processes-request';
  viewerId?: string;
}

export interface HostProcessesMessage {
  type: 'host:processes';
  processes: RemoteProcessInfo[];
  totalCount: number;
  platform: string;
  ts: number;
}

export interface HostProcessKillMessage {
  type: 'host:process-kill';
  pid: number;
  name?: string;
  viewerId?: string;
}

export type RemoteDeviceKind = 'camera' | 'microphone' | 'audio-out' | 'usb' | 'disk' | 'bluetooth';

export interface RemoteDeviceInfo {
  id: string;
  name: string;
  kind: RemoteDeviceKind;
  detail?: string;
}

export interface HostDevicesRequestMessage {
  type: 'host:devices-request';
  viewerId?: string;
}

export interface HostDevicesMessage {
  type: 'host:devices';
  devices: RemoteDeviceInfo[];
  platform: string;
  ts: number;
}

export interface HostWebcamActionMessage {
  type: 'host:webcam';
  action: 'snapshot' | 'start' | 'stop';
  deviceId?: string;
  fps?: number;
  viewerId?: string;
}

export interface HostWebcamStateMessage {
  type: 'host:webcam-state';
  streaming: boolean;
  deviceId?: string;
  deviceName?: string;
  error?: string;
}

export type ScheduledMachineAction =
  | 'power:shutdown'
  | 'power:restart'
  | 'power:sleep'
  | 'win:lock'
  | 'win:monitor-off'
  | 'win:mute'
  | 'screen:rotate-0'
  | 'agent:disconnect'
  | 'power:abort';

export interface HostScheduleMessage {
  type: 'host:schedule';
  action: ScheduledMachineAction;
  delaySec: number;
  viewerId?: string;
}

export interface HostScheduleStateMessage {
  type: 'host:schedule-state';
  active: boolean;
  action: ScheduledMachineAction | null;
  remainingSec: number;
  detail: string;
}

export interface ClipboardMessage {
  type: 'clipboard:text';
  text: string;
  from?: PeerRole;
}

export interface RemoteFileEntry {
  name: string;
  path: string;
  kind: 'dir' | 'file' | 'symlink';
  size: number;
  mtimeMs: number;
}

export interface RemoteFileRoot {
  label: string;
  path: string;
}

export interface HostFilesListRequestMessage {
  type: 'host:files-list-request';
  path?: string;
  viewerId?: string;
}

export interface HostFilesListMessage {
  type: 'host:files-list';
  currentPath: string;
  parentPath: string | null;
  roots: RemoteFileRoot[];
  entries: RemoteFileEntry[];
  totalCount: number;
  truncated?: boolean;
  platform: string;
  error?: string;
  viewerId?: string;
  ts: number;
}

export interface HostFileDownloadRequestMessage {
  type: 'host:file-download-request';
  path: string;
  requestId: string;
  viewerId?: string;
}

export interface HostFileDownloadChunkMessage {
  type: 'host:file-download';
  requestId: string;
  path: string;
  fileName: string;
  mimeType: string;
  totalSize: number;
  chunkIndex: number;
  totalChunks: number;
  dataBase64: string;
  done: boolean;
  error?: string;
  viewerId?: string;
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
  authToken?: string;
  hostKey?: string;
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
  quota?: SessionQuotaInfo;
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
  quota?: SessionQuotaInfo;
}

export interface SessionQuotaMessage {
  type: 'session:quota';
  quota: SessionQuotaInfo;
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
  | HostPrankMessage
  | HostStatsRequestMessage
  | HostStatsMessage
  | HostProcessesRequestMessage
  | HostProcessesMessage
  | HostProcessKillMessage
  | HostDevicesRequestMessage
  | HostDevicesMessage
  | HostFilesListRequestMessage
  | HostFilesListMessage
  | HostFileDownloadRequestMessage
  | HostFileDownloadChunkMessage
  | HostWebcamActionMessage
  | HostWebcamStateMessage
  | HostScheduleMessage
  | HostScheduleStateMessage
  | ClipboardMessage
  | RtcOfferMessage
  | RtcAnswerMessage
  | RtcIceMessage
  | PingMessage;

export type ServerToClientMessage =
  | SessionJoinedMessage
  | SessionStateMessage
  | SessionQuotaMessage
  | SessionErrorMessage
  | PointerInputMessage
  | KeyInputMessage
  | MonitorSelectMessage
  | AudioToggleMessage
  | AudioStateMessage
  | HostCommandMessage
  | HostCommandResultMessage
  | HostPrankMessage
  | HostStatsRequestMessage
  | HostStatsMessage
  | HostProcessesRequestMessage
  | HostProcessesMessage
  | HostProcessKillMessage
  | HostDevicesRequestMessage
  | HostDevicesMessage
  | HostFilesListRequestMessage
  | HostFilesListMessage
  | HostFileDownloadRequestMessage
  | HostFileDownloadChunkMessage
  | HostWebcamActionMessage
  | HostWebcamStateMessage
  | HostScheduleMessage
  | HostScheduleStateMessage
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

export function decodeWebcamPacket(buffer: ArrayBuffer): DecodedFramePacket | null {
  if (buffer.byteLength <= FRAME_HEADER_BYTES) return null;
  const view = new DataView(buffer);
  if (view.getUint8(0) !== WEBCAM_PACKET_TYPE) return null;
  const width = view.getUint32(1, false);
  const height = view.getUint32(5, false);
  const seq = view.getUint32(9, false);
  const payload = new Uint8Array(buffer, FRAME_HEADER_BYTES);
  return { width, height, seq, payload };
}

export type AdminAuditCategory = 'relay' | 'auth' | 'billing' | 'admin' | 'system';

export interface AdminAuditEvent {
  id: string;
  ts: number;
  category: AdminAuditCategory;
  action: string;
  detail: string;
}

export interface TelemetrySample {
  ts: number;
  cpuPercent: number;
  memPercent: number;
  processRssMb: number;
  heapUsedMb: number;
  eventLoopLagMs: number;
  activeRooms: number;
  activeViewers: number;
  directClients: number;
  relayBytesPerSec: number;
  relayFramesPerSec: number;
}

export interface AdminSessionSnapshot {
  sessionId: string;
  hostConnected: boolean;
  hostLabel: string;
  hostKind: HostSourceKind;
  tier: PlanTier;
  viewerCount: number;
  maxViewers: number;
  maxFps: number;
  hasPin: boolean;
  framesRelayed: number;
  bytesRelayed: number;
  inputEventsRelayed: number;
  width: number;
  height: number;
  sessionSecondsUsed: number;
  sessionLimitSec: number | null;
  dailyRemainingSec: number | null;
  packSecondsRemaining: number;
  createdAt: number;
}

export interface AdminUserSummary {
  id: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  planTier: PlanTier;
  proActive: boolean;
  proExpiresAt: number | null;
  packSecondsRemaining: number;
  packBytesRemaining: number;
  dailySecondsUsed: number;
  dailyLimitSec: number;
  monthlyBytesUsed: number;
  ordersCount: number;
  totalSpentCents: number;
  createdAt: number;
  updatedAt: number;
}

export interface AdminOrderSummary {
  orderId: string;
  userId: string;
  userEmail: string;
  itemId: BillingItemId;
  amountCents: number;
  currency: string;
  provider: 'stripe' | 'sandbox';
  status: 'paid' | 'refunded';
  createdAt: number;
}

export type AdminUserAction =
  | 'grant_pro'
  | 'revoke_pro'
  | 'add_pack_10h'
  | 'reset_daily'
  | 'rotate_host_key'
  | 'revoke_sessions';

export interface AdminOverviewSnapshot {
  ts: number;
  server: {
    uptimeSec: number;
    nodeVersion: string;
    platform: string;
    hostname: string;
    cpuCores: number;
    cpuModel: string;
    cpuPercent: number;
    loadAvg1m: number;
    memTotalMb: number;
    memUsedMb: number;
    memPercent: number;
    processRssMb: number;
    heapUsedMb: number;
    eventLoopLagMs: number;
    storageBackend: 'mongodb' | 'standalone-file';
    dbName: string;
    stripeConfigured: boolean;
    turnConfigured: boolean;
    mailtrapConfigured: boolean;
    mailtrapMode: 'live' | 'sandbox' | 'disabled';
    envPasscodeActive: boolean;
  };
  relay: {
    activeRooms: number;
    totalRelayViewers: number;
    directClients: number;
    directAudioEnabled: boolean;
    totalBytesRelayed: number;
    totalFramesRelayed: number;
    totalInputEventsRelayed: number;
    sessions: AdminSessionSnapshot[];
  };
  accounts: {
    totalUsers: number;
    proUsers: number;
    packUsers: number;
    freeUsers: number;
    totalOrders: number;
    totalRevenueCents: number;
    totalMonthlyBytesUsed: number;
    users: AdminUserSummary[];
    recentOrders: AdminOrderSummary[];
  };
  telemetry: TelemetrySample[];
  auditLog: AdminAuditEvent[];
}

