/**
 * VectorVisionEngine.js
 * Runs Anki Vector's ACTUAL vision models & classifiers from kercre123/victor:
 *   1. IlluminationDetector (exact C++ port of engine/vision/illuminationDetector.cpp
 *      using illuminationClassifier.json's 12 linear weights + 3-frame percentile window).
 *   2. PersonDetector TFLite (dfp_victor_6x6_tiny_128x128_36b906234ae4405dbf479d42d87787da.tflite)
 *      with exact vision_config.json preprocessing (128x128, /127.5 - 1.0) and exact
 *      LocalizedBinaryOutputHelper 6x6 connected-components SalientPoint decoder.
 *   3. HandDetector TFLite (hand_detector_fcde4ff411c44baa9e7184c733d3b943.tflite)
 *      with exact [128, 128, 3] tensor shape and hand-labels.txt.
 *   4. MobileNet v1 0.5 128 TFLite (mobilenet_v1_0.5_128.tflite + mobilenet_labels.txt).
 *   5. MotionDetector (luma frame-diff centroid) + native FaceDetector API when browser supports it.
 */

export class VectorVisionEngine {
  constructor() {
    this.visionConfig = null;
    this.illumConfig = null;
    this.personLabels = ['Person'];
    this.handLabels = ['Background', 'Hand'];
    this.mobilenetLabels = [];

    this.personModel = null;
    this.handModel = null;
    this.mobilenetModel = null;
    this.tfliteReady = false;
    this.tfliteStatus = 'TFLite idle';

    // IlluminationDetector 3-frame percentile buffer (12 floats = 3 * 4 percentiles)
    this.illumBuffer = [];
    this.prevLuma = null;
    this.nnBusy = false;
    this.nnTurn = 0;

    this.work128 = document.createElement('canvas');
    this.work128.width = 128;
    this.work128.height = 128;
    this.ctx128 = this.work128.getContext('2d', { willReadFrequently: true });

    this.faceDetector =
      typeof window !== 'undefined' && 'FaceDetector' in window
        ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 })
        : null;
    this._faceBusy = false;
    this._lastFace = { visible: false, x: 0, y: 0, t: 0 };

    this.state = {
      illuminationState: 'Unknown', // 'Illuminated' | 'Darkened' | 'Unknown'
      illumProb: 0.5,
      personDetected: false,
      personX: 0,
      personY: 0,
      personScore: 0,
      handDetected: false,
      handScore: 0,
      topObjectLabel: '',
      topObjectScore: 0,
      faceVisible: false,
      faceX: 0,
      faceY: 0,
      motionDetected: false,
      motionX: 0,
      motionY: 0,
      obstacleDetected: false,
    };

    this.onStatus = null;
  }

  async initFromBundle(bundle) {
    if (bundle?.visionConfig) this.visionConfig = bundle.visionConfig;
    if (bundle?.illuminationClassifier) this.illumConfig = bundle.illuminationClassifier;

    try {
      const [pTxt, hTxt, mTxt] = await Promise.all([
        fetch('./assets/vision/dnn_models/person-labels.txt').then((r) => (r.ok ? r.text() : '')),
        fetch('./assets/vision/dnn_models/hand-labels.txt').then((r) => (r.ok ? r.text() : '')),
        fetch('./assets/vision/dnn_models/mobilenet_labels.txt').then((r) => (r.ok ? r.text() : '')),
      ]);
      if (pTxt) this.personLabels = pTxt.trim().split(/\r?\n/);
      if (hTxt) this.handLabels = hTxt.trim().split(/\r?\n/);
      if (mTxt) this.mobilenetLabels = mTxt.trim().split(/\r?\n/);
    } catch (_) {}
  }

  async loadTfliteModels() {
    if (this.tfliteReady) return true;
    const tf = window.tf;
    const tflite = window.tflite;
    if (!tf || !tflite) {
      this.tfliteStatus = 'TFJS-TFLite script missing';
      this.onStatus?.(this.tfliteStatus);
      return false;
    }

    try {
      this.tfliteStatus = 'Loading Vector TFLite models…';
      this.onStatus?.(this.tfliteStatus);
      if (tflite.setWasmPath) tflite.setWasmPath('./vendor/tfjs/');

      this.personModel = await tflite.loadTFLiteModel('./assets/vision/dnn_models/dfp_victor_6x6_tiny_128x128_36b906234ae4405dbf479d42d87787da.tflite');
      this.handModel = await tflite.loadTFLiteModel('./assets/vision/dnn_models/hand_detector_fcde4ff411c44baa9e7184c733d3b943.tflite');
      this.mobilenetModel = await tflite.loadTFLiteModel('./assets/vision/dnn_models/mobilenet_v1_0.5_128.tflite');
      this.tfliteReady = true;
      this.tfliteStatus = 'TFLite active (Person + Hand + MobileNet)';
      this.onStatus?.(this.tfliteStatus);
      return true;
    } catch (e) {
      this.tfliteStatus = `TFLite init error (${e?.message || 'WASM'})`;
      this.onStatus?.(this.tfliteStatus);
      return false;
    }
  }

  async selfTestTflite() {
    const ok = await this.loadTfliteModels();
    if (!ok || !window.tf) return this.tfliteStatus;
    const tf = window.tf;
    try {
      const shapes = tf.tidy(() => {
        const pIn = tf.zeros([1, 128, 128, 3]);
        const pOut = this.personModel.predict(pIn);
        const hIn = tf.zeros([128, 128, 3]);
        const hOut = this.handModel.predict(hIn);
        const mIn = tf.zeros([1, 128, 128, 3]);
        const mOut = this.mobilenetModel.predict(mIn);
        return `P[${pOut.shape}] H[${hOut.shape}] M[${mOut.shape}]`;
      });
      this.tfliteStatus = `TFLite verified OK: ${shapes}`;
      this.onStatus?.(this.tfliteStatus);
      return this.tfliteStatus;
    } catch (e) {
      this.tfliteStatus = `TFLite run error: ${e?.message || e}`;
      this.onStatus?.(this.tfliteStatus);
      return this.tfliteStatus;
    }
  }

  /**
   * Exact port of IlluminationDetector::GenerateFeatures & LinearClassifier::ClassifyProbability
   */
  _updateIllumination(lumaBuf, totalPixels) {
    if (!this.illumConfig?.LinearClassifier) return;
    const stride = this.visionConfig?.IlluminationDetector?.FeaturePercentileSubsample || 8;
    const hist = new Uint32Array(256);
    let sampleCount = 0;
    for (let i = 0; i < totalPixels; i += stride) {
      hist[lumaBuf[i]]++;
      sampleCount++;
    }

    const percs = this.illumConfig.FeaturePercentiles || [0, 0.33, 0.66, 1.0];
    const computed = [];
    for (const p of percs) {
      const target = Math.min(sampleCount - 1, Math.floor(p * (sampleCount - 1)));
      let acc = 0;
      let bin = 0;
      for (let b = 0; b < 256; b++) {
        acc += hist[b];
        if (acc > target) { bin = b; break; }
      }
      computed.push(bin / 255.0);
    }

    // Push in reverse order matching illuminationDetector.cpp
    for (let i = computed.length - 1; i >= 0; i--) {
      this.illumBuffer.unshift(computed[i]);
    }
    const weights = this.illumConfig.LinearClassifier.Weights;
    const offset = this.illumConfig.LinearClassifier.Offset;
    if (this.illumBuffer.length > weights.length) {
      this.illumBuffer.length = weights.length;
    }
    if (this.illumBuffer.length < weights.length) return;

    let dot = offset;
    for (let i = 0; i < weights.length; i++) {
      dot += weights[i] * this.illumBuffer[i];
    }
    const prob = 1.0 / (1.0 + Math.exp(-Math.max(-40, Math.min(40, dot))));
    this.state.illumProb = prob;

    const minIllum = this.visionConfig?.IlluminationDetector?.IlluminatedMinProbability ?? 0.85;
    const maxDark = this.visionConfig?.IlluminationDetector?.DarkenedMaxProbability ?? 0.15;
    if (prob > minIllum) this.state.illuminationState = 'Illuminated';
    else if (prob < maxDark) this.state.illuminationState = 'Darkened';
    else this.state.illuminationState = 'Unknown';
  }

  /**
   * Exact port of INeuralNetModel::LocalizedBinaryOutputHelper (6x6 connected components)
   */
  _decodePerson6x6(outputData, rows = 6, cols = 6, minScore = 0.5) {
    const grid = new Float32Array(rows * cols);
    let any = false;
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const outputIndex = j * rows + i; // column-major per neuralNetModel_interface.cpp
        const score = outputData[outputIndex];
        if (score > minScore) {
          grid[i * cols + j] = score;
          any = true;
        }
      }
    }
    if (!any) return null;

    // 4-connected components
    const labels = new Int32Array(rows * cols);
    let nextLabel = 1;
    let best = null;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r * cols + c] <= 0 || labels[r * cols + c] !== 0) continue;
        const queue = [[r, c]];
        labels[r * cols + c] = nextLabel;
        let area = 0, scoreSum = 0, sx = 0, sy = 0;
        while (queue.length) {
          const [cr, cc] = queue.pop();
          const sc = grid[cr * cols + cc];
          area++;
          scoreSum += sc;
          sx += cc;
          sy += cr;
          for (const [dr, dc] of [[1,0],[-1,0],[0,1],[0,-1]]) {
            const nr = cr + dr, nc = cc + dc;
            if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr * cols + nc] > 0 && labels[nr * cols + nc] === 0) {
              labels[nr * cols + nc] = nextLabel;
              queue.push([nr, nc]);
            }
          }
        }
        const avgScore = scoreSum / area;
        const cx = (sx / area + 0.5) / cols;
        const cy = (sy / area + 0.5) / rows;
        if (!best || area > best.area) {
          best = { x: cx * 2 - 1, y: cy * 2 - 1, score: avgScore, area };
        }
        nextLabel++;
      }
    }
    return best;
  }

  processFrame(videoEl, facingMode = 'user') {
    const w = 128;
    const h = 128;
    this.ctx128.save();
    if (facingMode === 'user') {
      this.ctx128.translate(w, 0);
      this.ctx128.scale(-1, 1);
    }
    this.ctx128.drawImage(videoEl, 0, 0, w, h);
    this.ctx128.restore();

    const imgData = this.ctx128.getImageData(0, 0, w, h).data;
    const nPix = w * h;
    const lumaBuf = new Uint8Array(nPix);

    let diffSum = 0, dx = 0, dy = 0, darkCenter = 0, totalCenter = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const p = i * 4;
        const luma = (imgData[p] * 77 + imgData[p + 1] * 150 + imgData[p + 2] * 29) >> 8;
        lumaBuf[i] = luma;
        if (this.prevLuma) {
          const d = Math.abs(luma - this.prevLuma[i]);
          if (d > 24) {
            diffSum += d;
            dx += x * d;
            dy += y * d;
          }
        }
        if (x > 38 && x < 90 && y > 38 && y < 90) {
          totalCenter++;
          if (luma < 18) darkCenter++;
        }
      }
    }

    this._updateIllumination(lumaBuf, nPix);

    this.state.motionDetected = diffSum > nPix * 2.2;
    if (this.state.motionDetected) {
      this.state.motionX = ((dx / diffSum) / w) * 2 - 1;
      this.state.motionY = ((dy / diffSum) / h) * 2 - 1;
    }
    this.state.obstacleDetected =
      this.state.illuminationState !== 'Darkened' &&
      darkCenter / Math.max(1, totalCenter) > 0.78;
    this.prevLuma = lumaBuf;

    // Native browser FaceDetector (fast when available)
    if (this.faceDetector && !this._faceBusy) {
      this._faceBusy = true;
      this.faceDetector
        .detect(this.work128)
        .then((faces) => {
          if (faces?.length > 0) {
            const b = faces[0].boundingBox;
            this._lastFace = {
              visible: true,
              x: Math.max(-1, Math.min(1, ((b.x + b.width / 2) / w) * 2 - 1)),
              y: Math.max(-1, Math.min(1, ((b.y + b.height / 2) / h) * 2 - 1)),
              t: performance.now(),
            };
          }
        })
        .catch(() => {})
        .finally(() => { this._faceBusy = false; });
    }
    const faceFresh = performance.now() - this._lastFace.t < 900 && this._lastFace.visible;
    this.state.faceVisible = faceFresh;
    this.state.faceX = this._lastFace.x;
    this.state.faceY = this._lastFace.y;

    // Run Vector's REAL TFLite models (round-robin per tick to keep UI 60 FPS)
    if (this.tfliteReady && !this.nnBusy && window.tf) {
      this.nnBusy = true;
      const tf = window.tf;
      try {
        const turn = this.nnTurn % 3;
        this.nnTurn++;
        if (turn === 0 && this.personModel) {
          const tOut = tf.tidy(() => {
            const rgb = tf.browser.fromPixels(this.work128).toFloat().div(127.5).sub(1.0).expandDims(0);
            return this.personModel.predict(rgb);
          });
          const data = tOut.dataSync();
          tOut.dispose();
          const minScore = this.visionConfig?.NeuralNets?.Models?.[0]?.minScore ?? 0.5;
          const hit = this._decodePerson6x6(data, 6, 6, minScore);
          this.state.personDetected = Boolean(hit);
          if (hit) {
            this.state.personX = hit.x;
            this.state.personY = hit.y;
            this.state.personScore = hit.score;
            if (!faceFresh) {
              this.state.faceVisible = true;
              this.state.faceX = hit.x;
              this.state.faceY = hit.y;
            }
          } else {
            this.state.personScore = 0;
          }
        } else if (turn === 1 && this.handModel) {
          // hand_detector expects [128, 128, 3] raw float 0..255 (inputScale: 1, inputShift: 0)
          const tOut = tf.tidy(() => {
            const rgb = tf.browser.fromPixels(this.work128).toFloat();
            return this.handModel.predict(rgb);
          });
          const probs = tOut.dataSync();
          tOut.dispose();
          const handProb = probs[1] ?? 0;
          this.state.handScore = handProb;
          this.state.handDetected = handProb >= (this.visionConfig?.NeuralNets?.Models?.[1]?.minScore ?? 0.5);
        } else if (turn === 2 && this.mobilenetModel) {
          const tOut = tf.tidy(() => {
            const rgb = tf.browser.fromPixels(this.work128).toFloat().div(127.5).sub(1.0).expandDims(0);
            return this.mobilenetModel.predict(rgb);
          });
          const probs = tOut.dataSync();
          tOut.dispose();
          let bestIdx = 0;
          for (let i = 1; i < probs.length; i++) {
            if (probs[i] > probs[bestIdx]) bestIdx = i;
          }
          const rawLabel = this.mobilenetLabels[bestIdx] || '';
          this.state.topObjectLabel = rawLabel.replace(/^\d+:/, '').split(',')[0];
          this.state.topObjectScore = probs[bestIdx] || 0;
        }
      } catch (_) {
      } finally {
        this.nnBusy = false;
      }
    }

    return this.state;
  }
}
