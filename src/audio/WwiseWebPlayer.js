/**
 * WwiseWebPlayer.js
 * 100% REAL sample playback engine using extracted Anki Vector audio clips (.mp3)
 * converted from kercre123/victor-audio-assets (Victor_SFX.bnk + victor_linux/*.wem).
 *
 * ZERO oscillators (createOscillator count = 0). Uses Web Audio API ONLY for
 * AudioBuffer sample decoding & playback (with HTMLAudioElement fallback for iOS).
 * Supports Wwise-style event playback, mood switch routing, priority/interrupt rules,
 * and first-tap unlock.
 */

const CATEGORY_MAP = {
  wake_chime: 'wake',
  chirp_curious: 'curious',
  chirp_greet: 'greeting',
  happy_trill: 'happy',
  pet_start: 'pet_start',
  pet_purr: 'pet_purr',
  ack_chirp: 'ack',
  ack_soft: 'idle',
  annoyed_grunt: 'angry',
  alert_startle: 'startle',
  obstacle_chirp: 'obstacle',
  dizzy_warble: 'dizzy',
  determined_blip: 'determined',
  idle_blip: 'idle',
  charger_dock: 'charger',
  sleep_yawn: 'sleep_in',
  sleep_snore: 'sleep_snore',
};

export class WwiseWebPlayer {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.75;
    this.manifest = null;
    this.ready = false;

    this.bufferCache = new Map();
    this.activeSource = null;
    this.activePriority = 0;

    this.lastEvent = 'none';
    this.lastFile = '';

    this._loadManifest();
  }

  async _loadManifest() {
    try {
      const res = await fetch('./assets/audio/audio_manifest.json');
      if (!res.ok) return;
      this.manifest = await res.json();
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

  _pick(arr) {
    if (!arr || arr.length === 0) return null;
    return arr[Math.floor(Math.random() * arr.length)];
  }

  async _playSample(url, { volume = 1.0, priority = 1 } = {}) {
    if (!this.enabled || !url) return false;
    if (this.activeSource && priority < this.activePriority) return false;

    this.lastFile = url.split('/').pop();
    this.activePriority = priority;

    if (this.ctx && this.ctx.state === 'running') {
      try {
        let buf = this.bufferCache.get(url);
        if (!buf) {
          const res = await fetch(url);
          if (!res.ok) return false;
          const arr = await res.arrayBuffer();
          buf = await this.ctx.decodeAudioData(arr);
          if (this.bufferCache.size > 160) {
            this.bufferCache.delete(this.bufferCache.keys().next().value);
          }
          this.bufferCache.set(url, buf);
        }
        if (this.activeSource && priority >= this.activePriority) {
          try { this.activeSource.stop(); } catch (_) {}
        }
        const src = this.ctx.createBufferSource();
        const gain = this.ctx.createGain();
        src.buffer = buf;
        gain.gain.value = Math.max(0, Math.min(1, this.volume * volume));
        src.connect(gain);
        gain.connect(this.ctx.destination);
        this.activeSource = src;
        src.onended = () => {
          if (this.activeSource === src) {
            this.activeSource = null;
            this.activePriority = 0;
          }
        };
        src.start(0);
        return true;
      } catch (_) {}
    }

    try {
      const el = new Audio(url);
      el.volume = Math.max(0, Math.min(1, this.volume * volume));
      el.onended = () => { this.activePriority = 0; };
      await el.play();
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Play a Wwise event name directly from RobotAudioKeyFrame with mood switch routing.
   */
  async playEvent(eventName, { mood = 'MedStim', volume = 1.0, priority = 2 } = {}) {
    if (!this.ready || !this.manifest || !eventName) return false;
    this.lastEvent = eventName.replace(/^Play__/, '');

    const direct = this.manifest.events?.[eventName];
    if (direct && direct.length > 0) {
      return this._playSample(this._pick(direct), { volume, priority });
    }

    // Mood-switch fallback strictly to real extracted MP3 category pools
    const cats = this.manifest.categories || {};
    const lower = eventName.toLowerCase();
    let pool = null;
    if (lower.includes('happy') || lower.includes('excited')) pool = cats.happy;
    else if (lower.includes('angry') || lower.includes('frustrat') || lower.includes('sad')) pool = cats.angry;
    else if (lower.includes('curious')) pool = cats.curious;
    else if (lower.includes('cliff') || lower.includes('surpris') || lower.includes('gasp')) pool = cats.startle;
    else if (lower.includes('purr') || lower.includes('pet')) pool = cats.pet_purr;
    else if (lower.includes('snore') || lower.includes('sleep')) pool = cats.sleep_snore;
    else if (mood === 'LowStim') pool = cats.idle;
    else if (mood === 'Frustrated') pool = cats.angry;
    else if (mood === 'HighStim') pool = cats.happy;
    else pool = cats.curious;

    return this._playSample(this._pick(pool), { volume, priority });
  }

  playCategory(cueName, opts = {}) {
    if (!this.ready || !this.manifest) return false;
    this.lastEvent = cueName;
    const cat = CATEGORY_MAP[cueName] || cueName;
    return this._playSample(this._pick(this.manifest.categories?.[cat]), opts);
  }
}
