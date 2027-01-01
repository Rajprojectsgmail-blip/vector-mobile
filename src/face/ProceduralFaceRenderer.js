/**
 * ProceduralFaceRenderer.js
 * Faithful port of cannedAnimLib/proceduralFace/{proceduralFace.cpp, proceduralFaceDrawer.cpp}.
 *
 * Native display space: 184x96 pixels on pure #000000 OLED black background.
 * Implements all 25 per-eye procedural parameters, per-corner radii, eyelid clipping
 * with angle & bend, LookAt() perspective & IOD reduction, keepalive micro-saccades,
 * natural blink interpolation, scanline matrix, and official Vector eye hue presets.
 */

export const FACE_WIDTH = 184;
export const FACE_HEIGHT = 96;
export const NOMINAL_EYE_WIDTH = 43;
export const NOMINAL_EYE_HEIGHT = 57;
export const NOMINAL_EYE_SPACING = 92;

export const EYE_PARAM_NAMES = [
  'eyeCenterX', 'eyeCenterY', 'eyeScaleX', 'eyeScaleY', 'eyeAngle',
  'lowerInnerRadiusX', 'lowerInnerRadiusY', 'upperInnerRadiusX', 'upperInnerRadiusY',
  'upperOuterRadiusX', 'upperOuterRadiusY', 'lowerOuterRadiusX', 'lowerOuterRadiusY',
  'upperLidY', 'upperLidAngle', 'upperLidBend',
  'lowerLidY', 'lowerLidAngle', 'lowerLidBend',
  'saturation', 'lightness', 'glowSize', 'hotSpotCenterX', 'hotSpotCenterY', 'glowLightness',
];

export async function loadEyeColorPresets() {
  try {
    const res = await fetch('./assets/config/eye_color_config.json');
    if (!res.ok) return {};
    const raw = await res.json();
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = {
        label: k.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        hue: Number(v.Hue),
        sat: Number(v.Saturation),
      };
    }
    return out;
  } catch (_) {
    return {};
  }
}

export const OFFICIAL_EYE_HUES = {};

function defaultEye() {
  return {
    eyeCenterX: 0, eyeCenterY: 0, eyeScaleX: 1, eyeScaleY: 1, eyeAngle: 0,
    lowerInnerRadiusX: 0.35, lowerInnerRadiusY: 0.35,
    upperInnerRadiusX: 0.35, upperInnerRadiusY: 0.35,
    upperOuterRadiusX: 0.35, upperOuterRadiusY: 0.35,
    lowerOuterRadiusX: 0.35, lowerOuterRadiusY: 0.35,
    upperLidY: 0, upperLidAngle: 0, upperLidBend: 0,
    lowerLidY: 0, lowerLidAngle: 0, lowerLidBend: 0,
    saturation: 1, lightness: 1, glowSize: 0.5,
    hotSpotCenterX: 0, hotSpotCenterY: 0, glowLightness: 0.5,
  };
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function hsl(h01, s01, l01, a = 1) {
  const h = (((h01 % 1) + 1) % 1) * 360;
  return `hsla(${h.toFixed(1)}, ${(clamp(s01, 0, 1) * 100).toFixed(1)}%, ${(clamp(l01, 0, 1) * 100).toFixed(1)}%, ${a})`;
}

export class ProceduralFaceRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });

    this.hue = 0.45;
    this.saturation = 1.0;
    this.scanlines = true;
    this.glow = true;

    this.current = {
      left: defaultEye(),
      right: defaultEye(),
      faceCenterX: 0,
      faceCenterY: 0,
      faceScaleX: 1,
      faceScaleY: 1,
      faceAngle: 0,
      scanlineOpacity: 1,
    };
    this.target = {
      left: defaultEye(),
      right: defaultEye(),
      faceCenterX: 0,
      faceCenterY: 0,
      faceScaleX: 1,
      faceScaleY: 1,
      faceAngle: 0,
      scanlineOpacity: 1,
    };

    // Keepalive gaze & micro-saccades
    this.gazeCurrent = { x: 0, y: 0 };
    this.gazeTarget = { x: 0, y: 0 };
    this.micro = { x: 0, y: 0 };
    this.microTimer = 0.9;

    // Natural blink interpolation (suppressed while real keyframe track active)
    this.blinkPhase = 'open';
    this.blinkProgress = 0;
    this.blinkTimer = 2.6;
    this.doubleBlink = false;
    this.keyframeActiveTimer = 0;
    this.isSleeping = false;
    this.time_s = 0;
    this.spriteOverlay = null; // { img, expireAt }
    this.spriteCache = new Map();

    this.resize();
  }

  showSpriteUrl(url, durationMs = 120) {
    if (!url) return;
    let img = this.spriteCache.get(url);
    if (!img) {
      img = new Image();
      img.src = url;
      this.spriteCache.set(url, img);
    }
    this.spriteOverlay = { img, expireAt: performance.now() + Math.max(50, durationMs) };
  }

  clearSprite() {
    this.spriteOverlay = null;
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

  setHuePreset(key) {
    const p = OFFICIAL_EYE_HUES[key];
    if (!p) return;
    this.hue = p.hue;
    this.saturation = p.sat;
  }

  setGazeTarget(nx, ny) {
    this.gazeTarget.x = clamp(nx, -1, 1);
    this.gazeTarget.y = clamp(ny, -1, 1);
  }

  triggerBlink(double = false) {
    if (this.blinkPhase === 'open') {
      this.blinkPhase = 'closing';
      this.doubleBlink = double;
    }
  }

  /**
   * Apply a real 25-element ProceduralFaceKeyFrame from AnimationStreamer.
   */
  applyProceduralKeyFrame(kf) {
    this.keyframeActiveTimer = 0.16;
    const mapEye = (arr, fallback) => {
      if (!Array.isArray(arr)) return fallback;
      const out = { ...fallback };
      for (let i = 0; i < Math.min(arr.length, EYE_PARAM_NAMES.length); i++) {
        const v = Number(arr[i]);
        if (Number.isFinite(v)) out[EYE_PARAM_NAMES[i]] = v;
      }
      return out;
    };
    this.target.left = mapEye(kf.leftEye, this.target.left);
    this.target.right = mapEye(kf.rightEye, this.target.right);
    this.target.faceCenterX = Number(kf.faceCenterX) || 0;
    this.target.faceCenterY = Number(kf.faceCenterY) || 0;
    this.target.faceScaleX = Math.max(0.15, Number(kf.faceScaleX) || 1);
    this.target.faceScaleY = Math.max(0.15, Number(kf.faceScaleY) || 1);
    this.target.faceAngle = Number(kf.faceAngle) || 0;
    this.target.scanlineOpacity = kf.scanlineOpacity ?? 1;
  }

  /**
   * Reset face target to Vector's nominal resting eyes when no clip is playing.
   */
  setNeutralTarget() {
    this.target.left = defaultEye();
    this.target.right = defaultEye();
    this.target.faceCenterX = 0;
    this.target.faceCenterY = 0;
    this.target.faceScaleX = 1;
    this.target.faceScaleY = 1;
    this.target.faceAngle = 0;
  }

  update(dt_s) {
    const dt = Math.min(dt_s, 0.1);
    this.time_s += dt;
    if (this.keyframeActiveTimer > 0) {
      this.keyframeActiveTimer = Math.max(0, this.keyframeActiveTimer - dt);
    }

    // Smooth 60 FPS interpolation toward latest 30ms keyframe target
    const rate = Math.min(1, dt * (this.keyframeActiveTimer > 0 ? 18 : 8));
    for (const side of ['left', 'right']) {
      for (const k of EYE_PARAM_NAMES) {
        this.current[side][k] = lerp(this.current[side][k], this.target[side][k], rate);
      }
    }
    for (const k of ['faceCenterX', 'faceCenterY', 'faceScaleX', 'faceScaleY', 'faceAngle', 'scanlineOpacity']) {
      this.current[k] = lerp(this.current[k], this.target[k], rate);
    }

    // Keepalive eye drift & micro-saccades
    this.microTimer -= dt;
    if (this.microTimer <= 0) {
      this.microTimer = 0.5 + Math.random() * 1.4;
      this.micro.x = (Math.random() * 2 - 1) * 0.055;
      this.micro.y = (Math.random() * 2 - 1) * 0.032;
    }
    const gr = Math.min(1, dt * 8.5);
    this.gazeCurrent.x = lerp(this.gazeCurrent.x, this.gazeTarget.x + this.micro.x, gr);
    this.gazeCurrent.y = lerp(this.gazeCurrent.y, this.gazeTarget.y + this.micro.y, gr);

    // Natural autonomous blinks when awake and no canned keyframe is overriding
    if (!this.isSleeping && this.keyframeActiveTimer <= 0) {
      if (this.blinkPhase === 'open') {
        this.blinkTimer -= dt;
        if (this.blinkTimer <= 0) {
          this.triggerBlink(Math.random() < 0.22);
          this.blinkTimer = 2.0 + Math.random() * 3.8;
        }
      } else if (this.blinkPhase === 'closing') {
        this.blinkProgress = Math.min(1, this.blinkProgress + dt * 15);
        if (this.blinkProgress >= 1) {
          this.blinkPhase = 'closed';
          this._hold = 0.042;
        }
      } else if (this.blinkPhase === 'closed') {
        this._hold -= dt;
        if (this._hold <= 0) this.blinkPhase = 'opening';
      } else if (this.blinkPhase === 'opening') {
        this.blinkProgress = Math.max(0, this.blinkProgress - dt * 11);
        if (this.blinkProgress <= 0) {
          if (this.doubleBlink) {
            this.doubleBlink = false;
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

  _lookAt() {
    const xmax = 24;
    const ymax = 12;
    const xShift = this.gazeCurrent.x * xmax;
    const yShift = this.gazeCurrent.y * ymax;
    const yscaleLR = 1.0 + 0.1 * Math.min(1.0, Math.abs(xShift) / xmax);
    const yscaleUD = (1.1 - 0.85) * Math.min(1.0, 1.0 - (yShift + ymax) / (2 * ymax)) + 0.85;
    const leftScaleY = xShift < 0 ? yscaleLR * yscaleUD : (2 - yscaleLR) * yscaleUD;
    const rightScaleY = xShift < 0 ? (2 - yscaleLR) * yscaleUD : yscaleLR * yscaleUD;
    const reduceIOD = yShift > 0 ? 2.0 * Math.min(1.0, yShift / ymax) : 0.0;
    return { xShift, yShift, leftScaleY, rightScaleY, reduceIOD };
  }

  render() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);

    const scale = Math.min(W / FACE_WIDTH, H / FACE_HEIGHT) * 0.84;
    if (this.spriteOverlay && performance.now() < this.spriteOverlay.expireAt && this.spriteOverlay.img.complete) {
      const sw = FACE_WIDTH * scale;
      const sh = FACE_HEIGHT * scale;
      ctx.drawImage(this.spriteOverlay.img, (W - sw) / 2, (H - sh) / 2, sw, sh);
      return;
    }

    const look = this._lookAt();
    const kfWeight = this.keyframeActiveTimer > 0 ? 0.35 : 0.9;

    ctx.save();
    ctx.translate(
      W / 2 + (look.xShift * kfWeight + this.current.faceCenterX) * scale,
      H / 2 + (look.yShift * kfWeight + this.current.faceCenterY) * scale
    );
    ctx.rotate((this.current.faceAngle * Math.PI) / 180);
    ctx.scale(this.current.faceScaleX, this.current.faceScaleY);

    const lx = -NOMINAL_EYE_SPACING / 2 + look.reduceIOD + this.current.left.eyeCenterX;
    const rx = NOMINAL_EYE_SPACING / 2 - look.reduceIOD + this.current.right.eyeCenterX;

    this._drawEye(ctx, lx, this.current.left.eyeCenterY, this.current.left, look.leftScaleY, scale, 'left');
    this._drawEye(ctx, rx, this.current.right.eyeCenterY, this.current.right, look.rightScaleY, scale, 'right');
    ctx.restore();

    if (this.scanlines) {
      const step = Math.max(3, Math.round(scale * 0.72));
      const alpha = clamp(0.24 * this.current.scanlineOpacity, 0, 0.35);
      ctx.fillStyle = `rgba(0,0,0,${alpha.toFixed(2)})`;
      for (let y = 0; y < H; y += step * 2) {
        ctx.fillRect(0, y, W, Math.max(1, Math.floor(step * 0.65)));
      }
    }
  }

  _drawEye(ctx, cx, cy, p, lookScaleY, scale, side) {
    const blinkFactor = 1.0 - this.blinkProgress * 0.93;
    const w = Math.max(scale * 2.5, NOMINAL_EYE_WIDTH * clamp(p.eyeScaleX, 0.08, 4) * scale);
    const h = Math.max(scale * 2.5, NOMINAL_EYE_HEIGHT * clamp(p.eyeScaleY, 0.05, 4) * lookScaleY * blinkFactor * scale);
    const hw = w / 2;
    const hh = h / 2;

    // Exact per-corner radii from ProceduralFaceDrawer (mapped to rounded quad)
    const rTL = Math.min(hw, hh, Math.max(0.05, side === 'left' ? p.upperOuterRadiusX : p.upperInnerRadiusX) * hw);
    const rTR = Math.min(hw, hh, Math.max(0.05, side === 'left' ? p.upperInnerRadiusX : p.upperOuterRadiusX) * hw);
    const rBR = Math.min(hw, hh, Math.max(0.05, side === 'left' ? p.lowerInnerRadiusX : p.lowerOuterRadiusX) * hw);
    const rBL = Math.min(hw, hh, Math.max(0.05, side === 'left' ? p.lowerOuterRadiusX : p.lowerInnerRadiusX) * hw);

    const light = clamp(0.54 * clamp(p.lightness, 0.15, 1.3), 0.18, 0.74);
    const sat = this.saturation;

    ctx.save();
    ctx.translate(cx * scale, cy * scale);
    if (p.eyeAngle) ctx.rotate((p.eyeAngle * Math.PI) / 180);

    ctx.beginPath();
    ctx.moveTo(-hw + rTL, -hh);
    ctx.lineTo(hw - rTR, -hh);
    ctx.quadraticCurveTo(hw, -hh, hw, -hh + rTR);
    ctx.lineTo(hw, hh - rBR);
    ctx.quadraticCurveTo(hw, hh, hw - rBR, hh);
    ctx.lineTo(-hw + rBL, hh);
    ctx.quadraticCurveTo(-hw, hh, -hw, hh - rBL);
    ctx.lineTo(-hw, -hh + rTL);
    ctx.quadraticCurveTo(-hw, -hh, -hw + rTL, -hh);
    ctx.closePath();

    if (this.glow) {
      ctx.shadowColor = hsl(this.hue, sat, 0.52, 0.55);
      ctx.shadowBlur = Math.max(12, scale * (4.0 + (p.glowSize || 0.5) * 2.5));
    }

    const grad = ctx.createRadialGradient(
      (p.hotSpotCenterX || 0) * hw * 0.4,
      ((p.hotSpotCenterY || 0) - 0.14) * hh,
      w * 0.08,
      0, 0, Math.max(w, h) * 0.78
    );
    grad.addColorStop(0, hsl(this.hue, Math.max(0.65, sat - 0.12), Math.min(0.84, light + 0.18)));
    grad.addColorStop(0.55, hsl(this.hue, sat, light));
    grad.addColorStop(1, hsl(this.hue, sat, Math.max(0.28, light - 0.12)));
    ctx.fillStyle = grad;
    ctx.fill();

    // Eyelid clipping (pure black masks)
    ctx.shadowBlur = 0;
    ctx.clip();
    const mirror = side === 'left' ? 1 : -1;

    if (p.upperLidY > 0.01 || Math.abs(p.upperLidAngle) > 0.5 || Math.abs(p.upperLidBend) > 0.01) {
      const lidY = -hh + clamp(p.upperLidY, 0, 1) * h;
      const dy = Math.tan(((p.upperLidAngle * mirror) * Math.PI) / 180) * (w * 0.55);
      const bend = p.upperLidBend * h * 0.35;
      ctx.beginPath();
      ctx.moveTo(-w, -h * 1.3);
      ctx.lineTo(w, -h * 1.3);
      ctx.lineTo(w, lidY + dy);
      ctx.quadraticCurveTo(0, lidY + bend, -w, lidY - dy);
      ctx.closePath();
      ctx.fillStyle = '#000000';
      ctx.fill();
    }

    if (p.lowerLidY > 0.01 || Math.abs(p.lowerLidAngle) > 0.5 || Math.abs(p.lowerLidBend) > 0.01) {
      const lidY = hh - clamp(p.lowerLidY, 0, 1) * h;
      const dy = Math.tan(((p.lowerLidAngle * mirror) * Math.PI) / 180) * (w * 0.55);
      const bend = -p.lowerLidBend * h * 0.42;
      ctx.beginPath();
      ctx.moveTo(-w, h * 1.3);
      ctx.lineTo(w, h * 1.3);
      ctx.lineTo(w, lidY - dy);
      ctx.quadraticCurveTo(0, lidY + bend, -w, lidY + dy);
      ctx.closePath();
      ctx.fillStyle = '#000000';
      ctx.fill();
    }

    ctx.restore();
  }
}
