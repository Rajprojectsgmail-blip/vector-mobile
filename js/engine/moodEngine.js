/**
 * MoodEngine — faithful port of engine/moodSystem/moodManager.cpp
 * Implements exact TimeRatio & ValueSlope decay graphs, per-event repetition
 * penalty interpolation, value clamping, and GetSimpleMood() thresholds.
 */

import { MOOD_CONFIG, EMOTION_EVENTS } from '../config/vectorConfigs.js';

function evalCurve(nodes, x) {
  if (!nodes || nodes.length === 0) return 0;
  if (x <= nodes[0].x) return nodes[0].y;
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1];
    const b = nodes[i];
    if (x <= b.x) {
      const span = b.x - a.x;
      if (span <= 1e-6) return b.y;
      const t = (x - a.x) / span;
      return a.y + (b.y - a.y) * t;
    }
  }
  return nodes[nodes.length - 1].y;
}

export class MoodEngine {
  constructor() {
    this.values = {
      Happy: 0.15,
      Confident: 0.2,
      Social: 0.1,
      Stimulated: 0.55,
      Trust: 0.35,
    };
    this.anchors = {}; // For TimeRatio decay: { value, time }
    this.lastEventTime = {}; // For repetition penalty
    this.elapsed_s = 0;
    this.lastSimpleMood = this.getSimpleMood();
    this.lastEventName = 'Init';
    this.onTransition = null;
    this.onEvent = null;
    this.emotionEvents = { ...EMOTION_EVENTS };
    this.decayGraphs = { ...MOOD_CONFIG.decayGraphs };
    this.valueRanges = { ...MOOD_CONFIG.valueRanges };
    this.defaultRepetitionPenalty = MOOD_CONFIG.defaultRepetitionPenalty;

    for (const type of MOOD_CONFIG.emotionTypes) {
      this.anchors[type] = { value: this.values[type], time: 0 };
    }
  }

  applyRealConfigs(realConfigs) {
    if (!realConfigs) return;
    if (realConfigs.emotionEvents && Object.keys(realConfigs.emotionEvents).length > 0) {
      this.emotionEvents = { ...this.emotionEvents, ...realConfigs.emotionEvents };
    }
    if (realConfigs.moodConfig) {
      const mc = realConfigs.moodConfig;
      if (Array.isArray(mc.decayGraphs)) {
        for (const g of mc.decayGraphs) {
          this.decayGraphs[g.emotionType] = { graphType: g.graphType, nodes: g.nodes };
        }
      }
      if (Array.isArray(mc.valueRanges)) {
        for (const vr of mc.valueRanges) {
          this.valueRanges[vr.emotionType] = { min: vr.min, max: vr.max };
        }
      }
      if (mc.defaultRepetitionPenalty?.nodes) {
        this.defaultRepetitionPenalty = mc.defaultRepetitionPenalty.nodes;
      }
    }
  }

  _clamp(type, val) {
    const range = this.valueRanges[type] || { min: -1.0, max: 1.0 };
    return Math.max(range.min, Math.min(range.max, val));
  }

  triggerEmotionEvent(eventName, scale = 1.0) {
    const def = this.emotionEvents[eventName];
    if (!def) return;

    const now = this.elapsed_s;
    let penalty = 1.0;
    if (this.lastEventTime[eventName] !== undefined) {
      const dtSinceLast = now - this.lastEventTime[eventName];
      const curve = def.repetitionPenalty || this.defaultRepetitionPenalty;
      penalty = Math.max(0, Math.min(1, evalCurve(curve, dtSinceLast)));
    }
    this.lastEventTime[eventName] = now;

    for (const aff of def.affectors) {
      const type = aff.emotionType;
      const delta = aff.value * penalty * scale;
      if (Math.abs(delta) < 1e-5) continue;
      this.values[type] = this._clamp(type, this.values[type] + delta);
      // Reset TimeRatio anchor when emotion moves meaningfully
      if (Math.abs(delta) > 0.01) {
        this.anchors[type] = { value: this.values[type], time: now };
      }
    }

    this.lastEventName = eventName;
    if (this.onEvent) this.onEvent(eventName, this.getSnapshot());
    this._checkSimpleMoodTransition();
  }

  update(dt_s) {
    const dt = Math.min(dt_s, 0.25);
    this.elapsed_s += dt;

    for (const type of MOOD_CONFIG.emotionTypes) {
      const graph = MOOD_CONFIG.decayGraphs[type] || MOOD_CONFIG.decayGraphs.default;
      const val = this.values[type];

      if (graph.graphType === 'TimeRatio') {
        const anchor = this.anchors[type];
        const age_s = this.elapsed_s - anchor.time;
        const ratio = Math.max(0, Math.min(1, evalCurve(graph.nodes, age_s)));
        this.values[type] = this._clamp(type, anchor.value * ratio);
      } else if (graph.graphType === 'ValueSlope') {
        // y is decay per _minute_ toward zero (never crosses zero)
        const ratePerMin = evalCurve(graph.nodes, Math.abs(val));
        const dec = (ratePerMin / 60.0) * dt;
        if (val > 0) {
          this.values[type] = Math.max(0, val - dec);
        } else if (val < 0) {
          this.values[type] = Math.min(0, val + dec);
        }
      }
    }

    this._checkSimpleMoodTransition();
  }

  /**
   * Exact port of MoodManager::GetSimpleMood(float stimulated, float confident)
   */
  getSimpleMood() {
    const { lowStimMax, frustratedConfidentMin, medStimMax } = MOOD_CONFIG.simpleMoodThresholds;
    const stim = this.values.Stimulated;
    const conf = this.values.Confident;
    if (stim <= lowStimMax) return 'LowStim';
    if (conf < frustratedConfidentMin) return 'Frustrated';
    if (stim <= medStimMax) return 'MedStim';
    return 'HighStim';
  }

  /**
   * Higher-level display mood label derived from Vector's exact emotions
   */
  getDominantEmotionLabel() {
    const sm = this.getSimpleMood();
    if (sm === 'LowStim') return 'Sleepy';
    if (sm === 'Frustrated') return 'Annoyed';
    if (this.values.Happy > 0.55) return 'Happy';
    if (this.values.Social > 0.45) return 'Curious';
    if (sm === 'HighStim') return 'Alert';
    return 'Calm';
  }

  _checkSimpleMoodTransition() {
    const curr = this.getSimpleMood();
    if (curr !== this.lastSimpleMood) {
      const prev = this.lastSimpleMood;
      this.lastSimpleMood = curr;
      if (this.onTransition) this.onTransition(prev, curr, this.getSnapshot());
    }
  }

  setEmotionManual(type, value) {
    if (!(type in this.values)) return;
    this.values[type] = this._clamp(type, value);
    this.anchors[type] = { value: this.values[type], time: this.elapsed_s };
    this._checkSimpleMoodTransition();
  }

  getAudioParameters() {
    return {
      Robot_Vic_Stimulation: this.values.Stimulated,
      Robot_Vic_Held_Trust: this.values.Trust,
    };
  }

  getSnapshot() {
    return {
      values: { ...this.values },
      simpleMood: this.getSimpleMood(),
      dominant: this.getDominantEmotionLabel(),
      lastEvent: this.lastEventName,
    };
  }
}
