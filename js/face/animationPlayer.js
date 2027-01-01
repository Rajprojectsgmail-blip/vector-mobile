/**
 * AnimationPlayer — plays REAL Anki Vector JSON animation clips extracted verbatim
 * from kercre123/victor-animation-assets/trunk/animations/*.tar.
 *
 * Reads original keyframe tracks:
 *   - ProceduralFaceKeyFrame (25-element leftEye & rightEye + faceCenterX/Y, faceScaleX/Y, faceAngle)
 *   - HeadAngleKeyFrame (angle_deg)
 *   - LiftHeightKeyFrame (height_mm: 32..92mm -> 0..1)
 *   - RobotAudioKeyFrame (triggers exact real Wwise event names on AudioCueEngine!)
 */

const EYE_PARAM_ORDER = [
  'EyeCenterX', 'EyeCenterY', 'EyeScaleX', 'EyeScaleY', 'EyeAngle',
  'LowerInnerRadiusX', 'LowerInnerRadiusY', 'UpperInnerRadiusX', 'UpperInnerRadiusY',
  'UpperOuterRadiusX', 'UpperOuterRadiusY', 'LowerOuterRadiusX', 'LowerOuterRadiusY',
  'UpperLidY', 'UpperLidAngle', 'UpperLidBend',
  'LowerLidY', 'LowerLidAngle', 'LowerLidBend',
  'Saturation', 'Lightness', 'GlowSize', 'HotSpotCenterX', 'HotSpotCenterY', 'GlowLightness',
];

function eyeArrayToObj(arr) {
  const out = {};
  if (!Array.isArray(arr)) return out;
  for (let i = 0; i < Math.min(arr.length, EYE_PARAM_ORDER.length); i++) {
    out[EYE_PARAM_ORDER[i]] = Number(arr[i]) || 0;
  }
  return out;
}

export class AnimationPlayer {
  constructor({ face, audio }) {
    this.face = face;
    this.audio = audio;

    this.manifest = null;
    this.ready = false;
    this.clipCache = new Map();

    this.activeClipName = null;
    this.activeFrames = null;
    this.duration_ms = 0;
    this.elapsed_ms = 0;
    this.loop = false;
    this.firedAudioIdx = new Set();

    this.currentHeadRad = null;
    this.currentLift01 = null;

    this._loadManifest();
  }

  async _loadManifest() {
    try {
      const res = await fetch('./assets/animations/animations_manifest.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.manifest = await res.json();
      this.ready = true;
    } catch (e) {
      console.error('Failed to load real Vector animations_manifest.json:', e);
    }
  }

  async _fetchClip(name) {
    if (this.clipCache.has(name)) return this.clipCache.get(name);
    const info = this.manifest?.clips?.[name];
    if (!info) return null;
    try {
      const res = await fetch(info.url);
      if (!res.ok) return null;
      const frames = await res.json();
      this.clipCache.set(name, { frames, info });
      return { frames, info };
    } catch (_) {
      return null;
    }
  }

  async playCategory(category, { loop = false } = {}) {
    if (!this.ready || !this.manifest) return false;
    const pool = this.manifest.behaviorAnims?.[category];
    if (!pool || pool.length === 0) return false;
    const name = pool[Math.floor(Math.random() * pool.length)];
    return this.playClip(name, { loop });
  }

  async playClip(name, { loop = false } = {}) {
    const loaded = await this._fetchClip(name);
    if (!loaded) return false;
    this.activeClipName = name;
    this.activeFrames = loaded.frames;
    this.duration_ms = Math.max(250, loaded.info.duration_ms || 1200);
    this.elapsed_ms = 0;
    this.loop = loop;
    this.firedAudioIdx.clear();
    return true;
  }

  stop() {
    this.activeClipName = null;
    this.activeFrames = null;
    this.currentHeadRad = null;
    this.currentLift01 = null;
  }

  isPlaying() {
    return Boolean(this.activeFrames);
  }

  update(dt_s) {
    if (!this.activeFrames) return;
    this.elapsed_ms += dt_s * 1000;

    if (this.elapsed_ms >= this.duration_ms) {
      if (this.loop) {
        this.elapsed_ms = 0;
        this.firedAudioIdx.clear();
      } else {
        this.stop();
        return;
      }
    }

    const t = this.elapsed_ms;
    let activeFace = null;
    let activeHead = null;
    let activeLift = null;

    for (let i = 0; i < this.activeFrames.length; i++) {
      const f = this.activeFrames[i];
      const trig = f.triggerTime_ms ?? 0;
      const dur = f.durationTime_ms ?? 0;

      if (f.Name === 'RobotAudioKeyFrame' && t >= trig && !this.firedAudioIdx.has(i)) {
        this.firedAudioIdx.add(i);
        const groups = f.eventGroups || [];
        for (const eg of groups) {
          const names = eg.audioName || [];
          const vols = eg.volumes || [];
          if (names.length > 0) {
            const pick = Math.floor(Math.random() * names.length);
            const evName = names[pick];
            const vol = vols[pick] ?? 1.0;
            this.audio.playWwiseEvent(evName, vol);
          }
        }
      } else if (f.Name === 'ProceduralFaceKeyFrame' && t >= trig && t <= trig + Math.max(dur, 33)) {
        activeFace = f;
      } else if (f.Name === 'HeadAngleKeyFrame' && t >= trig) {
        activeHead = f;
      } else if (f.Name === 'LiftHeightKeyFrame' && t >= trig) {
        activeLift = f;
      }
    }

    if (activeFace && this.face.applyKeyFrame) {
      this.face.applyKeyFrame({
        left: eyeArrayToObj(activeFace.leftEye),
        right: eyeArrayToObj(activeFace.rightEye),
        faceCenterX: activeFace.faceCenterX ?? 0,
        faceCenterY: activeFace.faceCenterY ?? 0,
        faceScaleX: activeFace.faceScaleX ?? 1,
        faceScaleY: activeFace.faceScaleY ?? 1,
        faceAngle: activeFace.faceAngle ?? 0,
        scanlineOpacity: activeFace.scanlineOpacity ?? 1,
      });
    }

    if (activeHead && activeHead.angle_deg !== undefined) {
      this.currentHeadRad = (Number(activeHead.angle_deg) * Math.PI) / 180;
    }
    if (activeLift && activeLift.height_mm !== undefined) {
      // Vector physical lift range is ~32mm (low) to ~92mm (high)
      this.currentLift01 = Math.max(0, Math.min(1, (Number(activeLift.height_mm) - 32) / 60));
    }
  }
}
