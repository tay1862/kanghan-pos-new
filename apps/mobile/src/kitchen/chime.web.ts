export function kitchenChime() {
  const Audio = globalThis.AudioContext ??
    (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Audio) return undefined;
  let output: AudioContext | undefined;
  async function play() {
    if (output?.state !== 'running' || document.hidden) return;
    const oscillator = output.createOscillator();
    const level = output.createGain();
    const at = output.currentTime;
    oscillator.frequency.value = 830;
    level.gain.setValueAtTime(0.001, at);
    level.gain.exponentialRampToValueAtTime(0.1, at + 0.01);
    level.gain.exponentialRampToValueAtTime(0.001, at + 0.12);
    oscillator.connect(level).connect(output.destination);
    oscillator.addEventListener('ended', () => { oscillator.disconnect(); level.disconnect(); }, { once: true });
    oscillator.start(at);
    oscillator.stop(at + 0.13);
  }
  return {
    async start() {
      output ??= new Audio();
      await output.resume();
      const active = output?.state === 'running';
      if (active) await play();
      return active;
    },
    play,
    close() {
      if (output) void output.close().catch(() => {});
      output = undefined;
    },
  };
}
