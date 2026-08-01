import * as THREE from 'three';
import { Game } from './game';
import { AudioManager } from './audio';
import { NetworkSession } from './net';
import { CutscenePlayer, CUTSCENES } from './cutscenes';
import { UI, HUD, buildMenuScreen, buildSettingsScreen, buildPauseScreen, buildHostScreen, buildLoadingScreen, showToast } from './ui';
import { loadSave, writeSave, loadSettings, writeSettings } from './save';
import { SaveData, Settings, DEFAULT_SETTINGS, WorldState } from './types';
import { LEVELS } from './levels';
import { ModelCache } from './models';

const app = document.querySelector<HTMLDivElement>('#app')!;
const canvas = document.createElement('canvas');
canvas.id = 'game';
canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;z-index:1;';
app.appendChild(canvas);

const container = document.createElement('div');
container.style.cssText = 'position:absolute;inset:0;overflow:hidden;z-index:10;';
app.appendChild(container);

const bootLog = document.createElement('pre');
bootLog.style.cssText = 'position:fixed;z-index:9999;top:0;left:0;right:0;max-width:100%;margin:0;padding:0.5rem;background:rgba(0,0,0,0.7);color:#0f0;font-family:monospace;font-size:11px;white-space:pre-wrap;pointer-events:none;';
function logBoot(msg: string) {
  bootLog.textContent += msg + '\n';
  if (bootLog.parentElement !== document.body) document.body.appendChild(bootLog);
}
function hideBootLog() {
  bootLog.remove();
}
if (!(import.meta as any).env?.PROD) {
  window.addEventListener('error', (e) => logBoot(`GLOBAL ERROR: ${e.message} at ${e.filename}:${e.lineno}:${e.colno}`));
  window.addEventListener('unhandledrejection', (e) => logBoot(`UNHANDLED REJECTION: ${e.reason}`));
}

const audio = new AudioManager();
const settings = loadSettings();
audio.applySettings(settings);

function applyFullscreen(enabled: boolean) {
  const isFS = !!document.fullscreenElement;
  if (enabled && !isFS) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else if (!enabled && isFS) {
    document.exitFullscreen().catch(() => {});
  }
}

const ui = new UI(container);
const hud = new HUD(container);
ui.register(hud.el);

let game: Game;
let net: NetworkSession | null = null;
let cutscene: CutscenePlayer;
let paused = false;
let voiceEnabled = settings.voiceEnabled;
let modelCache: ModelCache | undefined;
let audioStarted = false;
let overlayDismissed = false;
let assetsReady: Promise<void>;
let hostedCode = '';

function ensureAudio() {
  if (audioStarted) return;
  audioStarted = true;
  void audio.ctx?.resume().catch(() => {});
  hideBootLog();
}

const startOverlay = document.createElement('div');
startOverlay.id = 'start-overlay';
startOverlay.style.cssText = 'position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(5,8,12,0.92);color:#fff;font-family:sans-serif;cursor:pointer;';
const overlayTitle = document.createElement('h1');
overlayTitle.textContent = 'Rift Runners';
overlayTitle.style.cssText = 'font-size:3rem;letter-spacing:0.1em;background:linear-gradient(#8fe0ff,#2a5a7a);-webkit-background-clip:text;color:transparent;margin:0 0 1rem;';
const overlayHint = document.createElement('p');
overlayHint.textContent = 'Click or press any key to start';
overlayHint.style.cssText = 'font-size:1.1rem;opacity:0.8;';
startOverlay.appendChild(overlayTitle);
startOverlay.appendChild(overlayHint);
app.appendChild(startOverlay);

function dismissStartOverlay() {
  if (overlayDismissed) return;
  overlayDismissed = true;
  startOverlay.remove();
  ensureAudio();
  audio.playMusic('music-menu');
  ui.show('menu');
}
startOverlay.addEventListener('pointerdown', (e) => { e.preventDefault(); dismissStartOverlay(); });
const overlayKeyListener = (e: KeyboardEvent) => { if (!overlayDismissed) { e.preventDefault(); dismissStartOverlay(); } };
window.addEventListener('keydown', overlayKeyListener, { once: true });

async function loadAssets() {
  try {
    await audio.init();
    const base = new URL(/* @vite-ignore */ '../', import.meta.url).href;
    modelCache = new ModelCache(base);
    await audio.load('music-menu', `${base}assets/music/menu.m4a`);
    await audio.load('music-level1', `${base}assets/music/level1.m4a`);
    await audio.load('music-level2', `${base}assets/music/level2.m4a`);
    await audio.load('music-level3', `${base}assets/music/level3.m4a`);
    await audio.load('music-victory', `${base}assets/music/victory.m4a`);
    await audio.load('shoot', `${base}assets/sfx/shoot.ogg`);
    await audio.load('explode', `${base}assets/sfx/explode.ogg`);
    await audio.load('hit', `${base}assets/sfx/hit.ogg`);
    await audio.load('ui', `${base}assets/sfx/ui.ogg`);
    await modelCache.loadAll();
    console.log('[Assets] Models loaded:', modelCache.getLoadedNames().length, modelCache.getLoadedNames().join(', '));
  } catch (e) {
    logBoot('Asset load failed (expected until assets exist): ' + e);
  }
}

function speakLine(key: string, _line: string) {
  if (!voiceEnabled) return;
  const base = new URL(/* @vite-ignore */ '../', import.meta.url).href;
  const url = `${base}assets/vo/${key}.ogg`;
  const a = new Audio(url);
  a.volume = settings.master * settings.sfx;
  a.play().catch(() => {});
}

function clearSubtitles() {
  container.querySelectorAll('.subtitle-line').forEach((el) => el.remove());
}

function buildUI() {
  rebuildMenu();

  const loadingScreen = buildLoadingScreen();
  ui.register(loadingScreen);

  const settingsScreen = buildSettingsScreen(settings, (s) => {
    writeSettings(s);
    audio.applySettings(s);
    if (game) game.renderer.shadowMap.enabled = s.shadows;
    applyFullscreen(s.fullscreen);
  }, () => ui.show('menu'));
  ui.register(settingsScreen);

  const pause = buildPauseScreen(
    () => { paused = false; if (game) game.paused = false; ui.show('game'); audio.duck(1); if (audio.ctx?.state === 'suspended') audio.ctx.resume(); },
    () => ui.show('settings'),
    () => { paused = false; if (game) game.paused = false; audio.duck(1); goMenu(); }
  );
  ui.register(pause);

  cutscene = new CutscenePlayer(container, voiceEnabled ? 'on' : 'off');
  cutscene.onSpeak = speakLine;
}

function rebuildMenu() {
  const old = ui.screens.get('menu');
  if (old) {
    ui.root.removeChild(old);
    ui.screens.delete('menu');
  }
  const menu = buildMenuScreen(startSolo, startHost, startJoin, continueGame, openSettings);
  ui.register(menu);
}

function goMenu() {
  clearSubtitles();
  cutscene && cutscene.stop();
  game?.stop();
  net?.close();
  net = null;
  paused = false;
  audio.stopMusic();
  audio.playMusic('music-menu');
  rebuildMenu();
  ui.show('menu');
}

async function playCutscene(key: string) {
  const script = CUTSCENES[key];
  if (!script || script.length === 0) return;
  audio.playMusic('music-menu');
  await cutscene.play(script);
}

async function runLevelTransition(level: number, phase: 'briefing' | 'playing') {
  if (phase === 'briefing') {
    await playCutscene(level === 0 ? 'intro' : level === 1 ? 'level1' : level === 2 ? 'level2' : 'level3');
  }
  game.state.phase = 'playing';
}

async function startGame(role: 'solo' | 'host' | 'guest', localIdx = 0, level = 0) {
  if (game) game.stop();
  game = new Game(canvas, audio, modelCache);
  game.renderer.shadowMap.enabled = settings.shadows;
  game.localIdx = localIdx;
  game.role = role;

  game.onStateChange = (state) => {
    if (role === 'host') net?.sendState(state);
  };
  game.onPhaseEnd = async (prev, next) => {
    if (next === 'victory') {
      audio.stopMusic();
      await playCutscene('victory');
      if (role === 'host' || role === 'solo') {
        const nextLevel = game.level!.id + 1;
        writeSave({ level: nextLevel, campaignStartedAt: loadSave()?.campaignStartedAt || Date.now() });
        if (nextLevel >= LEVELS.length) {
          writeSave({ level: 0, campaignStartedAt: Date.now() });
          goMenu();
          return;
        }
        game.advanceLevel();
        await runLevelTransition(nextLevel, 'briefing');
      }
    } else if (next === 'defeat') {
      audio.stopMusic();
      await playCutscene('defeat');
      goMenu();
    }
  };

  game.startCampaign(role, localIdx, level);
  ui.show('game');
  hud.show();
  audio.playMusic(`music-level${Math.min(level, 2) + 1}` as any);
  await runLevelTransition(level, 'briefing');
}

async function startSolo() {
  ensureAudio();
  await assetsReady;
  writeSave({ level: 0, campaignStartedAt: Date.now() });
  await startGame('solo', 0, 0);
}

async function startHost() {
  await assetsReady;
  net = new NetworkSession({
    onConnected: async () => {
      showToast('Guest joined — starting level', 'success');
      await startGame('host', 0, 0);
    },
    onDisconnected: () => { showToast('Guest disconnected', 'error'); goMenu(); },
    onState: () => {},
    onInput: (input) => game?.setRemoteInput(input),
    onError: (e) => { showToast(`Network error: ${e}`, 'error'); goMenu(); },
  });
  const code = await net.host();
  hostedCode = code;
  showHostingScreen(code);
}

function showHostingScreen(code: string) {
  const old = document.getElementById('hosting');
  if (old) old.remove();
  const screen = buildHostScreen(code, () => {
    navigator.clipboard?.writeText(code).then(() => {
      showToast('Room code copied to clipboard', 'success');
    }).catch(() => {
      showToast('Copy failed — select the code manually', 'error');
    });
  }, cancelHost);
  ui.register(screen);
  ui.show('hosting');
}

function cancelHost() {
  net?.close();
  net = null;
  goMenu();
}

async function startJoin(code: string) {
  if (!code.trim()) { showToast('Please enter a room code', 'error'); return; }
  await assetsReady;
  net = new NetworkSession({
    onConnected: async () => {
      showToast('Connected to host — starting level', 'success');
      await startGame('guest', 1, 0);
    },
    onDisconnected: () => { showToast('Host disconnected', 'error'); goMenu(); },
    onState: (state) => game?.applyRemoteState(state),
    onInput: () => {},
    onError: (e) => { showToast(`Network error: ${e}`, 'error'); goMenu(); },
  });
  await net.join(code);
}

async function continueGame() {
  await assetsReady;
  const save = loadSave();
  if (!save) return;
  await startGame('solo', 0, save.level);
}

function openSettings() {
  ui.show('settings');
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && game && (game.state.phase === 'playing' || game.state.phase === 'briefing')) {
    paused = !paused;
    ui.show(paused ? 'pause' : 'game');
    if (game) game.paused = paused;
    audio.duck(paused ? 0.15 : 1);
    if (audio.ctx?.state === 'suspended') audio.ctx.resume();
  }
});

function loopHUD() {
  if (game && game.state.phase === 'playing') {
    hud.update(game.players, game.state.objective, game.state.phase.toUpperCase());
  }
  if (net && game && !paused) {
    net.sendInput(game.localInput);
  }
  requestAnimationFrame(loopHUD);
}

function ownerName(obj: THREE.Object3D, root: THREE.Object3D): string {
  let o: THREE.Object3D | null = obj;
  while (o) {
    if (o.name) {
      if (o.name === 'wall' || o.name.startsWith('prop-') || o.name === 'player') return o.name;
    }
    if (o === root) return '';
    o = o.parent;
  }
  return '';
}

function runGeometryCheck(gameInstance: Game) {
  const raycaster = new THREE.Raycaster();
  const checks: any[] = [];

  const walls: THREE.Object3D[] = [];
  gameInstance.levelRoot.traverse((child) => {
    if (child.name === 'wall') walls.push(child);
  });
  const cameraPos = gameInstance.camera.position.clone();
  let wallOk = 0;
  let wallFail = 0;
  for (const w of walls) {
    const box = new THREE.Box3().setFromObject(w);
    const center = box.getCenter(new THREE.Vector3());
    const dir = center.clone().sub(cameraPos).normalize();
    raycaster.set(cameraPos, dir);
    const hits = raycaster.intersectObject(gameInstance.levelRoot, true);
    if (hits.length && ownerName(hits[0].object, gameInstance.levelRoot).includes('wall')) {
      wallOk++;
    } else {
      wallFail++;
    }
  }
  checks.push({ name: 'wallVisibility', pass: wallFail === 0, ok: wallOk, total: walls.length, fail: wallFail });

  const props: THREE.Object3D[] = [];
  gameInstance.levelRoot.traverse((child) => {
    if (child.name && child.name.startsWith('prop-')) props.push(child);
  });
  let groundOk = 0;
  let groundFail = 0;
  for (const p of props) {
    const box = new THREE.Box3().setFromObject(p);
    const center = box.getCenter(new THREE.Vector3());
    const start = new THREE.Vector3(center.x, Math.max(box.max.y + 1, center.y + 1), center.z);
    raycaster.set(start, new THREE.Vector3(0, -1, 0));
    const hits = raycaster.intersectObject(gameInstance.levelRoot, true);
    if (hits.length && hits[0].point.y <= 0.05) {
      groundOk++;
    } else if (box.min.y <= 0.15) {
      groundOk++;
    } else {
      groundFail++;
    }
  }
  checks.push({ name: 'groundedProps', pass: groundFail === 0, ok: groundOk, total: props.length, fail: groundFail });

  let forwardOk = 0;
  let forwardFail = 0;
  for (const g of gameInstance.renderers.players) {
    const gun = g.getObjectByName('gun');
    if (!gun) { forwardFail++; continue; }
    const playerPos = new THREE.Vector3();
    g.getWorldPosition(playerPos);
    const gunPos = new THREE.Vector3();
    gun.getWorldPosition(gunPos);
    const toGun = gunPos.clone().sub(playerPos).normalize();
    const forward = new THREE.Vector3(0, 0, 1).applyEuler(g.rotation);
    const dot = toGun.dot(forward);
    if (dot > 0.3) forwardOk++; else forwardFail++;
  }
  checks.push({ name: 'heldForward', pass: forwardFail === 0, ok: forwardOk, total: gameInstance.renderers.players.length, fail: forwardFail });

  const spawns = gameInstance.players.map((p) => ({ x: p.x, z: p.z }));
  const enemies = gameInstance.state.enemies.map((e) => ({ x: e.x, z: e.z }));
  let playerMin = Infinity;
  for (let i = 0; i < spawns.length; i++) {
    for (let j = i + 1; j < spawns.length; j++) {
      const d = Math.hypot(spawns[i].x - spawns[j].x, spawns[i].z - spawns[j].z);
      if (d < playerMin) playerMin = d;
    }
  }
  let enemyMin: number | null = null;
  if (enemies.length) {
    enemyMin = Infinity;
    for (const p of spawns) {
      for (const e of enemies) {
        const d = Math.hypot(p.x - e.x, p.z - e.z);
        if (d < (enemyMin as number)) enemyMin = d;
      }
    }
  }
  checks.push({ name: 'spawnsDispersed', pass: playerMin >= 1.5, playerMin, enemyMin });

  const passed = checks.every((c) => c.pass);
  return { passed, checks, timestamp: new Date().toISOString() };
}

try {
  buildUI();
  assetsReady = loadAssets();
  assetsReady.then(() => {
    if (location.pathname.includes('settings')) return;
    if (overlayDismissed) { audio.playMusic('music-menu'); ui.show('menu'); }
  });
  loopHUD();
  (window as any).__gametest = {
    startOverlay: () => dismissStartOverlay(),
    startSolo,
    startHost,
    startJoin: (code: string) => startJoin(code),
    startJoinWithCode: (code: string) => startJoin(code),
    getHostCode: () => hostedCode,
    startLevel: (level: number) => startGame('solo', 0, Math.max(0, Math.min(level, LEVELS.length - 1))),
    continueGame,
    openSettings,
    goMenu: () => goMenu(),
    skipCutscene: () => {
      clearSubtitles();
      if (cutscene) cutscene.stop();
      if (game && game.state && game.state.phase === 'briefing') {
        game.setPhase('playing');
      }
    },
    getState: () => game && game.state,
    modelStatus: () => ({
      loaded: modelCache ? modelCache.getLoadedNames() : [],
      expected: ['player0','player1','enemy-drone','enemy-sentinel','enemy-corruptor','blaster','blaster-enemy','bullet','crate','barrel','rock','meteor','machine','wall','wall-half','floor','floor-big','gate','corridor'],
    }),
    scene: () => game.scene,
    camera: () => game.camera,
    renderer: () => game.renderer,
    levelRoot: () => game.levelRoot,
    geometryCheck: () => runGeometryCheck(game),
    setInput: (input: Partial<typeof game.localInput>) => {
      if (!game) return;
      game.testInput = { ...game.localInput, ...input };
    },
    clearInput: () => {
      if (game) delete game.testInput;
    },
    pauseGame: () => {
      if (game) { game.paused = true; audio?.duck(0.15); }
    },
    resumeGame: () => {
      if (game) { game.paused = false; audio?.duck(1); }
    },
    setPlayerDown: (idx: number, down: boolean, revive = 0) => {
      const sp = game?.state?.players[idx];
      const lp = game?.players?.[idx];
      if (!sp || !lp) { console.warn('setPlayerDown: no player', idx); return; }
      sp.down = down;
      sp.revive = down ? Math.min(revive, 5) : 0;
      lp.down = down;
      lp.revive = sp.revive;
      (game as any)?.render?.(0);
    },
    setCamera: (x: number, y: number, z: number, lx = 0, ly = 0, lz = 0) => {
      if (!game) return;
      game.cameraLocked = true;
      game.camera.position.set(x, y, z);
      game.camera.lookAt(lx, ly, lz);
    },
    unlockCamera: () => {
      if (game) game.cameraLocked = false;
    },
  };
} catch (e) {
  logBoot('TOP-LEVEL ERROR: ' + e);
}
