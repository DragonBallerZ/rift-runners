import { Settings, DEFAULT_SETTINGS } from './types';

export class AudioManager {
  ctx?: AudioContext;
  gain: Record<'master' | 'music' | 'sfx', GainNode> = {} as any;
  tracks: Record<string, AudioBuffer> = {};
  musicSource?: AudioBufferSourceNode;
  currentMusic = '';
  ready = false;
  settings: Settings = { ...DEFAULT_SETTINGS };
  duckFactor = 1;

  async init() {
    if (this.ready) return;
    this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    this.gain.master = this.ctx.createGain();
    this.gain.music = this.ctx.createGain();
    this.gain.sfx = this.ctx.createGain();
    this.gain.music.connect(this.gain.master);
    this.gain.sfx.connect(this.gain.master);
    this.gain.master.connect(this.ctx.destination);
    this.applySettings();
    this.ready = true;
  }

  applySettings(s?: Settings) {
    if (s) this.settings = { ...this.settings, ...s };
    if (!this.ctx) return;
    this.gain.master.gain.value = this.settings.master * this.duckFactor;
    this.gain.music.gain.value = this.settings.musicEnabled ? this.settings.music : 0;
    this.gain.sfx.gain.value = this.settings.sfxEnabled ? this.settings.sfx : 0;
  }

  duck(v: number) {
    this.duckFactor = Math.max(0, Math.min(1, v));
    if (this.ctx) this.gain.master.gain.value = this.settings.master * this.duckFactor;
  }

  async load(name: string, url: string) {
    if (!this.ctx) await this.init();
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    const audio = await this.ctx!.decodeAudioData(buf);
    this.tracks[name] = audio;
  }

  play(name: string, volume = 1) {
    if (!this.ctx || !this.ready || !this.tracks[name]) return;
    if (!this.settings.sfxEnabled) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.tracks[name];
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.connect(g).connect(this.gain.sfx);
    src.start();
  }

  playMusic(name: string, volume = 1) {
    if (!this.ctx || !this.ready || !this.tracks[name]) return;
    if (!this.settings.musicEnabled) return;
    if (this.musicSource && this.currentMusic === name) return;
    this.stopMusic();
    this.musicSource = this.ctx.createBufferSource();
    this.musicSource.buffer = this.tracks[name];
    this.musicSource.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = volume;
    this.musicSource.connect(g).connect(this.gain.music);
    this.musicSource.start();
    this.currentMusic = name;
  }

  stopMusic() {
    try { this.musicSource?.stop(); } catch {}
    this.musicSource = undefined;
    this.currentMusic = '';
  }
}
