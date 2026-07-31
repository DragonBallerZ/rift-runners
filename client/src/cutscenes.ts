export interface CutsceneScene {
  title: string;
  line: string;
  voice?: string;
}

export class CutscenePlayer {
  el: HTMLDivElement;
  title: HTMLHeadingElement;
  body: HTMLParagraphElement;
  script: CutsceneScene[] = [];
  index = 0;
  state: 'idle' | 'playing' = 'idle';
  resolve?: () => void;
  voice: 'on' | 'off' = 'on';
  onSpeak?: (key: string, line: string) => void;
  private keyHandler?: (e: KeyboardEvent) => void;

  constructor(container: HTMLElement, voice: 'on' | 'off' = 'on') {
    this.voice = voice;
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:absolute;inset:0;display:none;flex-direction:column;justify-content:flex-end;align-items:center;gap:1rem;padding:3rem;background:linear-gradient(transparent 20%,rgba(0,0,0,0.85) 70%);color:#fff;font-family:sans-serif;z-index:20;pointer-events:auto;';

    this.title = document.createElement('h2');
    this.title.style.cssText = 'margin:0;font-size:1.5rem;letter-spacing:0.05em;text-transform:uppercase;color:#8fe0ff;';
    this.el.appendChild(this.title);

    this.body = document.createElement('p');
    this.body.style.cssText = 'margin:0 0 1rem;max-width:44rem;font-size:1.15rem;line-height:1.6;text-align:center;text-shadow:0 1px 4px #000;';
    this.el.appendChild(this.body);

    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;gap:1rem;margin-bottom:1rem';
    const btnStyle = 'padding:0.5rem 1.5rem;background:#1a2a3a;border:1px solid #4a6a8a;color:#fff;cursor:pointer;font-size:1rem;';
    const advance = document.createElement('button');
    advance.textContent = 'Next';
    advance.style.cssText = btnStyle;
    advance.addEventListener('click', () => this.advance());
    const skip = document.createElement('button');
    skip.textContent = 'Skip';
    skip.style.cssText = btnStyle;
    skip.addEventListener('click', () => this.end());
    footer.appendChild(advance);
    footer.appendChild(skip);
    this.el.appendChild(footer);

    this.keyHandler = (e) => {
      if (this.state === 'idle') return;
      if (e.code === 'Enter' || e.code === 'Space') this.advance();
      if (e.code === 'Escape') this.end();
    };
    window.addEventListener('keydown', this.keyHandler);
    container.appendChild(this.el);
  }

  private advance() {
    this.index++;
    if (this.index >= this.script.length) {
      this.end();
    } else {
      this.updateText();
    }
  }

  private end() {
    if (this.state === 'idle') return;
    this.state = 'idle';
    this.el.style.display = 'none';
    if (this.resolve) this.resolve();
  }

  private updateText() {
    this.title.textContent = this.script[this.index].title;
    this.body.textContent = this.script[this.index].line;
    this.readLine(this.index);
  }

  private readLine(index: number) {
    if (this.voice !== 'on') return;
    const clip = this.script[index].voice;
    if (!clip) return;
    this.onSpeak?.(clip, this.script[index].line);
  }

  play(script: CutsceneScene[]): Promise<void> {
    this.script = script;
    this.index = 0;
    this.state = 'playing';
    this.el.style.display = 'flex';
    this.updateText();
    return new Promise((resolve) => { this.resolve = resolve; });
  }

  stop() {
    this.end();
    if (this.keyHandler) window.removeEventListener('keydown', this.keyHandler);
  }
}

export const CUTSCENES: Record<string, CutsceneScene[]> = {
  intro: [
    { title: 'Office of Frontier Recovery', line: 'Two years after the Silent Century, the ruins of Arcology-7 still hum with lost minds.', voice: 'level' },
    { title: 'Mission Briefing', line: 'A single AI seed is trapped in the cradle. We can wake it up, but the machines won’t let it leave.', voice: 'objective_achieved' },
    { title: 'Kai and Mira', line: 'One carries the rifle, the other the engine. You’ve pulled worse salvage jobs than this.', voice: 'ready' },
    { title: 'Objective', line: 'Breach the docks, descend the reactor, and hold the cradle until the seed uploads.', voice: 'go' },
  ],
  level1: [
    { title: 'Outer Docks', line: 'Security drones have sealed the perimeter. Clear them, or this ends before it begins.', voice: 'war_look_out' },
  ],
  level2: [
    { title: 'Reactor Shaft', line: 'The air stings with ozone. Something down here is older than the collapse.', voice: 'war_hold' },
  ],
  level3: [
    { title: 'AI Cradle', line: 'The cradle is alive. Keep the corrupted swarm back for ninety seconds.', voice: 'war_call_for_backup' },
  ],
  victory: [
    { title: 'Upload Complete', line: 'The seed rises through the mesh. Arcology-7 remembers its own name.', voice: 'mission_completed' },
    { title: 'Homeward', line: 'You did what armies could not. Rift Runners, extract.', voice: 'congratulations' },
  ],
  defeat: [
    { title: 'Signal Lost', line: 'The cradle falls silent. But the seed will wait for another pair of runners.', voice: 'mission_failed' },
  ],
};
