import type { Running } from './games';

/** The one window used for cupboards, the bag and computers. While it is open the game gets no keys. */
export class Overlay {
  isOpen = false;
  private root = document.createElement('div');
  private title = document.createElement('h2');
  private back = document.createElement('button');
  private body = document.createElement('div');
  private running: Running = {};
  private onBack: (() => void) | null = null;
  private onClose: (() => void) | null = null;

  constructor(private hooks: { opened: () => void; closed: () => void }) {
    this.root.id = 'stuff'; this.root.className = 'hidden';
    const box = document.createElement('div'); box.className = 'stuff-box';
    const head = document.createElement('header');
    this.back.textContent = '← Back';
    this.back.onclick = () => this.onBack?.();
    const close = document.createElement('button'); close.textContent = '✕ Close';
    close.onclick = () => this.close();
    head.append(this.back, this.title, close);
    this.body.className = 'stuff-body';
    box.append(head, this.body); this.root.appendChild(box); document.body.appendChild(this.root);
    // registered before the rest of the game, in the capture phase: nothing behind the window reacts to keys
    addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      e.stopImmediatePropagation();
      const typing = e.target instanceof HTMLTextAreaElement;
      if (e.code === 'Escape' || (e.code === 'KeyE' && !typing)) { e.preventDefault(); if (!e.repeat) this.close(); return; }
      if (!typing) { if (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Tab') e.preventDefault(); this.running.key?.(e.code); }
    }, true);
  }

  /** replace the window's contents; `render` may return a running game to get the keys */
  show(title: string, render: (body: HTMLElement) => Running | void, onBack: (() => void) | null = null, onClose: (() => void) | null = null) {
    this.running.stop?.();
    this.onClose = onClose;
    this.title.textContent = title;
    this.onBack = onBack; this.back.style.visibility = onBack ? 'visible' : 'hidden';
    this.body.replaceChildren();
    this.running = render(this.body) || {};
    if (this.isOpen) return;
    this.isOpen = true; this.root.classList.remove('hidden');
    this.hooks.opened();
  }

  close() {
    if (!this.isOpen) return;
    this.running.stop?.(); this.running = {};
    this.isOpen = false; this.root.classList.add('hidden'); this.body.replaceChildren();
    this.onClose?.(); this.onClose = null;
    this.hooks.closed();
  }
}
