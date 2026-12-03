import { formatClock, matchPhaseAt, remainingMs, type MatchPhase } from '@nearshore/sim';

const PHASE_LABEL: Record<MatchPhase, string> = {
  day: 'Day',
  night: 'Night',
  collapse: 'Collapse',
  ended: 'World ended',
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from index.html`);
  return el as T;
};

/** One hotbar entry: an item covering `size` slots from `slot`. */
export interface HotbarItem {
  slot: number;
  size: number;
  name: string;
  icon: string | undefined;
}

/** One fault in the inspect panel. */
export interface FaultView {
  name: string;
  symptom: string;
  at: string;
  fixed: boolean;
  seconds: number;
  /** Repair work done, 0–1. */
  progress: number;
  needs: { label: string; icon: string | undefined; have: boolean; tool: boolean }[];
}

/** End of match screen (§3.2). */
export interface ResultView {
  outcome: 'escaped' | 'lost';
  title: string;
  text: string;
  stats: { label: string; value: string }[];
  /** New island. */
  onAgain(): void;
  /** Same island again. */
  onRetry(): void;
}

export interface FaultsView {
  title: string;
  summary: string;
  faults: FaultView[];
}

const TOAST_MS = 2200;

/** HTML/CSS overlay on top of the canvas (§6.1). */
export function createHud() {
  const clockTime = $('clock-time');
  const clockPhase = $('clock-phase');
  const clockScale = $('clock-scale');
  const clockWeather = $('clock-weather');
  const crosshair = $('crosshair');
  const debug = $('debug');
  const overlay = $('overlay');
  const overlayAction = $('overlay-action');
  const players = $('players');
  const prompt = $('prompt');
  const promptKey = $('prompt-key');
  const promptText = $('prompt-text');
  const hudRoot = $('hud');
  const net = $('net');
  const promptBar = $('prompt-bar');
  const countdown = $('countdown');
  const result = $('result');
  const resultTitle = $('result-title');
  const resultText = $('result-text');
  const resultStats = $('result-stats');
  const resultAgain = $<HTMLButtonElement>('result-again');
  const resultRetry = $<HTMLButtonElement>('result-retry');
  const toastEl = $('toast');
  const held = $('held');
  const heldName = $('held-name');
  const heldDescription = $('held-description');
  const hotbar = $('hotbar');
  const objective = $('objective');
  const faults = $('faults');
  const faultsTitle = $('faults-title');
  const faultsSummary = $('faults-summary');
  const faultsList = $('faults-list');
  let lastObjective = '';
  let lastFaults = '';
  let lastClock = '';
  let lastHotbar = '';
  let lastPrompt = '';
  let toastTimer = 0;

  return {
    /** Loading step, e.g. "Loading terrain" (the screen animates its own dots). */
    setLoading(text: string) {
      overlayAction.textContent = text.replace(/(…|\.{3})$/, '');
      overlay.dataset.state = 'loading';
    },
    setError(text: string) {
      overlayAction.textContent = text;
      overlay.dataset.state = 'error';
    },
    showBenchmark() {
      overlay.hidden = true;
      hudRoot.removeAttribute('data-title');
      hudRoot.setAttribute('data-benchmark', '');
    },
    /** Big launch countdown in the middle of the screen (null hides it). */
    setCountdown(text: string | null) {
      countdown.hidden = text === null;
      if (text !== null && countdown.textContent !== text) countdown.textContent = text;
    },
    /** Connection status under the clock (null hides it). */
    setNet(text: string | null, warn = false) {
      net.hidden = text === null;
      if (text !== null) net.textContent = text;
      net.toggleAttribute('data-warn', warn);
    },
    /** Launch cinematic: only the clock and countdown stay on screen. */
    setCinematic(on: boolean) {
      if (hudRoot.hasAttribute('data-cinematic') !== on) hudRoot.toggleAttribute('data-cinematic', on);
    },
    /** The end-of-match screen; hides the rest of the HUD. */
    showResult(view: ResultView) {
      overlay.hidden = true;
      crosshair.hidden = true;
      prompt.hidden = true;
      result.dataset.outcome = view.outcome;
      resultTitle.textContent = view.title;
      resultText.textContent = view.text;
      resultStats.replaceChildren(
        ...view.stats.map((s) => {
          const row = document.createElement('div');
          const dt = document.createElement('dt');
          dt.textContent = s.label;
          const dd = document.createElement('dd');
          dd.textContent = s.value;
          row.append(dt, dd);
          return row;
        }),
      );
      resultAgain.onclick = view.onAgain;
      resultRetry.onclick = view.onRetry;
      result.hidden = false;
      hudRoot.setAttribute('data-ended', '');
    },
    /**
     * Before the first start (`started` false): the title over the aerial view.
     * After it: the pause screen whenever not playing.
     */
    setPlaying(playing: boolean, started: boolean) {
      overlay.hidden = playing;
      crosshair.hidden = !playing;
      if (!playing) {
        overlay.dataset.state = started ? 'paused' : 'title';
        overlayAction.textContent = started ? 'Paused · click to resume' : 'Click to play';
      }
    },
    /** Hides the in-game HUD (clock, hotbar…) while the camera is up in the title view. */
    setTitleView(on: boolean) {
      if (hudRoot.hasAttribute('data-title') !== on) hudRoot.toggleAttribute('data-title', on);
    },
    /** Players in this match, next to the server status (null hides it: solo). */
    setPlayers(count: number | null) {
      players.hidden = count === null;
      const text = count === null ? '' : `${count} ${count === 1 ? 'player' : 'players'} in match`;
      if (players.textContent !== text) players.textContent = text;
    },
    setClock(elapsedMs: number, timeScale: number) {
      const text = formatClock(remainingMs(elapsedMs));
      if (text !== lastClock) {
        lastClock = text;
        clockTime.textContent = text;
        const phase = matchPhaseAt(elapsedMs);
        clockPhase.textContent = PHASE_LABEL[phase];
        clockPhase.dataset.phase = phase;
      }
      clockScale.hidden = timeScale === 1;
      clockScale.textContent = `×${timeScale}`;
    },
    /** The weather word next to the clock (Clear, Showers, Fog, Storm…). */
    setWeather(name: string) {
      if (clockWeather.textContent === name) return;
      clockWeather.textContent = name;
      clockWeather.dataset.weather = name.toLowerCase();
    },
    /** Rebuilds the hotbar when its contents or selection change. */
    setHotbar(capacity: number, items: readonly HotbarItem[], selected: number) {
      const key = `${capacity}|${selected}|${items.map((i) => `${i.slot}:${i.size}:${i.name}`).join(',')}`;
      if (key === lastHotbar) return;
      lastHotbar = key;
      hotbar.style.setProperty('--slots', String(capacity));
      const cells: HTMLElement[] = [];
      for (let slot = 0; slot < capacity; ) {
        const item = items.find((i) => i.slot === slot);
        const size = item?.size ?? 1;
        const li = document.createElement('li');
        li.style.gridColumn = `${slot + 1} / span ${size}`;
        if (selected >= slot && selected < slot + size) li.dataset.selected = '';
        const label = document.createElement('kbd');
        label.textContent = String(slot + 1);
        li.append(label);
        if (item) {
          li.title = item.name;
          if (item.icon) {
            const img = document.createElement('img');
            img.src = item.icon;
            img.alt = item.name;
            li.append(img);
          } else {
            li.append(item.name);
          }
        }
        cells.push(li);
        slot += size;
      }
      hotbar.replaceChildren(...cells);
    },
    /** The name and blurb of the selected item (null hides it). */
    setHeld(item: { name: string; description: string } | null) {
      held.hidden = !item;
      if (item) {
        heldName.textContent = item.name;
        heldDescription.textContent = item.description;
      }
    },
    /**
     * "E  Pick up Fuel Can" under the crosshair; `blocked` shows it as not
     * possible, `progress` (0–1) adds a bar for hold-to-repair.
     */
    setPrompt(text: string | null, keyLabel = 'E', blocked = false, progress?: number) {
      const key = text === null ? '' : `${keyLabel}|${text}|${blocked}|${progress?.toFixed(3) ?? ''}`;
      if (key === lastPrompt) return;
      lastPrompt = key;
      prompt.hidden = text === null;
      if (text === null) return;
      promptKey.textContent = keyLabel;
      promptText.textContent = text;
      prompt.toggleAttribute('data-blocked', blocked);
      promptBar.hidden = progress === undefined;
      promptBar.style.setProperty('--progress', String(progress ?? 0));
    },
    /** A short message that fades on its own. */
    toast(text: string, tone: 'info' | 'warn' = 'info') {
      toastEl.textContent = text;
      toastEl.dataset.tone = tone;
      toastEl.hidden = false;
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastEl.hidden = true;
      }, TOAST_MS);
    },
    setObjective(text: string) {
      if (text === lastObjective) return;
      lastObjective = text;
      objective.textContent = text;
      objective.hidden = text === '';
    },
    /** The inspect panel: what's broken at an escape and what each repair needs (null hides it). */
    setFaults(view: FaultsView | null) {
      const key = view ? JSON.stringify(view) : '';
      if (key === lastFaults) return;
      lastFaults = key;
      faults.hidden = !view;
      if (!view) return;
      faultsTitle.textContent = view.title;
      faultsSummary.textContent = view.summary;
      faultsList.replaceChildren(
        ...view.faults.map((f) => {
          const li = document.createElement('li');
          if (f.fixed) li.dataset.fixed = '';
          else if (f.progress > 0) li.style.setProperty('--progress', String(f.progress));
          const head = document.createElement('div');
          head.className = 'fault-head';
          const name = document.createElement('strong');
          name.textContent = f.name;
          const at = document.createElement('span');
          at.className = 'fault-at';
          at.textContent = f.at;
          head.append(name, at);
          const symptom = document.createElement('p');
          symptom.className = 'fault-symptom';
          symptom.textContent = f.fixed ? 'Fixed.' : f.symptom;
          li.append(head, symptom);
          if (!f.fixed) {
            const needs = document.createElement('ul');
            needs.className = 'fault-needs';
            for (const n of f.needs) {
              const need = document.createElement('li');
              if (n.have) need.dataset.have = '';
              if (n.tool) need.dataset.tool = '';
              if (n.icon) {
                const img = document.createElement('img');
                img.src = n.icon;
                img.alt = '';
                need.append(img);
              }
              need.append(n.label);
              needs.append(need);
            }
            const time = document.createElement('li');
            time.className = 'fault-time';
            time.textContent = f.progress > 0 ? `${Math.round(f.progress * 100)}% · ~${Math.ceil(f.seconds * (1 - f.progress))} s left` : `~${f.seconds} s`;
            needs.append(time);
            li.append(needs);
          }
          return li;
        }),
      );
    },
    toggleDebug() {
      debug.hidden = !debug.hidden;
    },
    get debugVisible() {
      return !debug.hidden;
    },
    setDebug(text: string) {
      debug.textContent = text;
    },
  };
}

export type Hud = ReturnType<typeof createHud>;
