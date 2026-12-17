import type { Keyframe } from "@clipcraft/timeline-schema";

function applyEasing(t: number, easing: Keyframe["easing"]): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (easing) {
    case "ease-in-out":
      return clamped < 0.5
        ? 2 * clamped * clamped
        : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
    case "spring": {
     
      const c4 = (2 * Math.PI) / 3;
      return clamped === 0
        ? 0
        : clamped === 1
          ? 1
          : Math.pow(2, -10 * clamped) * Math.sin((clamped * 10 - 0.75) * c4) +
            1;
    }
    case "linear":
    default:
      return clamped;
  }
}

/**
 * Evaluates a sorted list of keyframes at a local clip timestamp (`localTime`).
 */
export function evaluateKeyframes(
  keyframes: Keyframe[],
  localTime: number,
  fallback = 1,
): number {
  if (!keyframes || keyframes.length === 0) return fallback;

  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;

  if (localTime <= first.time) return first.value;
  if (localTime >= last.time) return last.value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const curr = sorted[i]!;
    const next = sorted[i + 1]!;

    if (localTime >= curr.time && localTime <= next.time) {
      const span = next.time - curr.time;
      if (span <= 0) return next.value;
      const rawProgress = (localTime - curr.time) / span;
      const eased = applyEasing(rawProgress, next.easing);
      return curr.value + (next.value - curr.value) * eased;
    }
  }

  return last.value;
}
