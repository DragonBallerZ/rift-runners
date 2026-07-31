export interface PlayerInput {
  dx: number;
  dz: number;
  yaw: number;
  fire: boolean;
}

export interface PlayerState {
  idx: number;
  x: number;
  z: number;
  yaw: number;
  health: number;
  maxHealth: number;
  down: boolean;
  revive: number;
}

export interface EnemyState {
  id: number;
  type: string;
  x: number;
  z: number;
  yaw: number;
  health: number;
  maxHealth: number;
  state: string;
}

export interface BulletState {
  id: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
  ownerIdx: number;
}

export type GamePhase = 'menu' | 'briefing' | 'playing' | 'victory' | 'defeat' | 'epilogue';

export interface WorldState {
  t: number;
  level: number;
  wave: number;
  phase: GamePhase;
  objective: string;
  players: PlayerState[];
  enemies: EnemyState[];
  bullets: BulletState[];
}

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  musicEnabled: boolean;
  sfxEnabled: boolean;
  voiceEnabled: boolean;
  shadows: boolean;
  fullscreen: boolean;
}

export interface SaveData {
  level: number;
  campaignStartedAt: number;
}

export const DEFAULT_SETTINGS: Settings = {
  master: 0.8,
  music: 0.5,
  sfx: 0.7,
  musicEnabled: true,
  sfxEnabled: true,
  voiceEnabled: true,
  shadows: true,
  fullscreen: false,
};

export interface Vec2 { x: number; z: number; }
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const distSq = (a: Vec2, b: Vec2) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;

export interface NetMessage {
  type: 'input' | 'state' | 'hello' | 'ready' | 'chat';
  data?: unknown;
}
