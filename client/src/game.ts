import * as THREE from 'three';
import { WorldState, PlayerState, EnemyState, BulletState, PlayerInput, GamePhase, Vec2, clamp, distSq } from './types';
import { Input } from './input';
import { LEVELS, LevelData } from './levels';
import { AudioManager } from './audio';
import { ModelCache, tint, addShadow } from './models';

const TICK_RATE = 30;
const TICK_DT = 1 / TICK_RATE;
const PLAYER_SPEED = 8;
const PLAYER_HEALTH = 100;
const DOWN_TIME = 8;
const REVIVE_RANGE = 2.5;
const REVIVE_TIME = 2;
const BULLET_SPEED = 22;
const BULLET_LIFE = 1.2;
const FIRE_COOLDOWN = 0.18;
const ENEMY_SPEED: Record<string, number> = { drone: 4.5, sentinel: 3.4, corruptor: 2.8 };
const ENEMY_HEALTH: Record<string, number> = { drone: 28, sentinel: 70, corruptor: 120 };
const ENEMY_DAMAGE: Record<string, number> = { drone: 7, sentinel: 12, corruptor: 18 };
const ENEMY_ATTACK_RANGE = 2.3;
const ENEMY_ATTACK_CD = 0.9;

export interface EntityRenderers {
  players: THREE.Group[];
  enemies: Map<number, THREE.Group>;
  bullets: Map<number, THREE.Object3D>;
}

export class Game {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  input: Input;
  audio: AudioManager;

  role: 'solo' | 'host' | 'guest' = 'solo';
  localIdx = 0;
  state!: WorldState;
  level?: LevelData;
  levelRoot = new THREE.Group();
  players: PlayerState[] = [];
  enemies: EnemyState[] = [];
  bullets: BulletState[] = [];
  enemyNextId = 1;
  bulletNextId = 1;
  phaseTimer = 0;
  waveIndex = -1;
  waveTimer = 0;
  spawnQueue: { type: string; delay: number }[] = [];
  objectiveTimer = 0;

  localInput: PlayerInput = { dx: 0, dz: 0, yaw: 0, fire: false };
  remoteInput: PlayerInput = { dx: 0, dz: 0, yaw: 0, fire: false };
  testInput?: PlayerInput;

  raf = 0;
  lastTime = 0;
  accum = 0;
  paused = false;
  onStateChange?: (s: WorldState) => void;
  onPhaseEnd?: (phase: GamePhase, next: GamePhase) => void;
  onLog?: (msg: string) => void;

  renderers: EntityRenderers = { players: [], enemies: new Map(), bullets: new Map() };
  effects: THREE.Mesh[] = [];

  private fireCd: number[] = [0, 0];

  models?: ModelCache;

  private shake = 0;
  private muzzleFlash: { light: THREE.PointLight; obj: THREE.Object3D; t: number; playerIdx: number }[] = [];
  private cameraBase = new THREE.Vector3(0, 26, 28);
  private firstRunOverlay?: HTMLDivElement;
  cameraLocked = false; // dev hook for Playwright screenshots

  private reviveBars = new Map<number, THREE.Group>();
  private downLights = new Map<number, THREE.PointLight>();

  constructor(canvas: HTMLCanvasElement, audio: AudioManager, models?: ModelCache) {
    this.audio = audio;
    this.models = models;
    this.input = new Input(canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 200);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.resize();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.state = this.makeState(0, 'menu');
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  makeState(level: number, phase: GamePhase): WorldState {
    return {
      t: 0,
      level,
      wave: 0,
      phase,
      objective: 'Prepare',
      players: [],
      enemies: [],
      bullets: [],
    };
  }

  startCampaign(role: 'solo' | 'host' | 'guest', localIdx = 0, level = 0) {
    this.role = role;
    this.localIdx = localIdx;
    this.loadLevel(level, role !== 'guest' ? 'briefing' : 'playing');
    if (level === 0 && role !== 'guest') this.showFirstRunOverlay();
    this.lastTime = performance.now() / 1000;
    this.accum = 0;
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  showFirstRunOverlay() {
    if (this.firstRunOverlay) this.firstRunOverlay.remove();
    const el = document.createElement('div');
    el.id = 'first-run-controls';
    el.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:rgba(5,8,12,0.85);border:1px solid #3a6a8a;padding:1.5rem 2rem;border-radius:0.5rem;color:#fff;font-family:sans-serif;z-index:60;text-align:center;pointer-events:none;transition:opacity 0.5s;';
    el.innerHTML = `
      <div style="font-size:1.3rem;margin-bottom:0.8rem;letter-spacing:0.05em;">CONTROLS</div>
      <div style="font-size:1rem;line-height:1.8;">
        <span style="color:#8fe0ff;">WASD / Arrows</span> — Move<br>
        <span style="color:#8fe0ff;">Mouse</span> — Aim<br>
        <span style="color:#8fe0ff;">Click / Space</span> — Fire<br>
        <span style="color:#8fe0ff;">Esc</span> — Pause<br>
        <span style="color:#ffaa00;">Objective:</span> Eliminate all enemies / survive<br>
        <span style="color:#44ff88;">Co-op:</span> Walk to a downed ally to revive
      </div>
      <div style="margin-top:0.8rem;font-size:0.8rem;opacity:0.6;">Move or fire to dismiss</div>
    `;
    document.body.appendChild(el);
    this.firstRunOverlay = el;

    const dismiss = () => {
      if (this.firstRunOverlay) {
        this.firstRunOverlay.style.opacity = '0';
        setTimeout(() => { this.firstRunOverlay?.remove(); this.firstRunOverlay = undefined; }, 500);
      }
    };
    this.firstRunDismiss = dismiss;
    setTimeout(dismiss, 6000);
  }

  private firstRunDismiss?: () => void;

  dismissFirstRunOverlay() {
    if (this.firstRunDismiss) this.firstRunDismiss();
  }

  loadLevel(index: number, phase: GamePhase = 'briefing') {
    this.level = LEVELS[index];
    this.state = this.makeState(index, phase);
    this.players = [
      { idx: 0, x: -2, z: 0, yaw: 0, health: PLAYER_HEALTH, maxHealth: PLAYER_HEALTH, down: false, revive: 0 },
      { idx: 1, x: 2, z: 0, yaw: 0, health: PLAYER_HEALTH, maxHealth: PLAYER_HEALTH, down: false, revive: 0 },
    ];
    this.enemies = [];
    this.bullets = [];
    this.enemyNextId = 1;
    this.bulletNextId = 1;
    this.waveIndex = -1;
    this.waveTimer = 0;
    this.spawnQueue = [];
    this.objectiveTimer = this.level.objective.includes('90 seconds') ? 90 : 0;
    this.fireCd = [0, 0];
    this.shake = 0;
    this.muzzleFlash = [];

    this.scene.clear();
    this.scene.add(new THREE.AmbientLight(0x404850, 1.3));

    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(12, 22, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -30;
    sun.shadow.camera.right = 30;
    sun.shadow.camera.top = 30;
    sun.shadow.camera.bottom = -30;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0x80aaff, 0.5);
    fill.position.set(-12, 8, -12);
    this.scene.add(fill);

    this.scene.background = new THREE.Color(this.level.sky);
    this.scene.fog = new THREE.Fog(this.level.fog.color, this.level.fog.near, this.level.fog.far);

    this.levelRoot = this.createLevel(this.level);
    this.scene.add(this.levelRoot);

    this.renderers.players = [];
    for (let i = 0; i < 2; i++) {
      const g = this.createCharacterMesh(i);
      this.scene.add(g);
      this.renderers.players.push(g);
    }
    this.renderers.enemies.clear();
    this.renderers.bullets.clear();

    this.camera.position.set(0, 26, 28);
    this.camera.lookAt(0, 0, 0);
  }

  createLevel(level: LevelData): THREE.Group {
    const root = new THREE.Group();

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(level.groundSize[0], level.groundSize[1], 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x151a20, roughness: 0.85, metalness: 0.3 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    root.add(ground);

    const grid = new THREE.GridHelper(Math.max(level.groundSize[0], level.groundSize[1]) + 2, 28, 0x334050, 0x20262e);
    grid.position.y = 0.03;
    root.add(grid);

    for (const w of level.walls) {
      const makeFallbackWall = () => {
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(w.w, w.h, w.d),
          new THREE.MeshStandardMaterial({ color: w.color, roughness: 0.5, metalness: 0.5 })
        );
        m.position.set(w.x, w.h / 2, w.z);
        return m;
      };
      let m: THREE.Object3D;
      if (this.models?.has('wall')) {
        const clone = this.models.fit('wall', w.w, w.h, w.d);
        if (clone) {
          clone.position.set(w.x, 0, w.z);
          m = clone;
        } else {
          m = makeFallbackWall();
        }
      } else {
        m = makeFallbackWall();
      }
      m.castShadow = true;
      m.receiveShadow = true;
      m.name = 'wall';
      root.add(m);
    }

    for (const d of level.decorations) {
      const m = this.createProp(d.type);
      m.position.set(d.x, 0, d.z);
      root.add(m);
    }

    return root;
  }

  createProp(type: string): THREE.Group {
    const g = new THREE.Group();
    g.name = `prop-${type}`;
    if (type === 'crate' && this.models?.has('crate')) {
      const m = this.models.fit('crate', 1.4, 1.4, 1.4, true);
      if (m) { g.add(m); return g; }
    } else if (type === 'barrel' && this.models?.has('barrel')) {
      const m = this.models.fit('barrel', undefined, 1.6, undefined, true);
      if (m) { g.add(m); return g; }
    } else if (type === 'rock' && this.models?.has('rock')) {
      const s = 1.2 + Math.random() * 0.6;
      const m = this.models.fit('rock', s, s, s, true);
      if (m) { g.add(m); return g; }
    } else if (type === 'pylon' && this.models?.has('gate')) {
      const m = this.models.fit('gate', 1.0, 6, 1.0, false);
      if (m) {
        tint(m, 0x8a2b2b, 0x331010);
        g.add(m);
        return g;
      }
    } else if (type === 'core' && this.models?.has('meteor')) {
      const m = this.models.fit('meteor', 2.4, 2.4, 2.4, true);
      if (m) {
        m.position.y = 2.2;
        tint(m, 0x44aaff, 0x114488);
        g.add(m);
      }
    }

    if (type === 'crate') {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 1.4, 1.4),
        new THREE.MeshStandardMaterial({ color: 0x6e5b3a, roughness: 0.7, metalness: 0.2 })
      );
      m.position.y = 0.7;
      m.castShadow = true;
      g.add(m);
    } else if (type === 'barrel') {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(0.5, 0.5, 1.6, 16),
        new THREE.MeshStandardMaterial({ color: 0x445566, roughness: 0.4, metalness: 0.7 })
      );
      m.position.y = 0.8;
      m.castShadow = true;
      g.add(m);
    } else if (type === 'rock') {
      const m = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1.2 + Math.random() * 0.6, 0),
        new THREE.MeshStandardMaterial({ color: 0x2f3238, roughness: 0.95, metalness: 0 })
      );
      m.position.y = 0.8;
      m.castShadow = true;
      g.add(m);
    } else if (type === 'pylon') {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(0.7, 1, 6, 8),
        new THREE.MeshStandardMaterial({ color: 0x8a2b2b, emissive: 0x331010, roughness: 0.4, metalness: 0.6 })
      );
      m.position.y = 3;
      m.castShadow = true;
      g.add(m);
    } else if (type === 'core') {
      const m = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1.6, 1),
        new THREE.MeshStandardMaterial({ color: 0x44aaff, emissive: 0x114488, roughness: 0.2, metalness: 0.9 })
      );
      m.position.y = 2.2;
      g.add(m);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(2.2, 0.08, 8, 32),
        new THREE.MeshBasicMaterial({ color: 0x66ccff })
      );
      ring.position.y = 2.2;
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
      const ring2 = ring.clone();
      ring2.rotation.x = Math.PI / 2;
      ring2.rotation.y = 0.5;
      g.add(ring2);
      (m.userData.animate = (mesh: THREE.Object3D, t: number) => {
        mesh.rotation.y = t * 0.5;
        ring.rotation.x = Math.PI / 2;
      });
    }
    return g;
  }

  createCharacterMesh(idx: number): THREE.Group {
    const g = new THREE.Group();
    g.name = 'player';
    const bodyColor = idx === 0 ? 0x2e7d7d : 0x9a3b6e;
    addShadow(g, 0.55);

    const modelName = idx === 0 ? 'player0' : 'player1';
    if (this.models?.has(modelName)) {
      const body = this.models.fit(modelName, undefined, 1.7, undefined, true);
      if (body) {
        tint(body, bodyColor);
        g.add(body);
      }
    } else {
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.45, 0.7, 4, 8),
        new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.4, metalness: 0.5 })
      );
      body.position.y = 0.8;
      body.castShadow = true;
      g.add(body);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.33, 16, 16),
        new THREE.MeshStandardMaterial({ color: 0xd8c8b8, roughness: 0.5 })
      );
      head.position.y = 1.55;
      head.castShadow = true;
      g.add(head);

      const visor = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.12, 0.2),
        new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2, metalness: 0.9 })
      );
      visor.position.set(0, 1.56, 0.22);
      g.add(visor);
    }

    const gun = new THREE.Group();
    gun.name = 'gun';
    if (this.models?.has('blaster')) {
      const w = this.models.fit('blaster', 0.5, undefined, undefined, true);
      if (w) {
        w.position.set(0.15, 0, 0);
        w.rotation.y = Math.PI / 2;
        gun.add(w);
      }
    } else {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.25, 0.9),
        new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.3, metalness: 0.8 })
      );
      gun.add(m);
    }
    g.add(gun);

    return g;
  }

  createEnemyMesh(type: string): THREE.Group {
    const g = new THREE.Group();
    addShadow(g, 0.5);

    const enemyMap: Record<string, [string, number, number | undefined]> = {
      drone: ['enemy-drone', 0xb8422a, 0x2a0a00],
      sentinel: ['enemy-sentinel', 0x8899aa, 0x0a1525],
      corruptor: ['enemy-corruptor', 0x7a4cbd, 0x220a44],
    };
    const [modelName, color, emissive] = enemyMap[type] || enemyMap.corruptor;

    if (this.models?.has(modelName)) {
      const body = this.models.fit(modelName, undefined, 1.65, undefined, true);
      if (body) {
        tint(body, color, emissive);
        g.add(body);
      }
    } else if (type === 'drone') {
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.55, 16, 16),
        new THREE.MeshStandardMaterial({ color: 0xe06c44, emissive: 0x2a0800, roughness: 0.4, metalness: 0.5 })
      );
      body.position.y = 0.8;
      body.castShadow = true;
      g.add(body);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 12), new THREE.MeshBasicMaterial({ color: 0xff3300 }));
      eye.position.set(0, 0.95, 0.42);
      g.add(eye);
    } else if (type === 'sentinel') {
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.55, 1.6, 8),
        new THREE.MeshStandardMaterial({ color: 0x718095, emissive: 0x0a1525, roughness: 0.35, metalness: 0.7 })
      );
      body.position.y = 0.8;
      body.castShadow = true;
      g.add(body);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.15), new THREE.MeshBasicMaterial({ color: 0xffaa00 }));
      panel.position.set(0, 1.05, 0.45);
      g.add(panel);
    } else {
      const body = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.9, 0),
        new THREE.MeshStandardMaterial({ color: 0x6b3fa0, emissive: 0x220a44, roughness: 0.3, metalness: 0.6 })
      );
      body.position.y = 0.9;
      body.castShadow = true;
      g.add(body);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), new THREE.MeshBasicMaterial({ color: 0xcc66ff }));
      eye.position.set(0, 1.1, 0.55);
      g.add(eye);
    }
    return g;
  }

  createBulletMesh(ownerIdx: number): THREE.Object3D {
    const colors = [0x66ffff, 0xff88dd];
    if (this.models?.has('bullet')) {
      const m = this.models.fit('bullet', 0.18, 0.18, 0.9, false);
      if (m) {
        m.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (mesh.isMesh && mesh.material) {
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of materials) {
              if ('color' in mat && 'emissive' in mat) {
                (mat as THREE.MeshStandardMaterial).color.setHex(colors[ownerIdx]);
                (mat as THREE.MeshStandardMaterial).emissive.setHex(colors[ownerIdx]);
                (mat as THREE.MeshStandardMaterial).emissiveIntensity = 1.8;
              }
            }
          }
        });
        return m;
      }
    }
    const m = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.12, 0.8, 4, 8),
      new THREE.MeshBasicMaterial({ color: colors[ownerIdx] })
    );
    m.rotation.x = Math.PI / 2;
    return m;
  }

  setRemoteInput(input: PlayerInput) {
    this.remoteInput = input;
  }

  loop(nowMs: number) {
    const now = nowMs / 1000;
    let dt = Math.min(now - this.lastTime, 0.15);
    this.lastTime = now;

    if (this.paused) {
      this.render(dt);
      this.raf = requestAnimationFrame((t) => this.loop(t));
      return;
    }

    this.input.update();
    this.localInput = this.testInput ? { ...this.testInput } : this.input.sample();

    if (this.firstRunOverlay && (Math.abs(this.localInput.dx) > 0 || Math.abs(this.localInput.dz) > 0 || this.localInput.fire)) {
      this.dismissFirstRunOverlay();
    }

    if (this.role !== 'guest') {
      this.accum += dt;
      while (this.accum >= TICK_DT) {
        this.tick(TICK_DT);
        this.accum -= TICK_DT;
      }
    }

    this.render(dt);
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  tick(dt: number) {
    this.state.t += dt;

    const inputs = [this.localInput, this.remoteInput];
    const hostIdx = this.role === 'host' ? this.localIdx : 0;
    const p0Input = inputs[hostIdx];
    const p1Input = inputs[1 - hostIdx];
    const orderedInputs = hostIdx === 0 ? [p0Input, p1Input] : [p1Input, p0Input];

    for (let i = 0; i < this.players.length; i++) {
      this.updatePlayer(i, orderedInputs[i], dt);
    }

    if (this.state.phase === 'briefing') {
      this.phaseTimer += dt;
    } else if (this.state.phase === 'playing') {
      this.updateWave(dt);
      this.updateEnemies(dt);
      this.updateBullets(dt);
      if (this.level!.objective.includes('90 seconds')) {
        this.objectiveTimer -= dt;
        if (this.objectiveTimer <= 0) this.setPhase('victory');
      } else {
        const alive = this.enemies.length;
        const doneAllWaves = this.waveIndex >= this.level!.waves.length - 1;
        if (alive === 0 && doneAllWaves && this.spawnQueue.length === 0) this.setPhase('victory');
      }
      if (this.players.every((p) => p.down)) this.setPhase('defeat');
    } else if (this.state.phase === 'victory' || this.state.phase === 'defeat') {
      this.phaseTimer += dt;
    } else if (this.state.phase === 'epilogue') {
      this.phaseTimer += dt;
    }

    this.state.players = this.players.map((p) => ({ ...p }));
    this.state.enemies = this.enemies.map((e) => ({ ...e }));
    this.state.bullets = this.bullets.map((b) => ({ ...b }));
    this.state.objective = this.objectiveString();
    if (this.onStateChange) this.onStateChange(this.state);
  }

  objectiveString(): string {
    if (!this.level) return 'Prepare';
    if (this.level.objective.includes('90 seconds')) {
      return `${this.level.objective} (${Math.max(0, this.objectiveTimer).toFixed(1)}s)`;
    }
    return `${this.level.objective} (${this.enemies.length} left, wave ${this.waveIndex + 1}/${this.level.waves.length})`;
  }

  updatePlayer(i: number, input: PlayerInput, dt: number) {
    const p = this.players[i];
    if (p.down) {
      p.revive += dt;
      if (p.revive >= DOWN_TIME) {
        p.down = false;
        p.health = PLAYER_HEALTH / 2;
        p.revive = 0;
        this.spawnEffect(p.x, 0.2, p.z, 0x44ff88);
      }
      return;
    }

    if ((p as any).knockX || (p as any).knockZ) {
      const kx = (p as any).knockX as number;
      const kz = (p as any).knockZ as number;
      const tx = p.x + kx * dt;
      const tz = p.z + kz * dt;
      if (this.canMove(tx, tz)) { p.x = tx; p.z = tz; }
      (p as any).knockX *= 0.80;
      (p as any).knockZ *= 0.80;
      if (Math.abs((p as any).knockX) < 0.3) (p as any).knockX = 0;
      if (Math.abs((p as any).knockZ) < 0.3) (p as any).knockZ = 0;
    }

    const nx = p.x + input.dx * PLAYER_SPEED * dt;
    const nz = p.z + input.dz * PLAYER_SPEED * dt;
    if (this.canMove(nx, nz)) {
      p.x = nx;
      p.z = nz;
    }
    p.yaw = input.yaw;

    const other = this.players[1 - i];
    if (other && other.down && distSq(p, other) < REVIVE_RANGE * REVIVE_RANGE) {
      p.revive += dt;
      other.revive += dt;
      if (other.revive >= REVIVE_TIME) {
        other.down = false;
        other.health = PLAYER_HEALTH / 2;
        other.revive = 0;
        this.spawnEffect(other.x, 0.2, other.z, 0x44ff88);
        if (this.audio) this.audio.play('ui');
      }
    } else {
      p.revive = 0;
    }

    if (input.fire && this.fireCd[i] <= 0) {
      this.fireBullet(i, p.x, p.z, p.yaw);
      this.fireCd[i] = FIRE_COOLDOWN;
      this.audio.play('shoot');
      this.spawnMuzzleFlash(i, p.x, p.z, p.yaw);
      this.shake = Math.max(this.shake, 0.12);
    }
    if (this.fireCd[i] > 0) this.fireCd[i] -= dt;
  }

  spawnMuzzleFlash(playerIdx: number, x: number, z: number, yaw: number) {
    const colors = [0x66ffff, 0xff88dd];
    const flashColor = colors[playerIdx] ?? 0x66ffff;
    const fx = 0.55 * Math.sin(yaw);
    const fz = 0.55 * Math.cos(yaw);
    const light = new THREE.PointLight(flashColor, 5, 8);
    light.position.set(x + fx, 1.2, z + fz);
    this.scene.add(light);

    // radial glow sprite for a bright, camera-facing muzzle flare
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    const hex = '#' + new THREE.Color(flashColor).getHexString();
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, hex);
    g.addColorStop(0.55, hex.replace(')', ',0.4)').replace('rgb', 'rgba'));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const texture = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, blending: THREE.AdditiveBlending }));
    sprite.position.set(x + fx, 1.3, z + fz);
    sprite.scale.set(1.6, 1.6, 1.6);
    this.scene.add(sprite);

    this.muzzleFlash.push({ light, obj: sprite, t: 0, playerIdx });
  }

  canMove(x: number, z: number, radius = 0.45): boolean {
    if (!this.level) return true;
    const [w, d] = this.level.groundSize;
    if (x < -w / 2 + radius || x > w / 2 - radius || z < -d / 2 + radius || z > d / 2 - radius) return false;
    for (const wall of this.level.walls) {
      const wx1 = wall.x - wall.w / 2 - radius;
      const wx2 = wall.x + wall.w / 2 + radius;
      const wz1 = wall.z - wall.d / 2 - radius;
      const wz2 = wall.z + wall.d / 2 + radius;
      if (x >= wx1 && x <= wx2 && z >= wz1 && z <= wz2) return false;
    }
    return true;
  }

  fireBullet(ownerIdx: number, x: number, z: number, yaw: number) {
    const vx = Math.sin(yaw) * BULLET_SPEED;
    const vz = Math.cos(yaw) * BULLET_SPEED;
    this.bullets.push({ id: this.bulletNextId++, x, z, vx, vz, life: BULLET_LIFE, ownerIdx });
  }

  updateWave(dt: number) {
    this.waveTimer += dt;
    const waves = this.level!.waves;
    if (this.waveIndex < waves.length - 1) {
      const next = waves[this.waveIndex + 1];
      if (next.gate === 'clear' && this.enemies.length === 0) {
        this.startWave(this.waveIndex + 1);
      } else if (next.gate === 'time') {
        if (this.waveTimer >= 0) this.startWave(this.waveIndex + 1);
      }
    }
    for (const q of this.spawnQueue) q.delay -= dt;
    while (this.spawnQueue.length > 0 && this.spawnQueue[0].delay <= 0) {
      const q = this.spawnQueue.shift()!;
      const [sx, sz] = this.level!.spawnMarkers[Math.floor(Math.random() * this.level!.spawnMarkers.length)];
      this.spawnEnemy(q.type, sx, sz);
    }
  }

  startWave(index: number) {
    const wave = this.level!.waves[index];
    this.waveIndex = index;
    this.waveTimer = 0;
    this.spawnQueue = [];
    for (let i = 0; i < wave.count; i++) {
      this.spawnQueue.push({ type: wave.type, delay: i * wave.interval });
    }
  }

  spawnEnemy(type: string, x: number, z: number) {
    this.enemies.push({
      id: this.enemyNextId++,
      type,
      x,
      z,
      yaw: 0,
      health: ENEMY_HEALTH[type],
      maxHealth: ENEMY_HEALTH[type],
      state: 'chase',
    });
  }

  updateEnemies(dt: number) {
    for (const e of this.enemies) {
      if (e.health <= 0) continue;
      if ((e as any).knockX || (e as any).knockZ) {
        const kx = (e as any).knockX as number;
        const kz = (e as any).knockZ as number;
        const tx = e.x + kx * dt;
        const tz = e.z + kz * dt;
        if (this.canMove(tx, tz, 0.5)) { e.x = tx; e.z = tz; }
        (e as any).knockX *= 0.85;
        (e as any).knockZ *= 0.85;
        if (Math.abs((e as any).knockX) < 0.5) (e as any).knockX = 0;
        if (Math.abs((e as any).knockZ) < 0.5) (e as any).knockZ = 0;
      }
      let target: PlayerState | null = null;
      let best = Infinity;
      for (const p of this.players) {
        if (p.down) continue;
        const d = distSq(p, e);
        if (d < best) { best = d; target = p; }
      }
      if (target) {
        const dx = target.x - e.x;
        const dz = target.z - e.z;
        const d = Math.hypot(dx, dz);
        e.yaw = Math.atan2(dx, dz);
        if (d > ENEMY_ATTACK_RANGE) {
          const speed = ENEMY_SPEED[e.type];
          const tx = e.x + (dx / d) * speed * dt;
          const tz = e.z + (dz / d) * speed * dt;
          if (this.canMove(tx, tz, 0.5)) { e.x = tx; e.z = tz; }
        } else {
          const cd = (e as any).attackCD || 0;
          if (cd <= 0) {
            target.health -= ENEMY_DAMAGE[e.type];
            if (target.health <= 0) {
              target.health = 0;
              target.down = true;
              target.revive = 0;
              this.spawnEffect(target.x, 0.2, target.z, 0xff3333);
            }
            (e as any).attackCD = ENEMY_ATTACK_CD;
          }
          if ((e as any).attackCD > 0) (e as any).attackCD -= dt;
        }
      }
    }
    this.enemies = this.enemies.filter((e) => e.health > 0);
  }

  updateBullets(dt: number) {
    outer: for (const b of this.bullets) {
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.life -= dt;
      if (!this.canMove(b.x, b.z, 0.15)) { b.life = 0; continue; }
      for (const e of this.enemies) {
        if (e.health > 0 && distSq(e, b) < 0.7) {
          e.health -= 14;
          b.life = 0;
          this.onBulletHitEnemy(e, b);
          continue outer;
        }
      }
      for (const p of this.players) {
        if (!p.down && b.ownerIdx !== p.idx && distSq(p, b) < 0.6) {
          p.health -= 12;
          b.life = 0;
          this.onBulletHitPlayer(p, b);
          if (p.health <= 0) {
            p.health = 0;
            p.down = true;
            p.revive = 0;
            this.spawnEffect(p.x, 0.2, p.z, 0xff3333);
          }
          continue outer;
        }
      }
    }
    this.bullets = this.bullets.filter((b) => b.life > 0);
  }

  onBulletHitEnemy(e: EnemyState, b: BulletState) {
    this.spawnHitParticles(b.x, 0.5, b.z, 0xffaa00);
    this.audio.play('hit');
    this.shake = Math.max(this.shake, 0.15);
    this.flashEnemy(e.id);
    const dir = Math.atan2(e.x - b.x, e.z - b.z);
    const impulse = 2.5;
    (e as any).knockX = Math.sin(dir) * impulse;
    (e as any).knockZ = Math.cos(dir) * impulse;
    if (e.health <= 0) {
      this.spawnEffect(e.x, 0.5, e.z, 0xff4400);
      this.spawnHitParticles(e.x, 0.4, e.z, 0xff4400);
      this.shake = Math.max(this.shake, 0.3);
      this.audio.play('explode');
    }
  }

  onBulletHitPlayer(p: PlayerState, b: BulletState) {
    this.spawnHitParticles(b.x, 0.8, b.z, 0xff3333);
    this.shake = Math.max(this.shake, 0.2);
    const dir = Math.atan2(p.x - b.x, p.z - b.z);
    const impulse = 1.5;
    (p as any).knockX = Math.sin(dir) * impulse;
    (p as any).knockZ = Math.cos(dir) * impulse;
  }

  flashEnemy(enemyId: number) {
    const mesh = this.renderers.enemies.get(enemyId);
    if (!mesh) return;
    mesh.userData.hitFlash = 0.1;
  }

  spawnHitParticles(x: number, y: number, z: number, color: number) {
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.08, 4, 4),
        new THREE.MeshBasicMaterial({ color, transparent: true })
      );
      m.position.set(x, y, z);
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.5 + Math.random() * 2;
      (m as any).effect = { t: 0, life: 0.35, vx: Math.cos(angle) * speed, vy: 1 + Math.random() * 2, vz: Math.sin(angle) * speed };
      this.scene.add(m);
      this.effects.push(m);
    }
  }

  spawnEffect(x: number, y: number, z: number, color: number) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), new THREE.MeshBasicMaterial({ color, transparent: true }));
    m.position.set(x, y, z);
    (m as any).effect = { t: 0, life: 0.35 };
    this.scene.add(m);
    this.effects.push(m);
  }

  updateEffects(dt: number) {
    this.muzzleFlash = this.muzzleFlash.filter((mf) => {
      mf.t += dt;
      const life = 0.06;
      const f = 1 - mf.t / life;
      mf.light.intensity = 3 * f;
      (mf.obj as THREE.Mesh).scale.setScalar(1 + (1 - f) * 2);
      ((mf.obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.9 * f;
      if (mf.t >= life) {
        this.scene.remove(mf.light);
        this.scene.remove(mf.obj);
        (mf.obj as THREE.Mesh).geometry.dispose();
        ((mf.obj as THREE.Mesh).material as THREE.Material).dispose();
        return false;
      }
      return true;
    });

    this.effects = this.effects.filter((m) => {
      const e = (m as any).effect;
      e.t += dt;
      if (e.vx !== undefined) {
        m.position.x += e.vx * dt;
        m.position.y += e.vy * dt;
        m.position.z += e.vz * dt;
        e.vy -= 4 * dt;
        m.scale.setScalar(1 + e.t * 2);
      } else {
        const s = 1 + e.t * 8;
        m.scale.setScalar(s);
      }
      (m.material as THREE.MeshBasicMaterial).opacity = 1 - e.t / e.life;
      if (e.t >= e.life) {
        this.scene.remove(m);
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        return false;
      }
      return true;
    });
  }

  setPhase(phase: GamePhase) {
    const prev = this.state.phase;
    this.state.phase = phase;
    this.phaseTimer = 0;
    if (this.onPhaseEnd) this.onPhaseEnd(prev, phase);
  }

  applyRemoteState(state: WorldState) {
    if (this.role !== 'guest') return;
    this.state = { ...state };
    this.players = state.players.map((p: PlayerState) => ({ ...p }));
    this.enemies = state.enemies.map((e: EnemyState) => ({ ...e }));
    this.bullets = state.bullets.map((b: BulletState) => ({ ...b }));
  }

  setPlayersFromState(state: WorldState) {
    this.players = state.players.map((p: PlayerState) => ({ ...p }));
    this.enemies = state.enemies.map((e: EnemyState) => ({ ...e }));
    this.bullets = state.bullets.map((b: BulletState) => ({ ...b }));
  }

  render(dt: number) {
    this.updateEffects(dt);

    if (this.shake > 0.001) {
      this.shake *= 0.85;
      if (this.shake < 0.001) this.shake = 0;
    }

    const localP = this.players[this.localIdx];
    if (localP && !this.cameraLocked) {
      const targetCam = new THREE.Vector3(
        localP.x + Math.sin(localP.yaw) * 8,
        22,
        localP.z + Math.cos(localP.yaw) * 8 + 12
      );
      this.camera.position.lerp(targetCam, 0.06);
      if (this.shake > 0.001) {
        const ox = (Math.random() - 0.5) * this.shake * 2;
        const oy = (Math.random() - 0.5) * this.shake * 2;
        this.camera.position.x += ox;
        this.camera.position.y += oy;
      }
      this.camera.lookAt(localP.x, 0, localP.z);
    }

    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const r = this.renderers.players[i];
      if (!r) continue;
      r.position.set(p.x, p.down ? -0.4 : 0, p.z);
      r.rotation.y = p.yaw;
      const shadow = r.getObjectByName('shadow') as THREE.Mesh;
      if (shadow && Array.isArray(shadow.material) === false) {
        (shadow.material as THREE.MeshBasicMaterial).opacity = p.down ? 0.15 : 0.35;
      }
      const gun = r.getObjectByName('gun') as THREE.Mesh;
      if (gun) {
        gun.position.set(0.32, 0.9, 0.45);
        gun.rotation.set(0, 0, 0);
      }

      if (p.down) {
        this.ensureDownLight(i, true);
        const dl = this.downLights.get(i)!;
        dl.position.set(p.x, 0.7, p.z);
        if (p.revive > 0) this.updateReviveBar(i, p.revive / REVIVE_TIME);
        else this.removeReviveBar(i);
        r.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if (mesh.name === 'shadow') continue;
            if ('color' in mat) {
              const anyMat = mat as any;
              if (!anyMat.userData.originalColor) anyMat.userData.originalColor = anyMat.color.getHex();
              anyMat.color.setHex(0xff0000);
            }
            const m = mat as THREE.MeshStandardMaterial;
            if (m.emissive) {
              m.emissive.setHex(0x330000);
              m.emissiveIntensity = 0.7;
            }
          }
        });
      } else {
        this.ensureDownLight(i, false);
        this.removeReviveBar(i);
        r.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            const anyMat = mat as any;
            if ('color' in mat && anyMat.userData.originalColor !== undefined) {
              anyMat.color.setHex(anyMat.userData.originalColor);
            }
            const m = mat as THREE.MeshStandardMaterial;
            if (m.emissive) {
              m.emissive.setHex(0x000000);
              m.emissiveIntensity = 1.0;
            }
          }
        });
      }
    }

    const enemyIds = new Set(this.enemies.map((e) => e.id));
    for (const [id, mesh] of this.renderers.enemies) {
      if (!enemyIds.has(id)) {
        this.scene.remove(mesh);
        this.renderers.enemies.delete(id);
      }
    }
    for (const e of this.enemies) {
      let m = this.renderers.enemies.get(e.id);
      if (!m) {
        m = this.createEnemyMesh(e.type);
        this.scene.add(m);
        this.renderers.enemies.set(e.id, m);
      }
      m.position.set(e.x, 0, e.z);
      m.rotation.y = e.yaw;
      if (m.userData.hitFlash !== undefined) {
        m.userData.hitFlash -= dt;
        const flashRemaining = m.userData.hitFlash as number;
        m.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if ((mat as THREE.MeshStandardMaterial).emissive) {
              if (flashRemaining > 0) {
                (mat as THREE.MeshStandardMaterial).emissive.setHex(0xffffff);
                (mat as THREE.MeshStandardMaterial).emissiveIntensity = 2.0;
              } else {
                (mat as THREE.MeshStandardMaterial).emissive.setHex(0x000000);
                (mat as THREE.MeshStandardMaterial).emissiveIntensity = 1.0;
              }
            }
          }
        });
        if (flashRemaining <= 0) {
          m.userData.hitFlash = undefined;
        }
      }
    }

    const bulletIds = new Set(this.bullets.map((b) => b.id));
    for (const [id, mesh] of this.renderers.bullets) {
      if (!bulletIds.has(id)) {
        this.scene.remove(mesh);
        this.renderers.bullets.delete(id);
      }
    }
    for (const b of this.bullets) {
      let m = this.renderers.bullets.get(b.id);
      if (!m) {
        m = this.createBulletMesh(b.ownerIdx);
        this.scene.add(m);
        this.renderers.bullets.set(b.id, m);
      }
      m.position.set(b.x, 0.6, b.z);
      m.rotation.y = Math.atan2(b.vx, b.vz);
    }

    this.renderer.render(this.scene, this.camera);
  }

  private ensureDownLight(idx: number, on: boolean) {
    const existing = this.downLights.get(idx);
    if (on) {
      if (!existing) {
        const light = new THREE.PointLight(0xff0000, 10, 16);
        this.downLights.set(idx, light);
        this.scene.add(light);
      }
    } else if (existing) {
      this.scene.remove(existing);
      this.downLights.delete(idx);
    }
  }

  private updateReviveBar(idx: number, ratio: number) {
    ratio = Math.min(Math.max(ratio, 0.01), 1);
    const p = this.players[idx];
    let bar = this.reviveBars.get(idx);
    if (!bar) {
      bar = new THREE.Group();
      const bg = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 0.45, 0.08),
        new THREE.MeshBasicMaterial({ color: 0x331111 })
      );
      bg.name = 'bg';
      const fill = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 0.36, 0.12),
        new THREE.MeshBasicMaterial({ color: 0x00ff55 })
      );
      fill.name = 'fill';
      bar.add(bg);
      bar.add(fill);
      this.reviveBars.set(idx, bar);
      this.scene.add(bar);
    }
    bar.position.set(p.x, 2.6, p.z);
    const dist = this.camera.position.distanceTo(bar.position);
    const scale = Math.max(0.6, Math.min(1.8, dist * 0.12));
    bar.scale.set(scale, scale, scale);
    bar.lookAt(this.camera.position);
    const fill = bar.getObjectByName('fill') as THREE.Mesh;
    fill.scale.set(ratio, 1, 1);
    fill.position.x = (ratio - 1) * 0.75;
  }

  private removeReviveBar(idx: number) {
    const bar = this.reviveBars.get(idx);
    if (bar) {
      this.scene.remove(bar);
      this.reviveBars.delete(idx);
    }
  }

  advanceLevel() {
    const next = this.level!.id + 1;
    if (next < LEVELS.length) {
      this.loadLevel(next, 'briefing');
    } else {
      this.loadLevel(0, 'epilogue');
      this.setPhase('epilogue');
    }
  }

  stop() {
    cancelAnimationFrame(this.raf);
  }
}
