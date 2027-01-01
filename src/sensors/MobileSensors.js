/**
 * MobileSensors.js
 * Integrates live camera via VectorVisionEngine (TFLite PersonDetector, HandDetector,
 * MobileNet, and C++ IlluminationDetector), iOS 13+ Gyroscope/IMU, and Vosk/Web Speech.
 */

import { VectorVisionEngine } from '../vision/VectorVisionEngine.js';

export class MobileSensors {
  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;

    this.visionEngine = new VectorVisionEngine();
    this.stream = null;
    this.camActive = false;
    this.facingMode = 'user';
    this.lastCamTick = 0;

    this.gyroActive = false;
    this.lastShakeTime = 0;

    this.voiceActive = false;
    this.recognition = null;
    this.voskWs = null;

    this.onCamStatus = null;
    this.onVoiceStatus = null;
    this.onShake = null;
    this.onTilt = null;
    this.onWakeWord = null;
    this.onUtterance = null;
  }

  get vision() {
    return this.visionEngine.state;
  }

  async initFromBundle(bundle) {
    await this.visionEngine.initFromBundle(bundle);
  }

  async startCamera(facingMode) {
    if (facingMode) this.facingMode = facingMode;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.onCamStatus?.('Camera unavailable (HTTPS required)');
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facingMode, width: { ideal: 320 }, height: { ideal: 240 } },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      this.camActive = true;
      this.onCamStatus?.(`Camera live (${this.facingMode})`);
      // Load real Vector .tflite models asynchronously without blocking face UI
      this.visionEngine.onStatus = (s) => this.onCamStatus?.(`Camera (${this.facingMode}) · ${s}`);
      this.visionEngine.loadTfliteModels();
      return true;
    } catch (_) {
      this.onCamStatus?.('Camera permission denied');
      return false;
    }
  }

  stopCamera() {
    this.camActive = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.onCamStatus?.('Camera off');
  }

  async toggleCamera() {
    if (this.camActive) { this.stopCamera(); return false; }
    return this.startCamera();
  }

  async flipCamera() {
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    if (this.camActive) { this.stopCamera(); await this.startCamera(); }
  }

  sampleCamera(nowMs, previewCanvas = null) {
    if (!this.camActive || this.video.readyState < 2) return this.visionEngine.state;
    if (nowMs - this.lastCamTick < 110) return this.visionEngine.state;
    this.lastCamTick = nowMs;

    const st = this.visionEngine.processFrame(this.video, this.facingMode);
    if (previewCanvas) {
      const pctx = previewCanvas.getContext('2d');
      pctx.save();
      if (this.facingMode === 'user') {
        pctx.translate(previewCanvas.width, 0);
        pctx.scale(-1, 1);
      }
      pctx.drawImage(this.video, 0, 0, previewCanvas.width, previewCanvas.height);
      pctx.restore();
    }
    return st;
  }

  async requestGyro() {
    try {
      if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        const res = await DeviceMotionEvent.requestPermission();
        if (res !== 'granted') return false;
      }
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        await DeviceOrientationEvent.requestPermission().catch(() => {});
      }
      if (!this.gyroActive) {
        this.gyroActive = true;
        window.addEventListener('devicemotion', (e) => {
          const a = e.accelerationIncludingGravity || e.acceleration;
          if (!a) return;
          // Vector accel threshold in reactToRobotShaken.json is in mm/s^2 (16000..22000)
          const magMmps2 = Math.hypot(a.x || 0, a.y || 0, a.z || 0) * 1000;
          const now = performance.now();
          if (magMmps2 > 18000 && now - this.lastShakeTime > 3200) {
            this.lastShakeTime = now;
            this.onShake?.(magMmps2);
          }
        });
        window.addEventListener('deviceorientation', (e) => {
          if (e.gamma == null || e.beta == null) return;
          this.onTilt?.(
            Math.max(-0.55, Math.min(0.55, e.gamma / 45)),
            Math.max(-0.45, Math.min(0.45, (e.beta - 45) / 45))
          );
        });
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  toggleVoice(voskUrl = '') {
    if (this.voiceActive) { this.stopVoice(); return false; }
    if (voskUrl) return this._startVosk(voskUrl);

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      this.onVoiceStatus?.('Speech API unavailable — use Vosk WS');
      return false;
    }
    try {
      this.recognition = new SR();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = 'en-US';
      this.recognition.onresult = (ev) => {
        const r = ev.results[ev.results.length - 1];
        const text = (r[0]?.transcript || '').toLowerCase().trim();
        if (text.includes('hey vector') || text.includes('vector')) this.onWakeWord?.();
        if (r.isFinal && text) this.onUtterance?.(text);
      };
      this.recognition.onerror = () => { this.voiceActive = false; this.onVoiceStatus?.('Mic paused'); };
      this.recognition.onend = () => { if (this.voiceActive) { try { this.recognition.start(); } catch (_) {} } };
      this.recognition.start();
      this.voiceActive = true;
      this.onVoiceStatus?.('Listening for "Hey Vector"');
      return true;
    } catch (_) {
      this.onVoiceStatus?.('Mic permission denied');
      return false;
    }
  }

  _startVosk(url) {
    try {
      this.voskWs = new WebSocket(url);
      this.voskWs.onopen = () => { this.voiceActive = true; this.onVoiceStatus?.(`Vosk live (${url})`); };
      this.voskWs.onmessage = (e) => {
        try {
          const d = JSON.parse(e.data);
          const text = (d.text || d.partial || '').toLowerCase().trim();
          if (text.includes('hey vector') || text.includes('vector')) this.onWakeWord?.();
          if (d.text) this.onUtterance?.(text);
        } catch (_) {}
      };
      this.voskWs.onerror = () => { this.voiceActive = false; this.onVoiceStatus?.('Vosk WS error'); };
      return true;
    } catch (_) {
      return false;
    }
  }

  stopVoice() {
    this.voiceActive = false;
    if (this.recognition) { try { this.recognition.stop(); } catch (_) {} this.recognition = null; }
    if (this.voskWs) { try { this.voskWs.close(); } catch (_) {} this.voskWs = null; }
    this.onVoiceStatus?.('Voice off');
  }
}
