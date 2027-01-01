/**
 * AudioCueEngine — lightweight coded sound-event synthesizer replacing heavy Wwise .bnk/.wem assets.
 * Maps Vector's behavior tree & mood sound cues directly to expressive Web Audio API chirps,
 * chimes, trills, purrs, and snores modulated by Robot_Vic_Stimulation & Robot_Vic_Held_Trust.
 *
 * Also provides an optional lightweight voice/wake-word hook:
 *   1. Native browser SpeechRecognition (zero download)
 *   2. Optional local Termux Vosk WebSocket bridge (ws://localhost:2700)
 */

export class AudioCueEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.35;
    this.lastCue = 'none';

    // Voice / wake-word state
    this.recognition = null;
    this.voskSocket = null;
    this.voiceListening = false;
    this.onWakeWord = null;
    this.onVoiceIntent = null;
    this.onVoiceStatus = null;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _tone({ type = 'sine', f0 = 440, f1 = 660, dur = 0.12, delay = 0, gain = 1.0 }) {
    if (!this.ctx || !this.enabled || this.volume <= 0.001) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, f0), now);
    if (f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, f1), now + dur);
    }

    const peak = this.volume * gain * 0.28;
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(peak, now + Math.min(0.018, dur * 0.2));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(amp);
    amp.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  /**
   * Play a Vector coded sound-event cue modulated by mood_config audioParameterMap values.
   */
  playCue(cueName, audioParams = {}) {
    this.lastCue = cueName;
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;

    const stim = audioParams.Robot_Vic_Stimulation ?? 0.5;
    const trust = audioParams.Robot_Vic_Held_Trust ?? 0.35;
    const pitchBoost = 0.88 + stim * 0.28; // matches Vector's stimulation pitch feel

    switch (cueName) {
      case 'wake_chime':
        this._tone({ type: 'triangle', f0: 520 * pitchBoost, f1: 780 * pitchBoost, dur: 0.1, delay: 0, gain: 0.9 });
        this._tone({ type: 'sine', f0: 780 * pitchBoost, f1: 1080 * pitchBoost, dur: 0.14, delay: 0.08, gain: 1.0 });
        break;
      case 'chirp_curious':
        this._tone({ type: 'sine', f0: 420 * pitchBoost, f1: 760 * pitchBoost, dur: 0.13, delay: 0, gain: 0.85 });
        this._tone({ type: 'triangle', f0: 660 * pitchBoost, f1: 920 * pitchBoost, dur: 0.1, delay: 0.12, gain: 0.6 });
        break;
      case 'chirp_greet':
        this._tone({ type: 'sine', f0: 560 * pitchBoost, f1: 880 * pitchBoost, dur: 0.09, delay: 0, gain: 0.8 });
        this._tone({ type: 'sine', f0: 820 * pitchBoost, f1: 1120 * pitchBoost, dur: 0.11, delay: 0.09, gain: 0.85 });
        this._tone({ type: 'triangle', f0: 690 * pitchBoost, f1: 980 * pitchBoost, dur: 0.1, delay: 0.2, gain: 0.7 });
        break;
      case 'happy_trill':
        for (let i = 0; i < 4; i++) {
          const base = (580 + i * 130) * pitchBoost;
          this._tone({ type: 'sine', f0: base, f1: base * 1.25, dur: 0.085, delay: i * 0.075, gain: 0.8 });
        }
        break;
      case 'pet_start':
        this._tone({ type: 'sine', f0: 320 + trust * 120, f1: 460 + trust * 140, dur: 0.18, delay: 0, gain: 0.65 });
        break;
      case 'pet_purr':
        for (let i = 0; i < 3; i++) {
          this._tone({ type: 'triangle', f0: 145 + i * 8, f1: 120, dur: 0.14, delay: i * 0.15, gain: 0.48 });
        }
        this._tone({ type: 'sine', f0: 520 + trust * 160, f1: 680 + trust * 160, dur: 0.18, delay: 0.12, gain: 0.4 });
        break;
      case 'ack_chirp':
        this._tone({ type: 'triangle', f0: 480 * pitchBoost, f1: 720 * pitchBoost, dur: 0.09, delay: 0, gain: 0.8 });
        break;
      case 'ack_soft':
        this._tone({ type: 'sine', f0: 440, f1: 360, dur: 0.14, delay: 0, gain: 0.5 });
        break;
      case 'annoyed_grunt':
        this._tone({ type: 'sawtooth', f0: 240, f1: 145, dur: 0.18, delay: 0, gain: 0.42 });
        this._tone({ type: 'square', f0: 180, f1: 125, dur: 0.14, delay: 0.16, gain: 0.3 });
        break;
      case 'alert_startle':
        this._tone({ type: 'triangle', f0: 880, f1: 420, dur: 0.11, delay: 0, gain: 0.95 });
        this._tone({ type: 'sine', f0: 980, f1: 620, dur: 0.12, delay: 0.09, gain: 0.75 });
        break;
      case 'obstacle_chirp':
        this._tone({ type: 'triangle', f0: 420, f1: 300, dur: 0.1, delay: 0, gain: 0.7 });
        this._tone({ type: 'triangle', f0: 360, f1: 460, dur: 0.1, delay: 0.11, gain: 0.65 });
        break;
      case 'dizzy_warble':
        for (let i = 0; i < 5; i++) {
          this._tone({
            type: 'sine',
            f0: i % 2 === 0 ? 520 : 340,
            f1: i % 2 === 0 ? 320 : 560,
            dur: 0.1,
            delay: i * 0.09,
            gain: 0.65,
          });
        }
        break;
      case 'determined_blip':
        this._tone({ type: 'square', f0: 320 * pitchBoost, f1: 480 * pitchBoost, dur: 0.075, delay: 0, gain: 0.32 });
        this._tone({ type: 'square', f0: 480 * pitchBoost, f1: 640 * pitchBoost, dur: 0.09, delay: 0.09, gain: 0.35 });
        break;
      case 'idle_blip':
        this._tone({ type: 'sine', f0: 460 * pitchBoost, f1: 560 * pitchBoost, dur: 0.08, delay: 0, gain: 0.38 });
        break;
      case 'charger_dock':
        this._tone({ type: 'sine', f0: 392, f1: 523, dur: 0.12, delay: 0, gain: 0.6 });
        this._tone({ type: 'sine', f0: 523, f1: 659, dur: 0.16, delay: 0.11, gain: 0.6 });
        break;
      case 'sleep_yawn':
        this._tone({ type: 'sine', f0: 460, f1: 210, dur: 0.42, delay: 0, gain: 0.45 });
        break;
      case 'sleep_snore':
        this._tone({ type: 'triangle', f0: 110, f1: 82, dur: 0.45, delay: 0, gain: 0.25 });
        break;
      default:
        break;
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

    if (voskUrl) {
      return this._startVosk(voskUrl);
    }

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      if (this.onVoiceStatus) this.onVoiceStatus('Speech API unavailable — use Vosk WS or buttons');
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
    } catch (e) {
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
      if (this.onWakeWord) this.onWakeWord();
    }
    if (!isFinal) return;
    if (text.includes('sleep') || text.includes('goodnight') || text.includes('good night')) {
      this.onVoiceIntent?.('goodnight');
    } else if (text.includes('quiet') || text.includes('shush') || text.includes('stop')) {
      this.onVoiceIntent?.('quiet');
    } else if (text.includes('explore') || text.includes('drive') || text.includes('walk')) {
      this.onVoiceIntent?.('explore');
    } else if (text.includes('good boy') || text.includes('good robot') || text.includes('happy')) {
      this.onVoiceIntent?.('praise');
    } else if (text.includes('cube') || text.includes('play')) {
      this.onVoiceIntent?.('cube');
    } else if (text.includes('bad')) {
      this.onVoiceIntent?.('scold');
    }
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
}
