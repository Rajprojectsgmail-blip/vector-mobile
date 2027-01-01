/**
 * MoodManager.js
 * Loads real mood_config.json + all 11 real emotionevents/*.json from ./assets/config/.
 * Implements exact TimeRatio & ValueSlope decay curves and per-event repetition penalties.
 */

function stripComments(txt) {
  return txt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function evalCurve(nodes, x) {
  if (!nodes || nodes.length === 0) return 0;
  if (x <= nodes[0].x) return nodes[0].y;
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1];
    const b = nodes[i];
    if (x <= b.x) {
      const span = b.x - a.x;
      return span <= 1e-6 ? b.y : a.y + (b.y - a.y) * ((x - a.x) / span);
    }
  }
  return nodes[nodes.length - 1].y;
}

const EVENT_FILES = [
  'action_events.json', 'charger_events.json', 'cliff_events.json',
  'cube_events.json', 'face_events.json', 'game_events.json',
  'interaction_events.json', 'reaction_events.json', 'system_events.json',
  'utility_events.json', 'voice_events.json',
];

export const EMOTION_TYPES = ['Happy', 'Confident', 'Social', 'Stimulated', 'Trust'];

export class MoodManager {
  constructor() {
    this.values = { Happy: 0.15, Confident: 0.2, Social: 0.1, Stimulated: 0.55, Trust: 0.35 };
    this.anchors = {};
    this.lastEventTime = {};
    this.elapsed_s = 0;
    this.decayGraphs = {};
    this.valueRanges = {
      Happy: { min: -1, max: 1 },
      Confident: { min: -1, max: 1 },
      Social: { min: -1, max: 1 },
      Stimulated: { min: 0, max: 1 },
      Trust: { min: 0, max: 1 },
    };
    this.defaultPenalty = [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 10, y: 1 }];
    this.events = {};
    this.lastEventName = 'Init';
    this.ready = false;

    for (const t of EMOTION_TYPES) {
      this.anchors[t] = { value: this.values[t], time: 0 };
    }
  }

  async load() {
    const fetchJson = async (url) => {
      const r = await fetch(url);
      if (!r.ok) return null;
      return JSON.parse(stripComments(await r.text()));
    };
    const mc = await fetchJson('./assets/config/mood_config.json');
    if (mc) {
      for (const g of mc.decayGraphs || []) {
        this.decayGraphs[g.emotionType] = { graphType: g.graphType, nodes: g.nodes };
      }
      for (const vr of mc.valueRanges || []) {
        this.valueRanges[vr.emotionType] = { min: vr.min, max: vr.max };
      }
      if (mc.defaultRepetitionPenalty?.nodes) {
        this.defaultPenalty = mc.defaultRepetitionPenalty.nodes;
      }
    }
    await Promise.all(
      EVENT_FILES.map(async (fn) => {
        const d = await fetchJson(`./assets/config/emotionevents/${fn}`);
        if (!d) return;
        for (const ev of d.emotionEvents || []) {
          this.events[ev.name] = {
            affectors: ev.emotionAffectors || [],
            repetitionPenalty: ev.repetitionPenalty?.nodes || null,
          };
        }
      })
    );
    this.ready = true;
  }

  _clamp(type, v) {
    const r = this.valueRanges[type] || { min: -1, max: 1 };
    return Math.max(r.min, Math.min(r.max, v));
  }

  triggerEvent(name, scale = 1.0) {
    const def = this.events[name];
    if (!def) return;
    const now = this.elapsed_s;
    let penalty = 1.0;
    if (this.lastEventTime[name] !== undefined) {
      const dt = now - this.lastEventTime[name];
      penalty = Math.max(0, Math.min(1, evalCurve(def.repetitionPenalty || this.defaultPenalty, dt)));
    }
    this.lastEventTime[name] = now;
    for (const aff of def.affectors) {
      const t = aff.emotionType;
      if (!(t in this.values)) continue;
      const d = aff.value * penalty * scale;
      if (Math.abs(d) < 1e-5) continue;
      this.values[t] = this._clamp(t, this.values[t] + d);
      if (Math.abs(d) > 0.01) this.anchors[t] = { value: this.values[t], time: now };
    }
    this.lastEventName = name;
  }

  setEmotion(type, val) {
    if (!(type in this.values)) return;
    this.values[type] = this._clamp(type, val);
    this.anchors[type] = { value: this.values[type], time: this.elapsed_s };
  }

  update(dt_s) {
    const dt = Math.min(dt_s, 0.25);
    this.elapsed_s += dt;
    for (const t of EMOTION_TYPES) {
      const g = this.decayGraphs[t] || this.decayGraphs.default;
      if (!g) continue;
      if (g.graphType === 'TimeRatio') {
        const a = this.anchors[t];
        const ratio = Math.max(0, Math.min(1, evalCurve(g.nodes, this.elapsed_s - a.time)));
        this.values[t] = this._clamp(t, a.value * ratio);
      } else if (g.graphType === 'ValueSlope') {
        const rateMin = evalCurve(g.nodes, Math.abs(this.values[t]));
        const dec = (rateMin / 60) * dt;
        this.values[t] = this.values[t] > 0 ? Math.max(0, this.values[t] - dec) : Math.min(0, this.values[t] + dec);
      }
    }
  }
}
