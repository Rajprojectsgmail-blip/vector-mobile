/**
 * CameraVision — lightweight on-device mobile camera vision hook.
 * Feeds live face, motion centroid, ambient darkness (ReactToDark), and
 * obstacle-proximity cues directly into Vector's BehaviorTree.
 *
 * Uses zero multi-MB neural network models:
 *  - Native browser FaceDetector API when available (Chrome on Android)
 *  - Downsampled 80×60 Canvas2D frame-diff for motion centroid & obstacle spike
 *  - Average luma for Vector's ReactToDark sleep trigger
 */

export class CameraVision {
  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;

    this.workW = 80;
    this.workH = 60;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.workW;
    this.canvas.height = this.workH;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

    this.prevLuma = null;
    this.stream = null;
    this.active = false;
    this.facingMode = 'user'; // user (front) or environment (rear)
    this.lastProcessTime = 0;

    this.faceDetector =
      typeof window !== 'undefined' && 'FaceDetector' in window
        ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 })
        : null;
    this._faceBusy = false;
    this._lastFace = { visible: false, x: 0, y: 0, time: 0 };

    this.state = {
      active: false,
      brightness: 0.5,
      ambientDark: false,
      motionDetected: false,
      motionLevel: 0,
      motionX: 0,
      motionY: 0,
      faceVisible: false,
      faceX: 0,
      faceY: 0,
      obstacleDetected: false,
    };

    this.onStatus = null;
  }

  async toggle(facingMode) {
    if (facingMode) this.facingMode = facingMode;
    if (this.active) {
      this.stop();
      return false;
    }
    return this.start();
  }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.onStatus?.('Camera API unavailable (use HTTPS or localhost)');
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: this.facingMode,
          width: { ideal: 320 },
          height: { ideal: 240 },
        },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      this.active = true;
      this.state.active = true;
      this.prevLuma = null;
      this.onStatus?.(`Camera live (${this.facingMode})`);
      return true;
    } catch (err) {
      this.onStatus?.('Camera permission denied');
      return false;
    }
  }

  stop() {
    this.active = false;
    this.state.active = false;
    this.state.motionDetected = false;
    this.state.faceVisible = false;
    this.state.obstacleDetected = false;
    this.state.ambientDark = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.prevLuma = null;
    this.onStatus?.('Camera off');
  }

  async switchFacing() {
    const next = this.facingMode === 'user' ? 'environment' : 'user';
    if (this.active) {
      this.stop();
      this.facingMode = next;
      await this.start();
    } else {
      this.facingMode = next;
    }
  }

  /**
   * Process frame at ~12 Hz to stay super light on Android battery & keep face at 60 FPS.
   */
  sample(nowMs, previewCanvas = null) {
    if (!this.active || this.video.readyState < 2) return this.state;
    if (nowMs - this.lastProcessTime < 85) return this.state;
    this.lastProcessTime = nowMs;

    const w = this.workW;
    const h = this.workH;
    this.ctx.drawImage(this.video, 0, 0, w, h);
    const img = this.ctx.getImageData(0, 0, w, h).data;

    let sumLuma = 0;
    let diffSum = 0;
    let diffX = 0;
    let diffY = 0;
    let centerDarkCount = 0;
    let centerTotal = 0;
    const lumaBuf = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const p = i * 4;
        const luma = (img[p] * 77 + img[p + 1] * 150 + img[p + 2] * 29) >> 8;
        lumaBuf[i] = luma;
        sumLuma += luma;

        if (this.prevLuma) {
          const d = Math.abs(luma - this.prevLuma[i]);
          if (d > 24) {
            diffSum += d;
            // Mirror X for front camera so Vector tracks naturally
            const mx = this.facingMode === 'user' ? w - 1 - x : x;
            diffX += mx * d;
            diffY += y * d;
          }
        }

        // Simple close-obstacle proxy: sudden very dark occluded center patch when room is lit
        if (x > w * 0.3 && x < w * 0.7 && y > h * 0.3 && y < h * 0.7) {
          centerTotal++;
          if (luma < 18) centerDarkCount++;
        }
      }
    }

    const avgLuma = sumLuma / (w * h);
    const brightness = avgLuma / 255;
    this.state.brightness = brightness;
    this.state.ambientDark = brightness < 0.09;

    const motionLevel = diffSum / (w * h * 60);
    this.state.motionLevel = Math.min(1, motionLevel);
    if (diffSum > w * h * 2.2) {
      this.state.motionDetected = true;
      this.state.motionX = ((diffX / diffSum) / w) * 2 - 1;
      this.state.motionY = ((diffY / diffSum) / h) * 2 - 1;
    } else {
      this.state.motionDetected = false;
    }

    // Center occlusion obstacle cue (only when ambient is lit)
    this.state.obstacleDetected = !this.state.ambientDark && centerDarkCount / Math.max(1, centerTotal) > 0.78;
    this.prevLuma = lumaBuf;

    // Optional native FaceDetector API (non-blocking)
    if (this.faceDetector && !this._faceBusy) {
      this._faceBusy = true;
      this.faceDetector
        .detect(this.canvas)
        .then((faces) => {
          if (faces && faces.length > 0) {
            const box = faces[0].boundingBox;
            const cx = box.x + box.width / 2;
            const cy = box.y + box.height / 2;
            const mx = this.facingMode === 'user' ? w - cx : cx;
            this._lastFace = {
              visible: true,
              x: Math.max(-1, Math.min(1, (mx / w) * 2 - 1)),
              y: Math.max(-1, Math.min(1, (cy / h) * 2 - 1)),
              time: performance.now(),
            };
          }
        })
        .catch(() => {})
        .finally(() => {
          this._faceBusy = false;
        });
    }

    const faceFresh = performance.now() - this._lastFace.time < 900;
    this.state.faceVisible = faceFresh && this._lastFace.visible;
    this.state.faceX = this._lastFace.x;
    this.state.faceY = this._lastFace.y;

    // Draw tiny optional preview inside settings drawer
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

    return this.state;
  }
}
