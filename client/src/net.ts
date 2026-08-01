import Peer, { DataConnection } from 'peerjs';
import { PlayerInput, NetMessage, WorldState } from './types';

export type NetRole = 'solo' | 'host' | 'guest';

export interface NetCallbacks {
  onConnected: () => void;
  onDisconnected: () => void;
  onState: (s: WorldState) => void;
  onInput: (i: PlayerInput) => void;
  onError: (e: string) => void;
}

export class NetworkSession {
  peer?: Peer;
  conn?: DataConnection;
  role: NetRole = 'solo';
  roomCode = '';
  callbacks: NetCallbacks;
  localInput: PlayerInput = { dx: 0, dz: 0, yaw: 0, fire: false };
  open = false;

  constructor(callbacks: NetCallbacks) {
    this.callbacks = callbacks;
  }

  private genCode() {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  async host(): Promise<string> {
    this.role = 'host';
    this.roomCode = this.genCode();
    const pjsHost = (globalThis as any).__peerjsHost ?? '0.peerjs.com';
    const pjsPort = (globalThis as any).__peerjsPort ?? 443;
    const pjsPath = (globalThis as any).__peerjsPath ?? '/';
    const pjsSecure = (globalThis as any).__peerjsSecure ?? true;
    this.peer = new Peer(`rift-runners-${this.roomCode}-host`, {
      host: pjsHost,
      port: pjsPort,
      path: pjsPath,
      secure: pjsSecure,
      debug: 1,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
        ],
      },
    });
    this.peer.on('connection', (conn) => {
      if (this.conn) {
        conn.close();
        return;
      }
      this.setupConnection(conn);
    });
    this.peer.on('error', (e) => this.callbacks.onError(String(e)));
    return this.roomCode;
  }

  async join(code: string): Promise<void> {
    this.role = 'guest';
    this.roomCode = code;
    const pjsHost = (globalThis as any).__peerjsHost ?? '0.peerjs.com';
    const pjsPort = (globalThis as any).__peerjsPort ?? 443;
    const pjsPath = (globalThis as any).__peerjsPath ?? '/';
    const pjsSecure = (globalThis as any).__peerjsSecure ?? true;
    this.peer = new Peer({
      host: pjsHost,
      port: pjsPort,
      path: pjsPath,
      secure: pjsSecure,
      debug: 1,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
        ],
      },
    });
    await new Promise<void>((resolve, reject) => {
      this.peer!.on('open', () => {
        const conn = this.peer!.connect(`rift-runners-${code}-host`, { reliable: true });
        this.setupConnection(conn);
        resolve();
      });
      this.peer!.on('error', (e) => reject(String(e)));
    });
  }

  setupConnection(conn: DataConnection) {
    this.conn = conn;
    conn.on('open', () => {
      this.open = true;
      this.callbacks.onConnected();
    });
    conn.on('data', (data: unknown) => {
      const msg = data as NetMessage;
      if (msg.type === 'input' && this.role === 'host') {
        this.callbacks.onInput(msg.data as PlayerInput);
      } else if (msg.type === 'state' && this.role === 'guest') {
        this.callbacks.onState(msg.data as WorldState);
      }
    });
    conn.on('close', () => this.callbacks.onDisconnected());
    conn.on('error', (e) => this.callbacks.onError(String(e)));
  }

  sendInput(input: PlayerInput) {
    if (this.role !== 'guest' || !this.open) return;
    this.conn?.send({ type: 'input', data: input });
  }

  sendState(state: WorldState) {
    if (this.role !== 'host' || !this.open) return;
    try {
      this.conn?.send({ type: 'state', data: state });
    } catch {}
  }

  close() {
    this.open = false;
    this.conn?.close();
    this.peer?.destroy();
  }
}
