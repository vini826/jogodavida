let ctx: AudioContext | null = null;
let enabled = (() => {
  try { return localStorage.getItem('jdv_sound') !== 'off'; } catch { return true; }
})();

export function soundEnabled() { return enabled; }
export function setSoundEnabled(v: boolean) {
  enabled = v;
  try { localStorage.setItem('jdv_sound', v ? 'on' : 'off'); } catch { /* sem storage */ }
}

function tone(freq: number, ms: number, delay = 0, type: OscillatorType = 'sine', gain = 0.12) {
  if (!enabled) return;
  try {
    ctx ??= new AudioContext();
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
    o.connect(g).connect(ctx.destination);
    o.start(t); o.stop(t + ms / 1000);
  } catch { /* audio indisponível */ }
}

export function spinSound() { tone(320, 90, 0, 'square', 0.05); tone(420, 90, 0.1, 'square', 0.05); tone(540, 120, 0.2, 'square', 0.06); }
export function winSound() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 160, i * 0.09)); }
export function loseSound() { [400, 300, 220].forEach((f, i) => tone(f, 180, i * 0.11, 'sawtooth', 0.06)); }
export function clickSound() { tone(700, 50, 0, 'sine', 0.06); }
export function cardSound() { tone(880, 120, 0); tone(1174, 180, 0.1); }

export function vibrate(pattern: number | number[] = 60) {
  if (!enabled) return;
  try { navigator.vibrate?.(pattern); } catch { /* sem vibração */ }
}
