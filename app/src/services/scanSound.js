/**
 * Scan feedback the manager can hear and feel without looking at the screen
 * (#55, step 5). Tones come from scanFeedback() in helpers/apothiki.js.
 *
 * Browsers only allow sound after a user gesture, so the AudioContext is
 * created lazily on the first scan (which follows a tap on "Start camera" or
 * a key press). Failing silently is right here: no sound must never stop a
 * check-in.
 */
const TONES = {
  ok: [[880, 0.08]],
  crate: [[660, 0.08], [990, 0.12]],
  warn: [[440, 0.12], [440, 0.12]],
  error: [[220, 0.18], [220, 0.18]],
};

const VIBRATE = { ok: 40, crate: [40, 40, 40], warn: [80, 60, 80], error: [200, 80, 200] };

let ctx = null;

export function playScanTone(tone) {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    let t = ctx.currentTime;
    for (const [freq, dur] of TONES[tone] ?? TONES.error) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.2, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur);
      t += dur + 0.05;
    }
  } catch {
    // No audio available: the banner still shows the result.
  }
  try {
    navigator.vibrate?.(VIBRATE[tone] ?? VIBRATE.error);
  } catch {
    // Vibration unsupported (iOS): fine.
  }
}
