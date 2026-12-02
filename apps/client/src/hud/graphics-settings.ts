import { graphicsQuality, parseGraphicsPreset, saveGraphicsPreset, savedGraphicsPreset } from '../render/quality.ts';

export function createGraphicsSettings() {
  const dialog = document.querySelector<HTMLDialogElement>('#graphics-settings')!;
  const form = document.querySelector<HTMLFormElement>('#graphics-form')!;
  const gear = document.querySelector<HTMLButtonElement>('#graphics-toggle')!;
  const apply = document.querySelector<HTMLButtonElement>('#graphics-apply')!;
  const message = document.querySelector<HTMLElement>('#graphics-reload')!;
  const tabs = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const url = new URL(window.location.href);
  const quality = graphicsQuality(url.search, savedGraphicsPreset());
  const selected = () => parseGraphicsPreset(String(new FormData(form).get('quality')));
  const updateApply = () => { apply.disabled = selected() === quality.name && quality.scale === 1; };
  let beforeOpen: (() => void) | undefined;
  let played = false;

  const selectTab = (selectedTab: HTMLButtonElement) => {
    for (const tab of tabs) {
      const active = tab === selectedTab;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = !active;
    }
  };
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : 1 - index]!;
      selectTab(next);
      next.focus();
    });
  }

  const open = () => {
    if (dialog.open) return;
    beforeOpen?.();
    selectTab(tabs[0]!);
    form.querySelector<HTMLInputElement>(`[value="${quality.name}"]`)!.checked = true;
    message.textContent = played && !url.searchParams.get('match')
      ? 'Applying restarts the current solo run.'
      : 'Applying reloads the scene.';
    updateApply();
    dialog.showModal();
  };
  gear.hidden = false;
  gear.addEventListener('click', open);
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'F2' || event.repeat || event.defaultPrevented) return;
    event.preventDefault();
    open();
  });
  document.querySelector('#graphics-close')!.addEventListener('click', () => dialog.close());
  form.addEventListener('change', updateApply);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const preset = selected();
    if (!preset || apply.disabled) return;
    if (saveGraphicsPreset(preset)) url.searchParams.delete('quality');
    else url.searchParams.set('quality', preset);
    url.searchParams.delete('scale');
    if (url.href === window.location.href) window.location.reload();
    else window.location.replace(url);
  });
  return {
    quality,
    get open() { return dialog.open; },
    onOpen(callback: (() => void) | undefined) { beforeOpen = callback; },
    markPlayed() { played = true; },
  };
}

export type GraphicsSettings = ReturnType<typeof createGraphicsSettings>;
