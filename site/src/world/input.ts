// Keyboard, mouse and touch input.
// Keyboard = classic car controls relative to the car: W/↑ throttle, S/↓ brake then reverse,
// A/D ←/→ steer, Space handbrake. Mouse: hold (or drag) on the board and the car drives toward
// the cursor; a click on a chip autopilots there. Touch on coarse pointers: drag anywhere to show
// a floating joystick (direction = where the car should head on screen); a short tap picks a chip.

export type Action = 'horn' | 'scope' | 'antigravity' | 'view' | 'race' | 'reset' | 'game';

const DRIVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
const SCROLL_CODES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
const MAGIC = 'import antigravity';

export interface InputHooks {
  /** May the world take this key press (no form focus, no open dialog, canvas uncovered…)? */
  canTakeKeys(): boolean;
  onDriveKey(): void;
  onAction(a: Action): void;
  onTap(x: number, y: number): void;
  onHover(x: number, y: number): void;
  /** May pointer input (tap / joystick) drive the world right now? */
  canPoint(): boolean;
}

export class Input {
  keys = new Set<string>();
  joy = { x: 0, y: 0, active: false };
  enabled = true;
  private typed = '';
  private lastTyped = 0;
  private down: { id: number; x: number; y: number; t: number; type: string; moved: boolean } | null = null;
  private joyEl: HTMLDivElement;
  private knobEl: HTMLDivElement;
  private readonly R = 56;

  constructor(private canvas: HTMLCanvasElement, overlayParent: HTMLElement, private hooks: InputHooks) {
    this.joyEl = document.createElement('div');
    this.joyEl.setAttribute('aria-hidden', 'true');
    Object.assign(this.joyEl.style, {
      position: 'absolute', width: `${this.R * 2}px`, height: `${this.R * 2}px`, marginLeft: `${-this.R}px`, marginTop: `${-this.R}px`,
      borderRadius: '50%', border: '1.5px solid rgba(54,226,217,0.55)', background: 'rgba(10,14,12,0.35)',
      boxShadow: '0 0 24px rgba(54,226,217,0.18) inset', pointerEvents: 'none', display: 'none', zIndex: '2',
    } as CSSStyleDeclaration);
    this.knobEl = document.createElement('div');
    Object.assign(this.knobEl.style, {
      position: 'absolute', left: `${this.R - 20}px`, top: `${this.R - 20}px`, width: '40px', height: '40px', borderRadius: '50%',
      background: 'rgba(54,226,217,0.85)', boxShadow: '0 0 18px rgba(54,226,217,0.6)',
    } as CSSStyleDeclaration);
    this.joyEl.appendChild(this.knobEl);
    overlayParent.appendChild(this.joyEl);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.clear);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
  }

  clear = () => {
    this.keys.clear();
    this.joy.active = false;
    this.joy.x = this.joy.y = 0;
    this.joyEl.style.display = 'none';
    this.down = null;
  };

  private static editable(t: EventTarget | null): boolean {
    const el = t as HTMLElement | null;
    if (!el || !el.tagName) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.enabled || e.metaKey || e.ctrlKey || e.altKey) return;
    if (Input.editable(e.target)) return;
    if (!this.hooks.canTakeKeys()) return;
    // easter-egg buffer
    const now = performance.now();
    if (now - this.lastTyped > 1600) this.typed = '';
    this.lastTyped = now;
    if (e.key.length === 1) {
      this.typed = (this.typed + e.key.toLowerCase()).slice(-MAGIC.length);
      if (this.typed === MAGIC) { this.typed = ''; this.hooks.onAction('antigravity'); }
    }
    const typingMagic = this.typed.length > 1 && MAGIC.startsWith(this.typed);
    if (DRIVE_CODES.has(e.code)) {
      if (e.code === 'Space' && typingMagic) return;
      this.keys.add(e.code);
      if (SCROLL_CODES.has(e.code)) e.preventDefault();
      this.hooks.onDriveKey();
      return;
    }
    if (e.repeat) return;
    // Esc / M / Enter belong to the UI layer
    if (typingMagic) return;
    if (e.code === 'KeyH') this.hooks.onAction('horn');
    else if (e.code === 'KeyO') this.hooks.onAction('scope');
    else if (e.code === 'KeyV' || e.code === 'KeyC') this.hooks.onAction('view');
    else if (e.code === 'KeyT') this.hooks.onAction('race');
    else if (e.code === 'KeyR') this.hooks.onAction('reset');
    else if (e.code === 'KeyG') this.hooks.onAction('game');
  };

  private onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.code); };

  private mouseX = 0;
  private mouseY = 0;

  private onPointerDown = (e: PointerEvent) => {
    if (!this.enabled || !this.hooks.canPoint()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.mouseX = e.clientX; this.mouseY = e.clientY;
    this.down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType, moved: false };
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.enabled) return;
    const d = this.down;
    if (d && d.id === e.pointerId) {
      if (d.type === 'mouse') { this.mouseX = e.clientX; this.mouseY = e.clientY; }
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) > 14) d.moved = true;
      if (d.moved && d.type !== 'mouse') {
        const rect = this.canvas.getBoundingClientRect();
        if (!this.joy.active) {
          this.joy.active = true;
          this.joyEl.style.display = 'block';
          this.joyEl.style.left = `${d.x - rect.left}px`;
          this.joyEl.style.top = `${d.y - rect.top}px`;
        }
        const l = Math.hypot(dx, dy);
        const k = Math.min(1, l / this.R);
        this.joy.x = (dx / (l || 1)) * k;
        this.joy.y = (dy / (l || 1)) * k;
        this.knobEl.style.transform = `translate(${this.joy.x * this.R}px, ${this.joy.y * this.R}px)`;
      }
      return;
    }
    if (e.pointerType === 'mouse' && e.target === this.canvas) this.hooks.onHover(e.clientX, e.clientY);
  };

  private onPointerUp = (e: PointerEvent) => {
    const d = this.down;
    if (!d || d.id !== e.pointerId) return;
    this.down = null;
    if (this.joy.active) {
      this.joy.active = false;
      this.joy.x = this.joy.y = 0;
      this.joyEl.style.display = 'none';
      this.knobEl.style.transform = '';
      return;
    }
    const tapMs = d.type === 'mouse' ? 250 : 450; // a longer mouse hold was a drive, not a click
    if (!d.moved && performance.now() - d.t < tapMs && this.enabled) this.hooks.onTap(e.clientX, e.clientY);
  };

  /** Mouse held on the canvas (dragged, or held > 250 ms): the car drives toward the cursor. */
  mouseHold(): { x: number; y: number } | null {
    const d = this.down;
    if (!d || d.type !== 'mouse' || !this.enabled) return null;
    if (!d.moved && performance.now() - d.t < 250) return null;
    return { x: this.mouseX, y: this.mouseY };
  }

  get anyDriveKey() { return this.keys.size > 0 || this.joy.active || this.mouseHold() !== null; }

  /**
   * Car-relative keyboard axes (like most driving games): throttle +1 forward / -1 brake-then-reverse,
   * steer +1 right / -1 left (from the driver's seat). null when no drive key is held.
   */
  keyAxes(): { throttle: number; steer: number } | null {
    const k = this.keys;
    const up = k.has('KeyW') || k.has('ArrowUp');
    const down = k.has('KeyS') || k.has('ArrowDown');
    const left = k.has('KeyA') || k.has('ArrowLeft');
    const right = k.has('KeyD') || k.has('ArrowRight');
    if (!up && !down && !left && !right) return null;
    return { throttle: (up ? 1 : 0) - (down ? 1 : 0), steer: (right ? 1 : 0) - (left ? 1 : 0) };
  }

  get handbrake() { return this.keys.has('Space'); }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.clear);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.joyEl.remove();
  }
}
