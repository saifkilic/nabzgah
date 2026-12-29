import { config } from './config.js';

const DISCLAIMER = 'AI-assisted risk indication, not a diagnosis.';

function templateSummary({ condition, severity, vitals, birthYear }) {
  const last = vitals[vitals.length - 1] || {};
  const hr = last.hr != null ? Math.round(last.hr) : 'n/a';
  const spo2 = last.spo2 != null ? Math.round(last.spo2) : 'n/a';
  const temp = last.temp != null ? Number(last.temp).toFixed(1) : 'n/a';
  const map = {
    tachycardia: {
      possible_conditions: ['Sustained resting tachycardia', 'Stress or anxiety', 'Cardiac arrhythmia'],
      recommended_action: 'Check the patient, repeat vitals and dispatch a clinician if the high heart rate continues.',
    },
    hypoxia: {
      possible_conditions: ['Hypoxemia', 'Respiratory distress', 'Sensor placement problem'],
      recommended_action: 'Check breathing and oxygen saturation now; dispatch a clinician immediately.',
    },
    fever: {
      possible_conditions: ['Fever / infection', 'Recent physical exertion', 'Heat exposure'],
      recommended_action: 'Confirm temperature, check hydration and dispatch a clinician if fever persists.',
    },
    composite_critical: {
      possible_conditions: ['Cardiorespiratory deterioration', 'Fall with no movement', 'Collapse'],
      recommended_action: 'Treat as critical. Dispatch the nearest team and contact the on-site responder now.',
    },
  };
  const base = map[condition] || map.tachycardia;
  return {
    possible_conditions: base.possible_conditions,
    severity,
    recommended_action: base.recommended_action,
    confidence_note: `Rule-based summary. Latest: HR ${hr} bpm, SpO2 ${spo2}%, temp ${temp} C.` +
      (birthYear ? ` Patient birth year ${birthYear}.` : '') + ' ' + DISCLAIMER,
    source: 'template',
  };
}

function stripJson(text) {
  let t = String(text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) t = t.slice(start, end + 1);
  return JSON.parse(t);
}

export async function summarizeAlert({ condition, severity, vitals, birthYear, deviceId }) {
  const fallback = templateSummary({ condition, severity, vitals, birthYear });
  if (!config.aiKey) return fallback;

  const compact = vitals.slice(-30).map((v) => ({
    ts: v.ts, hr: v.hr, spo2: v.spo2, temp: v.temp, steps: v.steps,
  }));
  const prompt = [
    'You are a clinical decision-support assistant for a remote patient monitoring system.',
    'Return JSON only with keys: possible_conditions (array of short strings), severity, recommended_action, confidence_note.',
    'Never give a diagnosis. Say it is an indication only.',
    `Condition: ${condition}. Severity: ${severity}. Device: ${deviceId}. Birth year: ${birthYear ?? 'unknown'}.`,
    `Last 5 minutes of vitals (oldest first): ${JSON.stringify(compact)}`,
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(config.aiEndpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.aiKey}`,
      },
      body: JSON.stringify({
        model: config.aiModel,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'Reply with valid JSON only. No diagnosis, indication only.' },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      throw new Error(`${config.aiProvider} http ${resp.status}: ${body.slice(0, 200)}`);
    }
    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content;
    const parsed = stripJson(content);
    return {
      possible_conditions: Array.isArray(parsed.possible_conditions) ? parsed.possible_conditions : fallback.possible_conditions,
      severity: parsed.severity || severity,
      recommended_action: parsed.recommended_action || fallback.recommended_action,
      confidence_note: (parsed.confidence_note || '') + ' ' + DISCLAIMER,
      source: config.aiProvider,
    };
  } catch (err) {
    console.warn(`[ai] ${config.aiProvider} failed, using template:`, err.message);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
