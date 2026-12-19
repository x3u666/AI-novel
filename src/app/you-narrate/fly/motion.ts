import type { HeroMood } from '@/lib/narrator-mode';

// Depth is positive towards the camera. Angles are in radians.
const moods = {
  calm:       { tempo: 0.85, depth: 0,     tilt: 0,     wing: 0.31, alarm: 0,    rub: 0.17, smile: 1 },
  curiosity:  { tempo: 1.05, depth: 0.48,  tilt: 0.09,  wing: 0.25, alarm: 0,    rub: 0.22, smile: 1.3 },
  excitement: { tempo: 1.45, depth: 0.62,  tilt: -0.04, wing: 0.43, alarm: 0,    rub: 0.32, smile: 2 },
  vigilance:  { tempo: 0.95, depth: -0.23, tilt: -0.07, wing: 0.53, alarm: 0.33, rub: 0.08, smile: 0.15 },
  fear:       { tempo: 1.26, depth: -0.55, tilt: 0.04,  wing: 0.72, alarm: 0.68, rub: 0.1,  smile: -1.2 },
  panic:      { tempo: 1.7,  depth: -0.82, tilt: 0,     wing: 0.86, alarm: 1,    rub: 0.14, smile: -2 },
  doubt:      { tempo: 0.92, depth: -0.06, tilt: 0.29,  wing: 0.29, alarm: 0,    rub: 0.39, smile: -0.55 },
  relief:     { tempo: 0.64, depth: -0.08, tilt: -0.12, wing: 0.13, alarm: 0,    rub: 0.09, smile: 1.7 },
} satisfies Record<HeroMood, object>;

const { sin } = Math;
function ease(progress: number) {
  const x = Math.min(1, progress);
  return x * x * (3 - 2 * x);
}

// Start in the confirmed pose, including when restoring a saved story.
// Only a change of mood starts an accent. The gesture clock never restarts.
export function createMotion(initial: HeroMood) {
  let mood = initial;
  let elapsed = Infinity;
  let accent = 0;
  let startAccent = 0;
  let phase = 0;
  let from = moods[mood];
  const current = { ...from };
  const keys = Object.keys(current) as (keyof typeof current)[];

  return function advance(next: HeroMood, seconds: number, reduced = false) {
    if (reduced) {
      elapsed = Infinity;
    } else if (next !== mood) {
      from = { ...current };
      startAccent = accent;
      elapsed = 0;
    }
    mood = next;
    const target = moods[mood];
    const dt = reduced ? 0 : Math.min(seconds, 0.1);
    elapsed += dt;
    const blend = ease(elapsed / 0.46);
    const attack = ease(elapsed / 0.36);
    accent = (startAccent * (1 - attack) + attack) * (1 - ease(elapsed / 1.15));
    for (const key of keys) {
      current[key] = blend === 1 ? target[key] : from[key] + (target[key] - from[key]) * blend;
    }

    const { tempo, depth, alarm, wing, tilt, rub, smile } = current;
    phase += dt * tempo;
    const t = reduced ? 0 : phase;
    const glance = sin(1.09 * t + 0.48 * sin(0.73 * t)) ** 7;
    const flutter = sin(6.4 * t + 0.7 * sin(2.1 * t));
    const grooming = 0.54 + 0.46 * sin(2.15 * t);
    const shake = alarm ** 2 * sin(21 * t);
    return {
      x: shake * 0.045 + 0.026 * sin(1.7 * t),
      y: -0.075 - 0.11 * Math.max(0, depth) + (0.03 + 0.025 * tempo) * sin(2.9 * t)
        + accent * (alarm * 0.13 - 0.075),
      z: depth * (1 + 0.68 * accent) + 0.05 * sin(1.9 * t),
      turn: glance * (0.34 + 0.21 * alarm) + shake * 0.04,
      nod: 0.045 * sin(2.6 * t) + depth * 0.11 + 0.18 * accent * (1 - 2 * alarm),
      tilt: tilt * (1 + 0.45 * accent) + 0.045 * sin(1.67 * t) + shake * 0.065,
      wing: wing + (0.04 + 0.075 * alarm) * flutter + 0.18 * accent,
      sweep: 0.16 + (0.085 + 0.26 * alarm) * flutter,
      feeler: 0.18 * sin(4.5 * t + sin(1.4 * t)) + 0.18 * accent - 0.4 * alarm,
      twitch: 0.09 * sin(8.7 * t) * sin(2.1 * t),
      rub: rub * (grooming + 0.36 * accent) * sin(12 * t + 0.9 * sin(2.4 * t)),
      reach: -0.11 + alarm * 0.84 + 0.13 * accent,
      pupil: 1 - alarm * 0.36 + 0.08 * depth,
      smile,
    };
  };
}

export type FlyPose = ReturnType<ReturnType<typeof createMotion>>;
