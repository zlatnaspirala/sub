export interface SubOptions {
  wsUrl?: string;
  sessionId?: string;
  pin?: string;
  targetFps?: number;
  fps?: number;
  autoConnect?: boolean;
  autoReconnect?: boolean;
}

export interface SubStatus {
  connected: boolean;
  wsUrl: string;
  sessionId: string;
  targetFps: number;
  monitors: number;
  activeMonitorIndex: number;
}

export declare const DEFAULT_WS_URL = 'wss://sub-co54.onrender.com/ws';
export declare const DEFAULT_SESSION_ID = 'desk-main';
export declare const DEFAULT_PIN = '';
export declare const DEFAULT_TARGET_FPS = 24;

export declare class Sub {
  wsUrl: string;
  sessionId: string;
  pin: string;
  targetFps: number;

  constructor(
    wsUrl?: string | SubOptions,
    sessionId?: string,
    pin?: string,
    targetFps?: number,
  );

  connect(): this;
  disconnect(): void;
  stop(): void;
  isConnected(): boolean;
  getStatus(): SubStatus;
}

export default Sub;
