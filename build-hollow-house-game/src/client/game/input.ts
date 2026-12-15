'use client';
// Keyboard / mouse (pointer lock on desktop) and touch input aggregation.
export interface FrameInput { mx: number; mz: number; stealth: boolean; useHeld: boolean; usePress: boolean; attack: boolean; trap: boolean; bonus: boolean }

export class Input {
  keys = new Set<string>();
  yaw = 0; pitch = 0; sens = 1;
  locked = false; touchMode = false;
  stealthToggle = false;
  private useDown = false; private usePressEdge = false; private attackEdge = false; private trapEdge = false; private bonusEdge = false;
  touchMove = { x: 0, z: 0 };
  pingOpen = false; pingVX = 0; pingVY = 0; pingChoice: number | null = null;
  mapHeld = false; mapToggle = false;
  onDrop: ((slot: number) => void) | null = null;
  onPingWheel: ((open: boolean) => void) | null = null;
  onLockChange: ((locked: boolean) => void) | null = null;
  onMapToggle: (() => void) | null = null;
  private el: HTMLElement | null = null;
  private handlers: [EventTarget, string, EventListener][] = [];

  attach(el: HTMLElement) {
    this.el = el;
    const on = (t: EventTarget, n: string, f: (e: never) => void) => { t.addEventListener(n, f as EventListener); this.handlers.push([t, n, f as EventListener]); };
    on(window, 'keydown', (e: KeyboardEvent) => this.key(e, true));
    on(window, 'keyup', (e: KeyboardEvent) => this.key(e, false));
    on(window, 'blur', () => { this.keys.clear(); this.useDown = false; });
    on(document, 'mousemove', (e: MouseEvent) => {
      if (!this.locked) return;
      if (this.pingOpen) { this.pingVX = Math.max(-80, Math.min(80, this.pingVX + e.movementX)); this.pingVY = Math.max(-80, Math.min(80, this.pingVY + e.movementY)); return; }
      this.look(e.movementX * 0.0022 * this.sens, e.movementY * 0.0022 * this.sens);
    });
    on(el, 'mousedown', (e: MouseEvent) => { if (e.button === 0) { if (this.locked) this.attackEdge = true; else this.request(); } });
    on(document, 'pointerlockchange', () => { this.locked = document.pointerLockElement === this.el; this.onLockChange?.(this.locked); });
    on(el, 'contextmenu', (e: Event) => e.preventDefault());
  }
  detach() { for (const [t, n, f] of this.handlers) t.removeEventListener(n, f); this.handlers = []; if (document.pointerLockElement === this.el) document.exitPointerLock(); }
  request() { if (!this.touchMode) this.el?.requestPointerLock?.(); }
  look(dx: number, dy: number) { this.yaw -= dx; this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - dy)); }

  private key(e: KeyboardEvent, down: boolean) {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (['Tab', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
    if (down) {
      if (e.repeat) return;
      this.keys.add(k);
      if (k === 'e') { this.useDown = true; this.usePressEdge = true; }
      else if (k === 'q') this.bonusEdge = true;
      else if (k === 't') this.trapEdge = true;
      else if (k === 'x') this.onDrop?.(0);
      else if (k === 'z') this.onDrop?.(1);
      else if (k === 'c') this.onDrop?.(2);
      else if (k === 'g') { this.pingOpen = true; this.pingVX = 0; this.pingVY = 0; this.onPingWheel?.(true); }
      else if (k === 'Tab') { this.mapHeld = true; this.onMapToggle?.(); }
    } else {
      this.keys.delete(k);
      if (k === 'e') this.useDown = false;
      else if (k === 'g' && this.pingOpen) {
        this.pingOpen = false; this.onPingWheel?.(false);
        if (Math.hypot(this.pingVX, this.pingVY) > 22) { const a = (Math.atan2(this.pingVX, -this.pingVY) + Math.PI * 2) % (Math.PI * 2); this.pingChoice = Math.floor(a / ((Math.PI * 2) / 5) + 0.5) % 5; }
      } else if (k === 'Tab') { this.mapHeld = false; this.onMapToggle?.(); }
    }
  }
  // touch API
  pressUse(down: boolean) { this.useDown = down; if (down) this.usePressEdge = true; }
  pressAttack() { this.attackEdge = true; }
  pressTrap() { this.trapEdge = true; }
  pressBonus() { this.bonusEdge = true; }
  toggleStealth() { this.stealthToggle = !this.stealthToggle; }

  frame(): FrameInput {
    const k = this.keys;
    let mx = (k.has('d') || k.has('ArrowRight') ? 1 : 0) - (k.has('a') || k.has('ArrowLeft') ? 1 : 0);
    let mz = (k.has('w') || k.has('ArrowUp') ? 1 : 0) - (k.has('s') || k.has('ArrowDown') ? 1 : 0);
    mx += this.touchMove.x; mz += this.touchMove.z;
    const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
    const f: FrameInput = { mx, mz, stealth: k.has('Shift') || this.stealthToggle, useHeld: this.useDown, usePress: this.usePressEdge, attack: this.attackEdge, trap: this.trapEdge, bonus: this.bonusEdge };
    this.usePressEdge = this.attackEdge = this.trapEdge = this.bonusEdge = false;
    return f;
  }
}
