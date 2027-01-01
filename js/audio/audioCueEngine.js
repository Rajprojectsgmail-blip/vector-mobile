/**
 * AudioCueEngine — plays ONLY REAL Anki Vector audio assets extracted from
 * kercre123/victor-audio-assets (Victor_SFX.bnk + victor_linux/*.wem -> .mp3).
 *
 * ZERO procedural oscillator/beep/chirp synthesis exists in this file.
 * Maps both exact Wwise event names (from RobotAudioKeyFrame) and behavior categories
 * directly to real converted MP3 files indexed in ./assets/audio/audio_manifest.json.
 */

const CUE_TO_CATEGORY = {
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

export class AudioCueEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.72;
    this.lastCue = 'none';
    this.lastFile = '';

    this.manifest = null;
    this.manifestReady = false;
    this.bufferCache = new Map();
    this.activeSources = new Set();

    // Voice / wake-word state
    this.recognition = null;
    this.voskSocket = null;
    this.voiceListening = false;
    this.onWakeWord = null;
    this.onVoiceIntent = null;
    this.onVoiceStatus = null;

    this._loadManifest();
  }

  async _loadManifest() {
    try {
      const res = await fetch('./assets/audio/audio_manifest.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.manifest = await res.json();
      this.manifestReady = true;
    } catch (e) {
      console.error('Failed to load real Vector audio_manifest.json:', e);
    }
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

  async _playUrl(url, volumeScale = 1.0) {
    if (!this.enabled || !url) return false;
    this.lastFile = url.split('/').pop();

    // Prefer Web Audio buffer playback for gapless mobile latency (still 100% real MP3 file!)
    if (this.ctx && this.ctx.state === 'running') {
      try {
        let buf = this.bufferCache.get(url);
        if (!buf) {
          const res = await fetch(url);
          if (!res.ok) return false;
          const arr = await res.arrayBuffer();
          buf = await this.ctx.decodeAudioData(arr);
          if (this.bufferCache.size > 160) {
            const firstKey = this.bufferCache.keys().next().value;
            this.bufferCache.delete(firstKey);
          }
          this.bufferCache.set(url, buf);
        }
        const src = this.ctx.createBufferSource();
        const gain = this.ctx.createGain();
        src.buffer = buf;
        gain.gain.value = Math.max(0, Math.min(1, this.volume * volumeScale));
        src.connect(gain);
        gain.connect(this.ctx.destination);
        this.activeSources.add(src);
        src.onended = () => this.activeSources.delete(src);
        src.start(0);
        return true;
      } catch (_) {
        // Fallback to native HTMLAudioElement below if decode fails on a specific browser
      }
    }

    try {
      const el = new Audio(url);
      el.volume = Math.max(0, Math.min(1, this.volume * volumeScale));
      await el.play();
      return true;
    } catch (_) {
      return false;
    }
  }

  _pickRandom(arr) {
    if (!arr || arr.length === 0) return null;
    return arr[Math.floor(Math.random() * arr.length)];
  }

  /**
   * Play an exact Wwise event name directly from a real RobotAudioKeyFrame
   * (e.g. "Play__Robot_Vic_Sfx__Scrn_Curious").
   */
  async playWwiseEvent(eventName, volumeScale = 1.0) {
    if (!this.manifestReady || !this.manifest || !eventName) return false;
    this.lastCue = eventName.replace(/^Play__/, '');
    const list = this.manifest.events?.[eventName];
    if (list && list.length > 0) {
      return this._playUrl(this._pickRandom(list), volumeScale);
    }
    // Fallback strictly to matching real MP3 filenames by keyword from the same event name
    const lower = eventName.toLowerCase();
    const cats = this.manifest.categories || {};
    if (lower.includes('happy') || lower.includes('excited')) return this._playUrl(this._pickRandom(cats.happy), volumeScale);
    if (lower.includes('angry') || lower.includes('frustrat') || lower.includes('sad')) return this._playUrl(this._pickRandom(cats.angry), volumeScale);
    if (lower.includes('curious')) return this._playUrl(this._pickRandom(cats.curious), volumeScale);
    if (lower.includes('surpris') || lower.includes('cliff') || lower.includes('gasp')) return this._playUrl(this._pickRandom(cats.startle), volumeScale);
    if (lower.includes('purr') || lower.includes('pet')) return this._playUrl(this._pickRandom(cats.pet_purr), volumeScale);
    if (lower.includes('snore') || lower.includes('sleep')) return this._playUrl(this._pickRandom(cats.sleep_snore), volumeScale);
    if (lower.includes('blink') || lower.includes('neutral')) return this._playUrl(this._pickRandom(cats.idle), volumeScale);
    return false;
  }

  /**
   * Play a real Vector MP3 cue for a behavior tree trigger.
   */
  playCue(cueName, _audioParams = {}) {
    this.lastCue = cueName;
    if (!this.enabled || !this.manifestReady || !this.manifest) return;
    const cat = CUE_TO_CATEGORY[cueName] || cueName;
    const pool = this.manifest.categories?.[cat];
    const url = this._pickRandom(pool);
    if (url) {
      this._playUrl(url, 1.0);
    }
  }

  /**
   * Optional voice wake-word & command input via Web Speech API (or local Vosk WS).
   */
  toggleVoiceListening(voskUrl = '') {
    if (this.voiceListening) {
      this.stopVoice();
      return false;
    }
    this.unlock();

    if (voskUrl) return this._startVosk(voskUrl);

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      if (this.onVoiceStatus) this.onVoiceStatus('Speech API unavailable — use Vosk WS or triggers');
      return false;
    }

    try {
      this.recognition = new SR();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = 'en-US';
      this.recognition.onresult = (event) => {
        const res = event.results[event.results.length - 1];
        const transcript = (res[0]?.transcript || '').toLowerCase().trim();
        this._handleTranscript(transcript, res.isFinal);
      };
      this.recognition.onerror = () => {
        this.voiceListening = false;
        if (this.onVoiceStatus) this.onVoiceStatus('Mic paused');
      };
      this.recognition.onend = () => {
        if (this.voiceListening) {
          try { this.recognition.start(); } catch (_) {}
        }
      };
      this.recognition.start();
      this.voiceListening = true;
      if (this.onVoiceStatus) this.onVoiceStatus('Listening for "Hey Vector"');
      return true;
    } catch (_) {
      if (this.onVoiceStatus) this.onVoiceStatus('Mic permission denied');
      return false;
    }
  }

  _startVosk(url) {
    try {
      this.voskSocket = new WebSocket(url);
      this.voskSocket.onopen = () => {
        this.voiceListening = true;
        if (this.onVoiceStatus) this.onVoiceStatus(`Vosk connected (${url})`);
      };
      this.voskSocket.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          const text = (data.text || data.partial || '').toLowerCase().trim();
          if (text) this._handleTranscript(text, Boolean(data.text));
        } catch (_) {}
      };
      this.voskSocket.onerror = () => {
        this.voiceListening = false;
        if (this.onVoiceStatus) this.onVoiceStatus('Vosk WS error');
      };
      return true;
    } catch (_) {
      return false;
    }
  }

  _handleTranscript(text, isFinal) {
    if (text.includes('hey vector') || text.includes('vector')) {
      this.onWakeWord?.();
    }
    if (!isFinal) return;
    if (text.includes('sleep') || text.includes('goodnight') || text.includes('good night')) this.onVoiceIntent?.('goodnight');
    else if (text.includes('quiet') || text.includes('shush') || text.includes('stop')) this.onVoiceIntent?.('quiet');
    else if (text.includes('explore') || text.includes('drive') || text.includes('walk')) this.onVoiceIntent?.('explore');
    else if (text.includes('good boy') || text.includes('good robot') || text.includes('happy')) this.onVoiceIntent?.('praise');
    else if (text.includes('cube') || text.includes('play')) this.onVoiceIntent?.('cube');
    else if (text.includes('bad')) this.onVoiceIntent?.('scold');
  }

  stopVoice() {
    this.voiceListening = false;
    if (this.recognition) {
      try { this.recognition.stop(); } catch (_) {}
      this.recognition = null;
    }
    if (this.voskSocket) {
      try { this.voskSocket.close(); } catch (_) {}
      this.voskSocket = null;
    }
    if (this.onVoiceStatus) this.onVoiceStatus('Voice off');
  }

  getStats() {
    return {
      ready: this.manifestReady,
      totalFiles: this.manifest?.totalConverted ?? 0,
      lastCue: this.lastCue,
      lastFile: this.lastFile,
    };
  }
}
