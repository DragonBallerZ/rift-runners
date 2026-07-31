import { SaveData, Settings, DEFAULT_SETTINGS } from './types';

export class UI {
  root: HTMLDivElement;
  screens: Map<string, HTMLElement> = new Map();
  hud?: HUD;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'ui-root';
    this.root.style.cssText = 'position:absolute;inset:0;pointer-events:none;font-family:sans-serif;color:#fff;text-shadow:0 1px 3px #000;';
    container.appendChild(this.root);
  }

  register(screen: HTMLElement) {
    this.screens.set(screen.id, screen);
    this.root.appendChild(screen);
  }

  show(id: string) {
    for (const [k, el] of this.screens) {
      el.style.display = k === id ? 'flex' : 'none';
    }
  }

  clearScreens() {
    for (const el of this.screens.values()) el.style.display = 'none';
  }
}

export class HUD {
  el: HTMLDivElement;
  bars: HTMLDivElement[] = [];
  names: HTMLDivElement[] = [];
  objective: HTMLDivElement;
  status: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:absolute;inset:0;pointer-events:none;display:none;flex-direction:column;justify-content:space-between;padding:1rem;';

    const top = document.createElement('div');
    top.style.cssText = 'display:flex;justify-content:space-between;align-items:flex-start;';

    this.objective = document.createElement('div');
    this.objective.style.cssText = 'background:rgba(0,0,0,0.5);padding:0.5rem 1rem;border-left:3px solid #8fe0ff;font-weight:600;';
    top.appendChild(this.objective);

    this.status = document.createElement('div');
    this.status.style.cssText = 'background:rgba(0,0,0,0.5);padding:0.5rem 1rem;text-align:right;';
    top.appendChild(this.status);

    this.el.appendChild(top);

    const bottom = document.createElement('div');
    bottom.style.cssText = 'display:flex;gap:1rem;';
    for (let i = 0; i < 2; i++) {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'flex:1;background:rgba(0,0,0,0.5);padding:0.5rem;border-top:3px solid ' + (i === 0 ? '#2e7d7d' : '#9a3b6e') + ';';
      const name = document.createElement('div');
      name.textContent = i === 0 ? 'Kai' : 'Mira';
      wrap.appendChild(name);
      const bar = document.createElement('div');
      bar.style.cssText = 'width:100%;height:0.6rem;background:#333;margin-top:0.3rem;position:relative;';
      const fill = document.createElement('div');
      fill.style.cssText = 'position:absolute;inset:0;background:' + (i === 0 ? '#2e7d7d' : '#9a3b6e') + ';width:100%;transition:width 0.1s;';
      bar.appendChild(fill);
      wrap.appendChild(bar);
      this.bars.push(fill);
      this.names.push(name);
      bottom.appendChild(wrap);
    }
    this.el.appendChild(bottom);

    parent.appendChild(this.el);
  }

  show() { this.el.style.display = 'flex'; }
  hide() { this.el.style.display = 'none'; }

  update(players: { health: number; maxHealth: number; down: boolean }[], objective: string, status: string) {
    this.objective.textContent = objective;
    this.status.textContent = status;
    players.forEach((p, i) => {
      const fill = this.bars[i];
      const name = this.names[i];
      if (!fill || !name) return;
      fill.style.width = (p.health / p.maxHealth * 100).toFixed(1) + '%';
      name.textContent = (i === 0 ? 'Kai' : 'Mira') + (p.down ? ' (DOWN)' : '');
    });
  }
}

export function buildLoadingScreen(): HTMLDivElement {
  const el = document.createElement('div');
  el.id = 'loading';
  el.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;inset:0;position:absolute;background:rgba(5,8,12,0.96);pointer-events:auto;z-index:90;';
  const sp = document.createElement('div');
  sp.textContent = 'Loading…';
  sp.style.cssText = 'font-size:1.4rem;opacity:0.8;';
  el.appendChild(sp);
  return el;
}

export function buildMenuScreen(startSolo: () => void, startHost: () => void, startJoin: (code: string) => void, continueGame: () => void, openSettings: () => void): HTMLDivElement {
  const el = document.createElement('div');
  el.id = 'menu';
  el.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;inset:0;position:absolute;background:rgba(5,8,12,0.96);pointer-events:auto;';

  const title = document.createElement('h1');
  title.textContent = 'Rift Runners';
  title.style.cssText = 'font-size:4rem;margin:0 0 1rem;letter-spacing:0.1em;background:linear-gradient(#8fe0ff,#2a5a7a);-webkit-background-clip:text;color:transparent;';
  el.appendChild(title);

  const hasSave = !!localStorage.getItem('rift-runners-save');
  const btnStyle = 'padding:0.7rem 2rem;background:#142331;border:1px solid #4a7a9a;color:#fff;min-width:14rem;cursor:pointer;font-size:1.1rem;';

  if (hasSave) {
    const cont = document.createElement('button');
    cont.textContent = 'Continue Campaign';
    cont.style.cssText = btnStyle;
    cont.onclick = continueGame;
    el.appendChild(cont);
  }

  const newGame = document.createElement('button');
  newGame.textContent = 'New Campaign (Solo)';
  newGame.style.cssText = btnStyle;
  newGame.onclick = startSolo;
  el.appendChild(newGame);

  const host = document.createElement('button');
  host.textContent = 'Host Co-op';
  host.style.cssText = btnStyle;
  host.onclick = startHost;
  el.appendChild(host);

  const joinWrap = document.createElement('div');
  joinWrap.style.cssText = 'display:flex;gap:0.5rem;';
  const input = document.createElement('input');
  input.placeholder = 'Room code';
  input.style.cssText = 'padding:0.6rem;background:#0e1a24;border:1px solid #3a5a7a;color:#fff;';
  const joinBtn = document.createElement('button');
  joinBtn.textContent = 'Join Co-op';
  joinBtn.style.cssText = btnStyle;
  joinBtn.onclick = () => startJoin(input.value.trim());
  joinWrap.appendChild(input);
  joinWrap.appendChild(joinBtn);
  el.appendChild(joinWrap);

  const settings = document.createElement('button');
  settings.textContent = 'Settings';
  settings.style.cssText = btnStyle;
  settings.onclick = openSettings;
  el.appendChild(settings);

  const footer = document.createElement('div');
  footer.style.cssText = 'margin-top:1rem;font-size:0.75rem;opacity:0.6;text-align:center;line-height:1.4;';
  footer.innerHTML = '<div>WASD / Arrows move &nbsp;·&nbsp; Mouse aim &nbsp;·&nbsp; Click to fire &nbsp;·&nbsp; Esc to pause</div><div style="margin-top:0.3rem;">Rift Runners v0.1.0 · by Dragon Code · assets CC0/CC-BY</div>';
  el.appendChild(footer);

  return el;
}

export function buildHostScreen(code: string, onCopy: () => void, onCancel: () => void): HTMLDivElement {
  const el = document.createElement('div');
  el.id = 'hosting';
  el.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;inset:0;position:absolute;background:rgba(5,8,12,0.96);pointer-events:auto;z-index:100;';

  const title = document.createElement('h2');
  title.textContent = 'Hosting Co-op';
  title.style.cssText = 'margin:0 0 0.5rem;';
  el.appendChild(title);

  const status = document.createElement('div');
  status.id = 'hosting-status';
  status.textContent = 'Waiting for partner…';
  status.style.cssText = 'font-size:1rem;opacity:0.8;';
  el.appendChild(status);

  const codeRow = document.createElement('div');
  codeRow.style.cssText = 'display:flex;gap:0.5rem;align-items:center;';

  const codeBox = document.createElement('div');
  codeBox.textContent = code;
  codeBox.style.cssText = 'padding:0.6rem 1.2rem;background:#0e1a24;border:1px solid #4a7a9a;font-family:monospace;font-size:1.4rem;letter-spacing:0.1em;user-select:all;';
  codeRow.appendChild(codeBox);

  const copyBtn = document.createElement('button');
  copyBtn.textContent = 'Copy';
  copyBtn.style.cssText = 'padding:0.6rem 1.2rem;background:#0f2b3f;border:1px solid #4a8aaa;color:#fff;cursor:pointer;font-size:1rem;';
  copyBtn.onclick = onCopy;
  codeRow.appendChild(copyBtn);
  el.appendChild(codeRow);

  const msg = document.createElement('div');
  msg.id = 'hosting-msg';
  msg.style.cssText = 'height:1.2rem;font-size:0.85rem;opacity:0.7;';
  el.appendChild(msg);

  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  cancel.style.cssText = 'margin-top:1rem;padding:0.6rem 1.5rem;background:#331a1a;border:1px solid #aa5a5a;color:#fff;cursor:pointer;font-size:1rem;';
  cancel.onclick = onCancel;
  el.appendChild(cancel);

  return el;
}

export function buildSettingsScreen(settings: Settings, onSave: (s: Settings) => void, onBack: () => void): HTMLDivElement {
  const el = document.createElement('div');
  el.id = 'settings';
  el.style.cssText = 'display:none;flex-direction:column;align-items:center;justify-content:center;gap:1rem;inset:0;position:absolute;background:rgba(5,8,12,0.95);pointer-events:auto;z-index:100;';

  const title = document.createElement('h2');
  title.textContent = 'Settings';
  title.style.margin = '0';
  el.appendChild(title);

  const sliders: { key: keyof Settings; label: string; min: number; max: number }[] = [
    { key: 'master', label: 'Master Volume', min: 0, max: 1 },
    { key: 'music', label: 'Music Volume', min: 0, max: 1 },
    { key: 'sfx', label: 'SFX Volume', min: 0, max: 1 },
  ];

  const updated = { ...settings };

  const form = document.createElement('div');
  form.style.cssText = 'display:flex;flex-direction:column;gap:0.7rem;min-width:18rem;';

  const pct = (v: number) => Math.round((v as number) * 100) + '%';

  for (const f of sliders) {
    const row = document.createElement('div');
    const label = document.createElement('label');
    label.textContent = `${f.label} (${pct(updated[f.key] as number)})`;
    label.style.display = 'block';
    label.style.fontSize = '0.9rem';
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(f.min);
    range.max = String(f.max);
    range.step = '0.01';
    range.value = String(updated[f.key] as number);
    range.style.width = '100%';
    range.oninput = () => {
      (updated as any)[f.key] = parseFloat(range.value);
      label.textContent = `${f.label} (${pct(parseFloat(range.value))})`;
    };
    row.appendChild(label);
    row.appendChild(range);
    form.appendChild(row);
  }

  const toggles: { key: keyof Settings; label: string }[] = [
    { key: 'musicEnabled', label: 'Music' },
    { key: 'sfxEnabled', label: 'Sound Effects' },
    { key: 'voiceEnabled', label: 'Voice Over' },
    { key: 'shadows', label: 'Shadows' },
    { key: 'fullscreen', label: 'Fullscreen' },
  ];

  for (const t of toggles) {
    const trow = document.createElement('label');
    trow.style.cssText = 'display:flex;align-items:center;gap:0.5rem;font-size:0.9rem;';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = updated[t.key] as boolean;
    check.onchange = () => { (updated as any)[t.key] = check.checked; };
    trow.appendChild(check);
    trow.appendChild(document.createTextNode(t.label));
    form.appendChild(trow);
  }

  el.appendChild(form);

  const btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:1rem;margin-top:1rem;';
  const reset = document.createElement('button');
  reset.textContent = 'Reset';
  reset.style.cssText = 'padding:0.6rem 1.5rem;background:#331a1a;border:1px solid #aa5a5a;color:#fff;cursor:pointer;';
  reset.onclick = () => {
    Object.assign(updated, DEFAULT_SETTINGS);
    onSave(updated);
    labelAfterReset();
  };
  const back = document.createElement('button');
  back.textContent = 'Back';
  back.style.cssText = 'padding:0.6rem 1.5rem;background:#1a1a1a;border:1px solid #555;color:#fff;cursor:pointer;';
  back.onclick = onBack;
  const save = document.createElement('button');
  save.textContent = 'Save';
  save.style.cssText = 'padding:0.6rem 1.5rem;background:#0f2b3f;border:1px solid #4a8aaa;color:#fff;cursor:pointer;';
  save.onclick = () => { onSave(updated); onBack(); };
  btnRow.appendChild(reset);
  btnRow.appendChild(back);
  btnRow.appendChild(save);
  el.appendChild(btnRow);

  function labelAfterReset() {
    const sliderEls = form.querySelectorAll<HTMLInputElement>('input[type=range]');
    sliders.forEach((s, i) => {
      const v = updated[s.key] as number;
      sliderEls[i].value = String(v);
      const labelEl = sliderEls[i].previousElementSibling as HTMLLabelElement;
      if (labelEl) labelEl.textContent = `${s.label} (${pct(v)})`;
    });
    const checkEls = form.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    toggles.forEach((t, i) => { checkEls[i].checked = updated[t.key] as boolean; });
  }

  return el;
}

export function buildPauseScreen(onResume: () => void, onSettings: () => void, onMenu: () => void): HTMLDivElement {
  const el = document.createElement('div');
  el.id = 'pause';
  el.style.cssText = 'display:none;flex-direction:column;align-items:center;justify-content:center;gap:1rem;inset:0;position:absolute;background:rgba(0,0,0,0.55);backdrop-filter:blur(6px) brightness(0.6);pointer-events:auto;z-index:100;';

  const title = document.createElement('h2');
  title.textContent = 'Paused';
  el.appendChild(title);
  const btnStyle = 'padding:0.6rem 1.5rem;background:#142331;border:1px solid #4a7a9a;min-width:10rem;color:#fff;cursor:pointer;';
  const resume = document.createElement('button');
  resume.textContent = 'Resume';
  resume.style.cssText = btnStyle;
  resume.onclick = onResume;
  el.appendChild(resume);
  const settings = document.createElement('button');
  settings.textContent = 'Settings';
  settings.style.cssText = btnStyle;
  settings.onclick = onSettings;
  el.appendChild(settings);
  const menu = document.createElement('button');
  menu.textContent = 'Main Menu';
  menu.style.cssText = btnStyle;
  menu.onclick = onMenu;
  el.appendChild(menu);

  const hint = document.createElement('div');
  hint.style.cssText = 'margin-top:1rem;font-size:0.75rem;opacity:0.6;text-align:center;';
  hint.textContent = 'WASD / Arrows move · Mouse aim · Click to fire · Esc to pause';
  el.appendChild(hint);

  return el;
}

export function showToast(message: string, type: 'info' | 'success' | 'error' = 'info') {
  const existing = document.getElementById('toast-stack');
  const stack: HTMLDivElement = (existing as HTMLDivElement) || document.createElement('div');
  if (!existing) {
    stack.id = 'toast-stack';
    stack.style.cssText = 'position:fixed;top:1rem;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;gap:0.5rem;z-index:200;pointer-events:none;';
    document.body.appendChild(stack);
  }
  const color = { info: '#2a5a7a', success: '#2a7a4a', error: '#7a2a2a' }[type];
  const el = document.createElement('div');
  el.style.cssText = `background:${color};color:#fff;padding:0.6rem 1.2rem;border-radius:0.25rem;font-size:0.95rem;opacity:0;transform:translateY(-0.5rem);transition:opacity 0.25s,transform 0.25s;box-shadow:0 4px 12px rgba(0,0,0,0.4);`;
  el.textContent = message;
  stack.appendChild(el);
  requestAnimationFrame(() => {
    el.style.opacity = '1';
    el.style.transform = 'translateY(0)';
  });
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-0.5rem)';
    setTimeout(() => el.remove(), 260);
  }, 2600);
}
