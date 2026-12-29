const num = (name, def) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) ? v : def;
};

export const faults = {
  duplicate: num('FAULT_DUPLICATE', 0.05),
  outOfOrder: num('FAULT_OUT_OF_ORDER', 0.05),
  garbage: num('FAULT_GARBAGE', 0.01),
  late: num('FAULT_LATE', 0.00015),
  offlineMinS: num('FAULT_OFFLINE_MIN_S', 120),
  offlineMaxS: num('FAULT_OFFLINE_MAX_S', 1200),
  clockDrift: num('FAULT_CLOCK_DRIFT', 0.03),
};

export function chance(p, rng = Math.random) {
  return rng() < p;
}

export function randInt(lo, hi, rng = Math.random) {
  return Math.floor(lo + rng() * (hi - lo + 1));
}

export function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
