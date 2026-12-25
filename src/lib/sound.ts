export type SoundKind = 'move' | 'capture' | 'castle' | 'check' | 'success' | 'error';

const KEY = 'amusnaw.sound.v1';
let sharedCtx: AudioContext | null = null;

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore storage errors
  }
}

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function tone(
  ctx: AudioContext,
  offset: number,
  f0: number,
  f1: number,
  dur: number,
  peak: number,
  type: OscillatorType = 'triangle',
): void {
  const now = ctx.currentTime + offset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, f1), now + dur);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peak, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + dur + 0.01);
}

export function playSound(kind: SoundKind): void {
  if (!isSoundEnabled()) return;
  const ctx = getCtx();
  if (!ctx) return;
  switch (kind) {
    case 'move':
      tone(ctx, 0, 270, 130, 0.06, 0.13, 'triangle');
      tone(ctx, 0, 540, 250, 0.02, 0.04, 'sine');
      break;
    case 'capture':
      tone(ctx, 0, 350, 110, 0.085, 0.17, 'triangle');
      tone(ctx, 0, 880, 310, 0.03, 0.065, 'square');
      break;
    case 'castle':
      tone(ctx, 0, 260, 125, 0.06, 0.12, 'triangle');
      tone(ctx, 0.075, 300, 145, 0.06, 0.11, 'triangle');
      break;
    case 'check':
      tone(ctx, 0, 523.25, 493.88, 0.14, 0.1, 'sine');
      tone(ctx, 0.04, 659.25, 622.25, 0.16, 0.06, 'sine');
      break;
    case 'success':
      tone(ctx, 0, 440, 440, 0.09, 0.1, 'sine');
      tone(ctx, 0.08, 659.25, 659.25, 0.18, 0.11, 'sine');
      break;
    case 'error':
      tone(ctx, 0, 200, 140, 0.12, 0.1, 'sawtooth');
      break;
  }
}
