export interface Wave {
  count: number;
  type: 'drone' | 'sentinel' | 'corruptor';
  interval: number;
  gate: 'time' | 'clear';
}

export interface LevelData {
  id: number;
  name: string;
  objective: string;
  sky: number;
  fog: { color: number; near: number; far: number };
  spawnMarkers: [number, number][];
  waves: Wave[];
  groundSize: [number, number];
  decorations: { x: number; z: number; type: 'crate' | 'barrel' | 'rock' | 'core' | 'pylon' }[];
  walls: { x: number; z: number; w: number; d: number; h: number; color: number }[];
}

export const LEVELS: LevelData[] = [
  {
    id: 0,
    name: 'Outer Docks',
    objective: 'Clear the dock perimeter',
    sky: 0x0f1217,
    fog: { color: 0x0f1217, near: 20, far: 70 },
    spawnMarkers: [[-18, -14], [18, -14], [18, 14], [-18, 14], [0, 22]],
    waves: [
      { count: 3, type: 'drone', interval: 2, gate: 'clear' },
      { count: 5, type: 'drone', interval: 1.5, gate: 'clear' },
      { count: 4, type: 'drone', interval: 1, gate: 'clear' },
    ],
    groundSize: [48, 48],
    decorations: [
      { x: -12, z: -8, type: 'crate' }, { x: -10, z: -10, type: 'barrel' },
      { x: 14, z: 8, type: 'crate' }, { x: 16, z: 6, type: 'barrel' },
      { x: -8, z: 12, type: 'crate' }, { x: 10, z: -10, type: 'barrel' },
    ],
    walls: [
      { x: 0, z: -24, w: 48, d: 2, h: 4, color: 0x223344 },
      { x: 0, z: 24, w: 48, d: 2, h: 4, color: 0x223344 },
      { x: -24, z: 0, w: 2, d: 50, h: 4, color: 0x223344 },
      { x: 24, z: 0, w: 2, d: 50, h: 4, color: 0x223344 },
      { x: -6, z: 0, w: 4, d: 16, h: 3, color: 0x2a3b4a },
      { x: 8, z: 4, w: 4, d: 14, h: 3, color: 0x2a3b4a },
    ],
  },
  {
    id: 1,
    name: 'Reactor Shaft',
    objective: 'Stabilize the coolant cluster',
    sky: 0x120808,
    fog: { color: 0x220505, near: 18, far: 65 },
    spawnMarkers: [[-16, -16], [16, -16], [16, 16], [-16, 16], [-16, 0], [16, 0]],
    waves: [
      { count: 4, type: 'drone', interval: 1.8, gate: 'clear' },
      { count: 3, type: 'sentinel', interval: 3, gate: 'clear' },
      { count: 5, type: 'drone', interval: 1.2, gate: 'clear' },
      { count: 4, type: 'sentinel', interval: 2.5, gate: 'clear' },
    ],
    groundSize: [48, 48],
    decorations: [
      { x: 0, z: 0, type: 'pylon' }, { x: -14, z: -12, type: 'rock' },
      { x: 14, z: -12, type: 'rock' }, { x: -14, z: 12, type: 'rock' },
      { x: 14, z: 12, type: 'rock' }, { x: -4, z: 4, type: 'barrel' },
      { x: 4, z: -4, type: 'barrel' },
    ],
    walls: [
      { x: 0, z: -24, w: 48, d: 2, h: 6, color: 0x331111 },
      { x: 0, z: 24, w: 48, d: 2, h: 6, color: 0x331111 },
      { x: -24, z: 0, w: 2, d: 50, h: 6, color: 0x331111 },
      { x: 24, z: 0, w: 2, d: 50, h: 6, color: 0x331111 },
      { x: -7, z: 7, w: 6, d: 2, h: 4, color: 0x441312 },
      { x: 7, z: -7, w: 6, d: 2, h: 4, color: 0x441312 },
    ],
  },
  {
    id: 2,
    name: 'AI Cradle',
    objective: 'Defend the seed until upload completes',
    sky: 0x05050b,
    fog: { color: 0x080817, near: 16, far: 60 },
    spawnMarkers: [[-20, -20], [20, -20], [20, 20], [-20, 20], [0, -24], [0, 24], [-24, 0], [24, 0]],
    waves: [
      { count: 3, type: 'drone', interval: 2, gate: 'time' },
      { count: 3, type: 'sentinel', interval: 4, gate: 'time' },
      { count: 2, type: 'corruptor', interval: 6, gate: 'time' },
    ],
    groundSize: [56, 56],
    decorations: [
      { x: 0, z: 0, type: 'core' },
      { x: -10, z: -6, type: 'crate' }, { x: 10, z: -6, type: 'crate' },
      { x: -10, z: 6, type: 'crate' }, { x: 10, z: 6, type: 'crate' },
      { x: -4, z: -8, type: 'barrel' }, { x: 4, z: 8, type: 'barrel' },
    ],
    walls: [
      { x: 0, z: -28, w: 56, d: 2, h: 8, color: 0x11112a },
      { x: 0, z: 28, w: 56, d: 2, h: 8, color: 0x11112a },
      { x: -28, z: 0, w: 2, d: 58, h: 8, color: 0x11112a },
      { x: 28, z: 0, w: 2, d: 58, h: 8, color: 0x11112a },
      { x: -12, z: -12, w: 4, d: 4, h: 3, color: 0x222240 },
      { x: 12, z: 12, w: 4, d: 4, h: 3, color: 0x222240 },
      { x: 12, z: -12, w: 4, d: 4, h: 3, color: 0x222240 },
      { x: -12, z: 12, w: 4, d: 4, h: 3, color: 0x222240 },
    ],
  },
];
