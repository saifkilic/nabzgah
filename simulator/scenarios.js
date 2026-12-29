export const SCENARIOS = {

  normal_rest: {
    label: 'Normal rest (HR/SpO2/temp near baseline, no movement)',
    duration: 60,
  },
  normal_walk: {
    label: 'Normal walk (HR up about 25 bpm, steps increase)',
    duration: 60,
  },
  sleep: {
    label: 'Sleep (HR slightly below baseline, no movement)',
    duration: 60,
  },
  benign_exercise: {
    label: 'HR 150 while running (must NOT alert)',
    duration: 120,
  },
  garbage: {
    label: 'Sensor garbage (HR or SpO2 = 0, stored as invalid)',
    duration: 90,
  },

  tachycardia: {
    label: 'HR 150-175 at rest (sustained tachycardia)',
    duration: 150,
  },
  hypoxia: {
    label: 'SpO2 falls from 97 to 86 over 60 s',
    duration: 150,
  },
  fever: {
    label: 'Temperature climbs to 39.5 C',
    duration: 210,
  },
  fall: {
    label: 'Walking, then collapse: steps stop, HR spikes',
    duration: 180,
  },
  combined_critical: {
    label: 'Tachycardia + hypoxia at the same time (critical)',
    duration: 150,
  },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function activityTargets(activity) {
  if (activity === 'sleep') return { hr: -5, stepRate: 0 };
  if (activity === 'walk') return { hr: 25, stepRate: 1.5 };
  if (activity === 'run') return { hr: 55, stepRate: 3 };
  return { hr: 0, stepRate: 0 };
}

export function nextReading(dev, nowMs, rng = Math.random) {

  if (!dev.scenario && nowMs > dev.activityUntil) {
    const r = rng();
    if (r < 0.78) {
      dev.activity = 'rest';
      dev.activityUntil = nowMs + 10000;
    } else if (r < 0.94) {
      dev.activity = 'walk';
      dev.activityUntil = nowMs + 20000 + rng() * 40000;
    } else {
      dev.activity = 'run';
      dev.activityUntil = nowMs + 15000 + rng() * 25000;
    }
  }

  const jitter = (amp) => (rng() * 2 - 1) * amp;
  let hr;
  let spo2;
  let temp;
  let stepRate;

  if (dev.scenario) {
    const name = dev.scenario.name;
    const t = (nowMs - dev.scenario.startedAt) / 1000;
    dev.activity = name === 'benign_exercise' ? 'run' : 'rest';
    stepRate = 0;

    if (name === 'normal_rest') {
      hr = dev.baseHr + jitter(3);
      spo2 = clamp(dev.baseSpo2 + jitter(0.4), 94, 100);
      temp = clamp(dev.baseTemp + jitter(0.08), 35.8, 37.2);
      stepRate = 0;
    } else if (name === 'normal_walk') {
      hr = dev.baseHr + 25 + jitter(4);
      spo2 = clamp(dev.baseSpo2 + jitter(0.5), 94, 100);
      temp = clamp(dev.baseTemp + 0.15 + jitter(0.08), 36.0, 37.4);
      stepRate = 1.5;
    } else if (name === 'sleep') {
      hr = Math.max(45, dev.baseHr - 6 + jitter(2));
      spo2 = clamp(dev.baseSpo2 + jitter(0.4), 94, 100);
      temp = clamp(dev.baseTemp - 0.25 + jitter(0.06), 35.8, 37.0);
      stepRate = 0;
    } else if (name === 'tachycardia') {
      hr = 162 + jitter(12);
      spo2 = clamp(dev.baseSpo2 + jitter(0.6), 95, 100);
      temp = clamp(dev.baseTemp + jitter(0.1), 36.0, 37.2);
    } else if (name === 'combined_critical') {
      hr = 162 + jitter(12);
      spo2 = clamp(t < 60 ? 97 - (11 * t) / 60 : 86 + jitter(0.4), 80, 100);
      temp = clamp(dev.baseTemp + jitter(0.1), 36.0, 37.2);
    } else if (name === 'hypoxia') {
      spo2 = t < 60 ? 97 - (11 * t) / 60 : 86 + jitter(0.4);
      spo2 = clamp(spo2, 80, 100);
      hr = dev.baseHr + 12 + jitter(4);
      temp = clamp(dev.baseTemp + jitter(0.1), 36.0, 37.4);
    } else if (name === 'fever') {
      temp = t < 60 ? 36.7 + ((39.5 - 36.7) * t) / 60 : 39.5 + jitter(0.08);
      hr = dev.baseHr + 16 + jitter(5);
      spo2 = clamp(dev.baseSpo2 + jitter(0.5), 95, 100);
    } else if (name === 'fall') {
      if (t < 10) {

        hr = dev.baseHr + 35 + jitter(5);
        stepRate = 2;
        spo2 = clamp(dev.baseSpo2 + jitter(0.5), 95, 100);
        temp = clamp(dev.baseTemp + jitter(0.1), 36.0, 37.4);
      } else {

        hr = 162 + jitter(12);
        stepRate = 0;
        spo2 = clamp(dev.baseSpo2 + jitter(0.6), 94, 100);
        temp = clamp(dev.baseTemp + jitter(0.1), 36.0, 37.4);
      }
    } else if (name === 'benign_exercise') {
      hr = 150 + jitter(4);
      stepRate = 3;
      spo2 = clamp(96.5 + jitter(0.6), 95, 99);
      temp = clamp(dev.baseTemp + 0.25 + jitter(0.08), 36.2, 37.6);
    }
  }

  if (hr == null) {

    const target = activityTargets(dev.activity);
    const hrTarget = dev.baseHr + target.hr;
    dev.hr = dev.hr + (hrTarget - dev.hr) * 0.25 + jitter(1.8);
    dev.hr = clamp(dev.hr, 45, 145);
    dev.spo2 = dev.spo2 + (dev.baseSpo2 - dev.spo2) * 0.3 + jitter(0.25);
    dev.spo2 = clamp(dev.spo2, 94, 100);
    dev.temp = dev.temp + (dev.baseTemp - dev.temp) * 0.2 + jitter(0.04);
    dev.temp = clamp(dev.temp, 35.8, 37.4);
    stepRate = target.stepRate;
    hr = dev.hr;
    spo2 = dev.spo2;
    temp = dev.temp;
  }

  if (stepRate > 0) {
    dev.steps += Math.max(1, Math.round(stepRate + jitter(0.5)));
  }

  return {
    hr: Math.round(clamp(hr, 25, 200)),
    spo2: Math.round(clamp(spo2, 50, 100)),
    temp: Math.round(clamp(temp, 30, 43) * 10) / 10,
    steps: dev.steps,
  };
}
