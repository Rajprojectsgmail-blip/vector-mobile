/**
 * WwiseWebPlayer.js
 * 100% REAL Wwise HIRC binary graph audio player driven strictly by:
 *   ./assets/audio/wwise_engine_db.json
 * (extracted directly from Victor_SFX.bnk, Victor_Alexa.bnk, Victor_VO.bnk, Init.bnk).
 *
 * ZERO oscillators and ZERO invented sound category dictionaries!
 * Resolves exact Wwise Event Name (case-insensitive) -> Action (Play/Stop)
 * -> SwitchCntr (Robot_Vic_Stim_Switch: Stim_01..Stim_04, Robot_Vic_Head_Direction, etc.)
 * -> RanSeqCntr (shuffle without immediate repeat) -> Sound (.mp3).
 */

export function stimToWwiseSwitch(stimulated01) {
  if (stimulated01 < 0.25) return 'Stim_01';
  if (stimulated01 < 0.50) return 'Stim_02';
  if (stimulated01 < 0.75) return 'Stim_03';
  return 'Stim_04';
}

export class WwiseWebPlayer {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.78;
    this.db = null;
    this.ready = false;

    this.bufferCache = new Map();
    this.activeSources = new Map(); // eventKey -> { src, priority }
    this.lastPlayedPerContainer = new Map();
    this.stopSet = new Set();

    this.lastEvent = 'none';
    this.lastFile = '';

    this._loadDb();
  }

  async _loadDb() {
    try {
      const res = await fetch('./assets/audio/wwise_engine_db.json');
      if (!res.ok) return;
      this.db = await res.json();
      this.stopSet = new Set(this.db.stopEventsLower || []);
      this.ready = true;
    } catch (_) {}
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _pickWithoutRepeat(key, list) {
    if (!list || list.length === 0) return null;
    if (list.length === 1) return list[0];
    const prev = this.lastPlayedPerContainer.get(key);
    let chosen = list[Math.floor(Math.random() * list.length)];
    if (chosen === prev) {
      chosen = list[(list.indexOf(chosen) + 1) % list.length];
    }
    this.lastPlayedPerContainer.set(key, chosen);
    return chosen;
  }

  async _playUrl(eventKey, url, { volume = 1.0, priority = 1 } = {}) {
    if (!this.enabled || !url) return false;
    this.lastFile = url.split('/').pop();

    if (this.ctx && this.ctx.state === 'running') {
      try {
        let buf = this.bufferCache.get(url);
        if (!buf) {
          const res = await fetch(url);
          if (!res.ok) return false;
          const arr = await res.arrayBuffer();
          buf = await this.ctx.decodeAudioData(arr);
          if (this.bufferCache.size > 180) {
            this.bufferCache.delete(this.bufferCache.keys().next().value);
          }
          this.bufferCache.set(url, buf);
        }
        const src = this.ctx.createBufferSource();
        const gain = this.ctx.createGain();
        src.buffer = buf;
        gain.gain.value = Math.max(0, Math.min(1, this.volume * volume));
        src.connect(gain);
        gain.connect(this.ctx.destination);
        this.activeSources.set(eventKey, { src, priority });
        src.onended = () => {
          const cur = this.activeSources.get(eventKey);
          if (cur && cur.src === src) this.activeSources.delete(eventKey);
        };
        src.start(0);
        return true;
      } catch (_) {}
    }

    try {
      const el = new Audio(url);
      el.volume = Math.max(0, Math.min(1, this.volume * volume));
      await el.play();
      return true;
    } catch (_) {
      return false;
    }
  }

  stopAll() {
    for (const { src } of this.activeSources.values()) {
      try { src.stop(); } catch (_) {}
    }
    this.activeSources.clear();
  }

  /**
   * Play an exact Wwise Event Name (e.g. "Play__Robot_Vic_Sfx__Wake_Word_On"
   * or "Play__Robot_Vic_Sfx__Scrn_Curious") using parsed HIRC switch containers.
   */
  async playEvent(eventName, { stimulated = 0.5, switches = {}, volume = 1.0, priority = 2 } = {}) {
    if (!this.ready || !this.db || !eventName) return false;
    const lower = eventName.toLowerCase();

    // Handle Stop__* Wwise events cleanly
    if (this.stopSet.has(lower) || lower.startsWith('stop__')) {
      this.lastEvent = eventName;
      const stem = lower.replace(/^stop__/, '').replace(/_stop$/, '');
      for (const [k, obj] of this.activeSources.entries()) {
        if (k.includes(stem)) {
          try { obj.src.stop(); } catch (_) {}
          this.activeSources.delete(k);
        }
      }
      return true;
    }

    const canonical = this.db.eventsLower?.[lower];
    if (!canonical) return false;
    const node = this.db.events?.[canonical];
    if (!node) return false;

    this.lastEvent = canonical;

    let pool = node.urls || [];
    if (node.type === 'switch' && node.branches) {
      const group = node.group || '';
      let swVal = switches[group] || null;
      if (!swVal && group === 'Robot_Vic_Stim_Switch') {
        swVal = stimToWwiseSwitch(stimulated);
      }
      if (swVal && node.branches[swVal]?.length) {
        pool = node.branches[swVal];
      } else if (node.default && node.branches[node.default]?.length) {
        pool = node.branches[node.default];
      }
    }

    const url = this._pickWithoutRepeat(lower, pool);
    if (!url) return false;
    return this._playUrl(lower, url, { volume, priority });
  }
}
