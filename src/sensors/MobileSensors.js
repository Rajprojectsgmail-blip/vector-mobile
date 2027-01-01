/**
 * MobileSensors.js
 * Unified mobile sensor suite feeding live data directly into BehaviorTreeRuntime:
 *   - Camera (getUserMedia): face detection (native FaceDetector API), motion centroid,
 *     ambient brightness (dark room -> ReactToDark), center occlusion obstacle proxy.
 *   - IMU / Gyroscope (DeviceMotionEvent + DeviceOrientationEvent, iOS 13+ permission safe).
 *   - Voice: optional offline Vosk WebSocket bridge (ws://localhost:2700) or Web Speech fallback.
 */

export class MobileSensors {
  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;

    this.workW = 80;
    this.workH = 60;
    this.workCanvas = document.createElement('canvas');
    this.workCanvas.width = this.workW;
    this.workCanvas.height = this.workH;
    this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });

    this.prevLuma = null;
    this.stream = null;
    this.camActive = false;
    this.facingMode = 'user';
    this.lastCamTick = 0;

    this.faceDetector =
      typeof window !== 'undefined' && 'FaceDetector' in window
        ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 })
        : null;
    this._faceBusy = false;
    this._lastFace = { visible: false, x: 0, y: 0, t: 0 };

    this.vision = {
      faceVisible: false, faceX: 0, faceY: 0,
      motionDetected: false, motionX: 0, motionY: 0,
      ambientDark: false, obstacleDetected: false, brightness: 0.5,
    };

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
      this.prevLuma = null;
      this.onCamStatus?.(`Camera live (${this.facingMode})`);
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
    this.prevLuma = null;
    this.vision.faceVisible = false;
    this.vision.motionDetected = false;
    this.vision.obstacleDetected = false;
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
    if (!this.camActive || this.video.readyState < 2) return this.vision;
    if (nowMs - this.lastCamTick < 85) return this.vision;
    this.lastCamTick = nowMs;

    const w = this.workW;
    const h = this.workH;
    this.workCtx.drawImage(this.video, 0, 0, w, h);
    const img = this.workCtx.getImageData(0, 0, w, h).data;

    let sumL = 0, diffSum = 0, dx = 0, dy = 0, darkC = 0, totC = 0;
    const buf = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const p = i * 4;
        const l = (img[p] * 77 + img[p + 1] * 150 + img[p + 2] * 29) >> 8;
        buf[i] = l;
        sumL += l;
        if (this.prevLuma) {
          const d = Math.abs(l - this.prevLuma[i]);
          if (d > 24) {
            diffSum += d;
            const mx = this.facingMode === 'user' ? w - 1 - x : x;
            dx += mx * d;
            dy += y * d;
          }
        }
        if (x > w * 0.3 && x < w * 0.7 && y > h * 0.3 && y < h * 0.7) {
          totC++;
          if (l < 18) darkC++;
        }
      }
    }

    const bright = sumL / (w * h * 255);
    this.vision.brightness = bright;
    this.vision.ambientDark = bright < 0.09;
    this.vision.motionDetected = diffSum > w * h * 2.2;
    if (this.vision.motionDetected) {
      this.vision.motionX = ((dx / diffSum) / w) * 2 - 1;
      this.vision.motionY = ((dy / diffSum) / h) * 2 - 1;
    }
    this.vision.obstacleDetected = !this.vision.ambientDark && darkC / Math.max(1, totC) > 0.78;
    this.prevLuma = buf;

    if (this.faceDetector && !this._faceBusy) {
      this._faceBusy = true;
      this.faceDetector
        .detect(this.workCanvas)
        .then((faces) => {
          if (faces?.length > 0) {
            const b = faces[0].boundingBox;
            const cx = this.facingMode === 'user' ? w - (b.x + b.width / 2) : b.x + b.width / 2;
            const cy = b.y + b.height / 2;
            this._lastFace = {
              visible: true,
              x: Math.max(-1, Math.min(1, (cx / w) * 2 - 1)),
              y: Math.max(-1, Math.min(1, (cy / h) * 2 - 1)),
              t: performance.now(),
            };
          }
        })
        .catch(() => {})
        .finally(() => { this._faceBusy = false; });
    }
    this.vision.faceVisible = performance.now() - this._lastFace.t < 900 && this._lastFace.visible;
    this.vision.faceX = this._lastFace.x;
    this.vision.faceY = this._lastFace.y;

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
    return this.vision;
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
          const mag = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
          const now = performance.now();
          if (mag > 22 && now - this.lastShakeTime > 3200) {
            this.lastShakeTime = now;
            this.onShake?.();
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
