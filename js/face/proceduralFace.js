/**
 * ProceduralFace — faithful port of cannedAnimLib/proceduralFace/proceduralFace.cpp
 * Renders Anki Vector's 184×96 procedural eye rig onto a fullscreen OLED-black Canvas2D
 * with DPR scaling, exact LookAt() perspective scaling, IOD reduction when looking down,
 * blinking, squints, idle micro-saccades, soft OLED glow, and optional subtle scanlines.
 */

import {
  FACE_DISPLAY,
  EYE_COLOR_PRESETS,
  EYE_PARAM_DEFAULTS,
  FACE_EXPRESSIONS,
} from '../config/vectorConfigs.js';

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function hslToCss(hue01, sat01, light01, alpha = 1) {
  const h = ((hue01 % 1) + 1) % 1 * 360;
  const s = clamp(sat01, 0, 1) * 100;
  const l = clamp(light01, 0, 1) * 100;
  return `hsla(${h.toFixed(1)}, ${s.toFixed(1)}%, ${l.toFixed(1)}%, ${alpha})`;
}

export class ProceduralFace {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });

    this.hue = FACE_DISPLAY.DEFAULT_HUE;
    this.saturation = FACE_DISPLAY.DEFAULT_SATURATION;
    this.scanlines = true;
    this.glow = true;

    // Eye parameter sets (left = screen left, right = screen right)
    this.current = {
      left: { ...EYE_PARAM_DEFAULTS },
      right: { ...EYE_PARAM_DEFAULTS },
      faceAngle: 0,
    };
    this.target = {
      left: { ...EYE_PARAM_DEFAULTS },
      right: { ...EYE_PARAM_DEFAULTS },
      faceAngle: 0,
    };

    // Gaze tracking state (normalized -1..1)
    this.gazeCurrent = { x: 0, y: 0 };
    this.gazeTarget = { x: 0, y: 0 };
    this.microSaccade = { x: 0, y: 0 };
    this.microTimer = 0.8;

    // Blink state machine
    this.blinkProgress = 0; // 0 = open, 1 = closed
    this.blinkPhase = 'open'; // open | closing | closed | opening
    this.blinkTimer = 2.6;
    this.doubleBlinkQueued = false;

    this.time_s = 0;
    this.expressionName = 'neutral';
    this.setExpression('neutral');
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  setEyeColorPreset(presetKey) {
    const preset = EYE_COLOR_PRESETS[presetKey];
    if (!preset) return;
    this.hue = preset.Hue;
    this.saturation = preset.Saturation;
  }

  setHue(h) {
    this.hue = clamp(h, 0, 1);
  }

  setGazeTarget(nx, ny) {
    this.gazeTarget.x = clamp(nx, -1, 1);
    this.gazeTarget.y = clamp(ny, -1, 1);
  }

  blink(double = false) {
    if (this.blinkPhase === 'open') {
      this.blinkPhase = 'closing';
      this.doubleBlinkQueued = double;
    }
  }

  setExpression(name) {
    const expr = FACE_EXPRESSIONS[name] || FACE_EXPRESSIONS.neutral;
    this.expressionName = name;

    const applyEye = (base, override = {}) => {
      return {
        ...EYE_PARAM_DEFAULTS,
        ...base,
        ...override,
      };
    };

    if (expr.left || expr.right) {
      this.target.left = applyEye(expr.left);
      this.target.right = applyEye(expr.right);
    } else {
      this.target.left = applyEye(expr);
      this.target.right = applyEye(expr);
    }
    this.target.faceAngle = expr.faceAngle || 0;
  }

  /**
   * Drive the face directly from a real Anki Vector ProceduralFaceKeyFrame
   * (25-element leftEye/rightEye arrays + faceCenter/faceScale/faceAngle).
   */
  applyKeyFrame(kf) {
    this._keyframeOverride = kf;
    this._keyframeOverrideTimer = 0.2;
    if (kf.left) {
      this.target.left = { ...this.target.left, ...kf.left };
    }
    if (kf.right) {
      this.target.right = { ...this.target.right, ...kf.right };
    }
    this.target.faceAngle = kf.faceAngle ?? 0;
  }

  update(dt_s) {
    const dt = Math.min(dt_s, 0.1);
    this.time_s += dt;
    if (this._keyframeOverrideTimer > 0) {
      this._keyframeOverrideTimer = Math.max(0, this._keyframeOverrideTimer - dt);
      if (this._keyframeOverrideTimer === 0) this._keyframeOverride = null;
    }

    // Smooth eye parameter interpolation
    const speed = Math.min(1, dt * 10);
    for (const side of ['left', 'right']) {
      const cur = this.current[side];
      const tgt = this.target[side];
      for (const k of Object.keys(tgt)) {
        cur[k] = lerp(cur[k], tgt[k], speed);
      }
    }
    this.current.faceAngle = lerp(this.current.faceAngle, this.target.faceAngle, speed);

    // Idle micro-saccades (authentic Vector liveliness)
    this.microTimer -= dt;
    if (this.microTimer <= 0) {
      this.microTimer = 0.55 + Math.random() * 1.4;
      this.microSaccade.x = (Math.random() * 2 - 1) * 0.055;
      this.microSaccade.y = (Math.random() * 2 - 1) * 0.035;
    }

    const gazeRate = Math.min(1, dt * 8.5);
    this.gazeCurrent.x = lerp(this.gazeCurrent.x, this.gazeTarget.x + this.microSaccade.x, gazeRate);
    this.gazeCurrent.y = lerp(this.gazeCurrent.y, this.gazeTarget.y + this.microSaccade.y, gazeRate);

    // Autonomous blinking (suppressed when sleeping)
    if (this.expressionName !== 'sleeping') {
      if (this.blinkPhase === 'open') {
        this.blinkTimer -= dt;
        if (this.blinkTimer <= 0) {
          this.blink(Math.random() < 0.22);
          this.blinkTimer = 2.1 + Math.random() * 3.6;
        }
      } else if (this.blinkPhase === 'closing') {
        this.blinkProgress += dt * 14;
        if (this.blinkProgress >= 1) {
          this.blinkProgress = 1;
          this.blinkPhase = 'closed';
          this._holdTimer = 0.045;
        }
      } else if (this.blinkPhase === 'closed') {
        this._holdTimer -= dt;
        if (this._holdTimer <= 0) {
          this.blinkPhase = 'opening';
        }
      } else if (this.blinkPhase === 'opening') {
        this.blinkProgress -= dt * 10;
        if (this.blinkProgress <= 0) {
          this.blinkProgress = 0;
          if (this.doubleBlinkQueued) {
            this.doubleBlinkQueued = false;
            this.blinkPhase = 'closing';
          } else {
            this.blinkPhase = 'open';
          }
        }
      }
    } else {
      this.blinkProgress = 0;
      this.blinkPhase = 'open';
    }
  }

  /**
   * Faithful port of ProceduralFace::LookAt() math
   */
  _computeLookAtModifiers() {
    const xmax = 24;
    const ymax = 12;
    const xShift = this.gazeCurrent.x * xmax;
    const yShift = this.gazeCurrent.y * ymax;
    const lookUpMaxScale = 1.1;
    const lookDownMinScale = 0.85;
    const outerEyeScaleIncrease = 0.1;

    const yscaleLR = 1.0 + outerEyeScaleIncrease * Math.min(1.0, Math.abs(xShift) / xmax);
    const yscaleUD =
      (lookUpMaxScale - lookDownMinScale) *
        Math.min(1.0, 1.0 - (yShift + ymax) / (2.0 * ymax)) +
      lookDownMinScale;

    let leftScaleY = yscaleUD;
    let rightScaleY = yscaleUD;
    if (xShift < 0) {
      leftScaleY = yscaleLR * yscaleUD;
      rightScaleY = (2.0 - yscaleLR) * yscaleUD;
    } else {
      leftScaleY = (2.0 - yscaleLR) * yscaleUD;
      rightScaleY = yscaleLR * yscaleUD;
    }

    const MaxIOD = 2.0;
    const reduceIOD = yShift > 0 ? MaxIOD * Math.min(1.0, yShift / ymax) : 0.0;

    return { xShift, yShift, leftScaleY, rightScaleY, reduceIOD };
  }

  render() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;

    // Pure OLED black backdrop
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);

    // Compute scale from Vector's native 184×96 coordinate space
    const padFactor = 0.82;
    const scale = Math.min(W / FACE_DISPLAY.WIDTH, H / FACE_DISPLAY.HEIGHT) * padFactor;

    const look = this._computeLookAtModifiers();
    const baseHue =
      this.expressionName === 'bliss'
        ? this.hue
        : this.hue;

    // Subtle breathing pulse when sleeping
    const sleepPulse =
      this.expressionName === 'sleeping' ? 0.92 + Math.sin(this.time_s * 1.4) * 0.08 : 1.0;

    const kf = this._keyframeOverride;
    const kfShiftX = kf ? (kf.faceCenterX || 0) : 0;
    const kfShiftY = kf ? (kf.faceCenterY || 0) : 0;
    const kfScaleX = kf ? Math.max(0.2, kf.faceScaleX || 1) : 1;
    const kfScaleY = kf ? Math.max(0.2, kf.faceScaleY || 1) : 1;

    ctx.save();
    ctx.translate(
      W / 2 + (look.xShift * 0.9 + kfShiftX) * scale,
      H / 2 + (look.yShift * 0.9 + kfShiftY) * scale
    );
    ctx.rotate((this.current.faceAngle * Math.PI) / 180);
    ctx.scale(kfScaleX, kfScaleY);

    const nominalLeftX = -FACE_DISPLAY.NOMINAL_EYE_SPACING / 2;
    const nominalRightX = FACE_DISPLAY.NOMINAL_EYE_SPACING / 2;

    this._drawEye(
      ctx,
      nominalLeftX + look.reduceIOD + (this.current.left.EyeCenterX || 0),
      this.current.left.EyeCenterY || 0,
      this.current.left,
      look.leftScaleY * sleepPulse,
      scale,
      baseHue,
      'left'
    );
    this._drawEye(
      ctx,
      nominalRightX - look.reduceIOD + (this.current.right.EyeCenterX || 0),
      this.current.right.EyeCenterY || 0,
      this.current.right,
      look.rightScaleY * sleepPulse,
      scale,
      baseHue,
      'right'
    );

    ctx.restore();

    // Subtle horizontal scanlines (like Vector's physical IPS/OLED face matrix)
    if (this.scanlines) {
      const step = Math.max(3, Math.round(scale * 0.72));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      for (let y = 0; y < H; y += step * 2) {
        ctx.fillRect(0, y, W, Math.max(1, Math.floor(step * 0.65)));
      }
    }
  }

  _drawEye(ctx, cx, cy, params, lookScaleY, scale, hue, side) {
    const baseW = FACE_DISPLAY.NOMINAL_EYE_WIDTH * params.EyeScaleX;
    const baseH = FACE_DISPLAY.NOMINAL_EYE_HEIGHT * params.EyeScaleY * lookScaleY;

    // Blink squashes vertical height to a thin rounded bar
    const blinkFactor = 1.0 - this.blinkProgress * 0.93;
    const w = baseW * scale;
    const h = Math.max(scale * 3.2, baseH * blinkFactor * scale);
    const x = cx * scale;
    const y = cy * scale;
    const r = Math.min(w * 0.32, h * 0.44);

    const light = clamp(0.54 * params.Lightness, 0.18, 0.74);
    const coreColor = hslToCss(hue, this.saturation, light);
    const edgeColor = hslToCss(hue, this.saturation, Math.max(0.28, light - 0.12));

    ctx.save();
    ctx.translate(x, y);
    if (params.EyeAngle) ctx.rotate((params.EyeAngle * Math.PI) / 180);

    // Draw rounded eye body with soft OLED glow
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, r);

    if (this.glow) {
      ctx.shadowColor = hslToCss(hue, this.saturation, 0.52, 0.55);
      ctx.shadowBlur = Math.max(12, scale * 5.2);
    }

    const grad = ctx.createRadialGradient(0, -h * 0.14, w * 0.08, 0, 0, Math.max(w, h) * 0.75);
    grad.addColorStop(0, hslToCss(hue, Math.max(0.65, this.saturation - 0.15), Math.min(0.84, light + 0.18)));
    grad.addColorStop(0.55, coreColor);
    grad.addColorStop(1, edgeColor);
    ctx.fillStyle = grad;
    ctx.fill();

    // Disable shadow before masking eyelids with pure black
    ctx.shadowBlur = 0;

    // Clip to eye silhouette for clean eyelid sculpting
    ctx.clip();

    const mirror = side === 'left' ? 1 : -1;

    // Upper eyelid mask (black)
    if (params.UpperLidY > 0.01 || Math.abs(params.UpperLidAngle) > 0.5 || Math.abs(params.UpperLidBend) > 0.01) {
      const lidY = -h / 2 + params.UpperLidY * h;
      const tilt = ((params.UpperLidAngle * mirror) * Math.PI) / 180;
      const dy = Math.tan(tilt) * (w * 0.55);
      const bend = params.UpperLidBend * h * 0.35;

      ctx.beginPath();
      ctx.moveTo(-w, -h * 1.2);
      ctx.lineTo(w, -h * 1.2);
      ctx.lineTo(w, lidY + dy);
      ctx.quadraticCurveTo(0, lidY + bend, -w, lidY - dy);
      ctx.closePath();
      ctx.fillStyle = '#000000';
      ctx.fill();
    }

    // Lower eyelid mask (black) — creates Vector's signature happy crescent squint!
    if (params.LowerLidY > 0.01 || Math.abs(params.LowerLidAngle) > 0.5 || Math.abs(params.LowerLidBend) > 0.01) {
      const lidY = h / 2 - params.LowerLidY * h;
      const tilt = ((params.LowerLidAngle * mirror) * Math.PI) / 180;
      const dy = Math.tan(tilt) * (w * 0.55);
      const bend = -params.LowerLidBend * h * 0.42;

      ctx.beginPath();
      ctx.moveTo(-w, h * 1.2);
      ctx.lineTo(w, h * 1.2);
      ctx.lineTo(w, lidY - dy);
      ctx.quadraticCurveTo(0, lidY + bend, -w, lidY + dy);
      ctx.closePath();
      ctx.fillStyle = '#000000';
      ctx.fill();
    }

    ctx.restore();
  }
}
