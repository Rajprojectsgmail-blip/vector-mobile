/**
 * AnimationStreamer.js
 * Runs Vector's native 30ms keyframe tick (~33.33 Hz) across ALL 6 synchronized tracks
 * extracted directly from kercre123/victor-animation-assets:
 *   (a) ProceduralFaceKeyFrame   -> ProceduralFaceRenderer
 *   (b) HeadAngleKeyFrame        -> -22° to +45°
 *   (c) LiftHeightKeyFrame       -> 32mm to 92mm
 *   (d) BodyMotionKeyFrame       -> left/right wheel speed mm/s & arc radius_mm
 *   (e) RobotAudioKeyFrame       -> WwiseWebPlayer (real MP3 clips only)
 *   (f) BackpackLightsKeyFrame   -> 3 RGB LEDs (Front, Middle, Back)
 *
 * Includes AnimationGroupChooser using mood weights & cooldowns from the 637 imported
 * animationGroups/*.json files.
 */

const TICK_MS = 30;
const AXLE_HALF_MM = 24.0; // Vector tread center-to-center half-width (~48mm total)

export class AnimationGroupChooser {
  constructor() {
    this.groups = {};
    this.cooldowns = new Map(); // animName -> readyTime_s
    this.ready = false;
    this.totalGroups = 0;
  }

  async load() {
    try {
      const res = await fetch('./assets/animationGroups/animation_groups_manifest.json');
      if (!res.ok) return;
      const data = await res.json();
      this.groups = data.groups || {};
      this.totalGroups = data.totalGroups || 0;
      this.ready = true;
    } catch (_) {}
  }

  choose(groupName, mood = 'Default', now_s = 0, validClipSet = null) {
    const grp = this.groups[groupName];
    if (!grp || !Array.isArray(grp.anims) || grp.anims.length === 0) return null;

    const candidates = [];
    let totalWeight = 0;
    for (const entry of grp.anims) {
      const name = entry.Name;
      if (validClipSet && !validClipSet.has(name)) continue;
      const cdUntil = this.cooldowns.get(name) || 0;
      if (now_s < cdUntil) continue;
      const w = Number(entry.Weight) || 0;
      if (w <= 0) continue;
      // Exact mood matching boost: prefer matching SimpleMood over Default
      const moodFactor = entry.Mood === mood ? 3.0 : entry.Mood === 'Default' ? 1.0 : 0.35;
      const effW = w * moodFactor;
      candidates.push({ entry, effW });
      totalWeight += effW;
    }
    if (candidates.length === 0) return null;

    let r = Math.random() * totalWeight;
    for (const c of candidates) {
      r -= c.effW;
      if (r <= 0) {
        const cd = Number(c.entry.CooldownTime_Sec) || 0;
        if (cd > 0) this.cooldowns.set(c.entry.Name, now_s + cd);
        return c.entry.Name;
      }
    }
    return candidates[0].entry.Name;
  }
}

export class AnimationStreamer {
  constructor({ faceRenderer, audioPlayer }) {
    this.face = faceRenderer;
    this.audio = audioPlayer;
    this.groupChooser = new AnimationGroupChooser();

    this.clipsManifest = null;
    this.validClipSet = new Set();
    this.clipCache = new Map();
    this.ready = false;

    this.activeClipName = null;
    this.activeFrames = null;
    this.duration_ms = 0;
    this.elapsed_ms = 0;
    this.tickAccum_ms = 0;
    this.loop = false;
    this.firedAudio = new Set();

    // Live synchronized actuator outputs from all 6 tracks
    this.state = {
      head_rad: null,
      lift_mm: null,
      left_mmps: null,
      right_mmps: null,
      leds: [[0, 217, 163], [0, 217, 163], [0, 217, 163]], // Front, Middle, Back (0..255)
      hasLedFrame: false,
    };

    this.triggerMap = {};
    this._init();
  }

  async _init() {
    await Promise.all([
      this.groupChooser.load(),
      fetch('./assets/config/AnimationTriggerMap.json')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d) return;
          for (const pair of d.Pairs || []) {
            if (pair.CladEvent && pair.AnimName) {
              this.triggerMap[pair.CladEvent] = pair.AnimName;
            }
          }
        })
        .catch(() => {}),
      fetch('./assets/animations/animations_manifest.json')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d) return;
          this.clipsManifest = d;
          this.validClipSet = new Set(Object.keys(d.clips || {}));
          this.ready = true;
        })
        .catch(() => {}),
    ]);
  }

  async playTrigger(cladTriggerName, mood = 'Default', opts = {}) {
    const groupOrAnim = this.triggerMap[cladTriggerName];
    if (!groupOrAnim) return false;
    if (this.groupChooser.groups[groupOrAnim]) {
      return this.playGroup(groupOrAnim, mood, opts);
    }
    return this.playClip(groupOrAnim, opts);
  }

  async _fetchClip(name) {
    if (this.clipCache.has(name)) return this.clipCache.get(name);
    const info = this.clipsManifest?.clips?.[name];
    if (!info) return null;
    try {
      const res = await fetch(info.url);
      if (!res.ok) return null;
      const frames = await res.json();
      const loaded = { frames, info };
      this.clipCache.set(name, loaded);
      return loaded;
    } catch (_) {
      return null;
    }
  }

  async playGroup(groupName, mood = 'Default', { loop = false } = {}) {
    const pick = this.groupChooser.choose(groupName, mood, performance.now() / 1000, this.validClipSet);
    if (pick) return this.playClip(pick, { loop });
    return false;
  }

  async playCategory(category, { loop = false } = {}) {
    const pool = this.clipsManifest?.behaviorAnims?.[category];
    if (!pool || pool.length === 0) return false;
    const name = pool[Math.floor(Math.random() * pool.length)];
    return this.playClip(name, { loop });
  }

  async playClip(name, { loop = false } = {}) {
    const loaded = await this._fetchClip(name);
    if (!loaded) return false;
    this.activeClipName = name;
    this.activeFrames = loaded.frames;
    this.duration_ms = Math.max(240, loaded.info.duration_ms || 1200);
    this.elapsed_ms = 0;
    this.tickAccum_ms = TICK_MS; // evaluate frame 0 immediately
    this.loop = loop;
    this.firedAudio.clear();
    return true;
  }

  stop() {
    this.activeClipName = null;
    this.activeFrames = null;
    this.state.head_rad = null;
    this.state.lift_mm = null;
    this.state.left_mmps = null;
    this.state.right_mmps = null;
    this.state.hasLedFrame = false;
  }

  isPlaying() {
    return Boolean(this.activeFrames);
  }

  update(dt_s, currentMood = 'MedStim') {
    if (!this.activeFrames) return;
    const dtMs = dt_s * 1000;
    this.elapsed_ms += dtMs;
    this.tickAccum_ms += dtMs;

    if (this.elapsed_ms >= this.duration_ms) {
      if (this.loop) {
        this.elapsed_ms = 0;
        this.tickAccum_ms = TICK_MS;
        this.firedAudio.clear();
      } else {
        this.stop();
        return;
      }
    }

    // Native 30ms keyframe tick (~33.33 Hz)
    if (this.tickAccum_ms < TICK_MS) return;
    this.tickAccum_ms -= TICK_MS;

    const t = this.elapsed_ms;
    let faceKf = null;
    let headKf = null;
    let liftKf = null;
    let bodyKf = null;
    let ledKf = null;

    for (let i = 0; i < this.activeFrames.length; i++) {
      const f = this.activeFrames[i];
      const trig = Number(f.triggerTime_ms) || 0;
      const dur = Number(f.durationTime_ms) || 0;

      if (f.Name === 'RobotAudioKeyFrame' && t >= trig && !this.firedAudio.has(i)) {
        this.firedAudio.add(i);
        for (const eg of f.eventGroups || []) {
          const names = eg.audioName || [];
          const vols = eg.volumes || [];
          if (names.length > 0) {
            const idx = Math.floor(Math.random() * names.length);
            this.audio.playEvent(names[idx], { mood: currentMood, volume: vols[idx] ?? 1.0 });
          }
        }
      } else if (f.Name === 'ProceduralFaceKeyFrame' && t >= trig && t <= trig + Math.max(dur, 40)) {
        faceKf = f;
      } else if (f.Name === 'HeadAngleKeyFrame' && t >= trig && t <= trig + Math.max(dur, 40)) {
        headKf = f;
      } else if (f.Name === 'LiftHeightKeyFrame' && t >= trig && t <= trig + Math.max(dur, 40)) {
        liftKf = f;
      } else if (f.Name === 'BodyMotionKeyFrame' && t >= trig && t <= trig + Math.max(dur, 40)) {
        bodyKf = f;
      } else if (f.Name === 'BackpackLightsKeyFrame' && t >= trig && t <= trig + Math.max(dur, 40)) {
        ledKf = f;
      }
    }

    if (faceKf) this.face.applyProceduralKeyFrame(faceKf);

    if (headKf && headKf.angle_deg !== undefined) {
      const deg = Math.max(-22, Math.min(45, Number(headKf.angle_deg)));
      this.state.head_rad = (deg * Math.PI) / 180;
    }

    if (liftKf && liftKf.height_mm !== undefined) {
      this.state.lift_mm = Math.max(32, Math.min(92, Number(liftKf.height_mm)));
    }

    if (bodyKf) {
      const v = Number(bodyKf.speed) || 0; // mm/s
      const r = Number(bodyKf.radius_mm) || 0;
      if (Math.abs(r) < 1) {
        this.state.left_mmps = v;
        this.state.right_mmps = v;
      } else {
        this.state.left_mmps = v * ((r - AXLE_HALF_MM) / r);
        this.state.right_mmps = v * ((r + AXLE_HALF_MM) / r);
      }
    } else {
      this.state.left_mmps = null;
      this.state.right_mmps = null;
    }

    if (ledKf) {
      const toRgb = (arr) =>
        Array.isArray(arr)
          ? [Math.round((arr[0] || 0) * 255), Math.round((arr[1] || 0) * 255), Math.round((arr[2] || 0) * 255)]
          : [0, 0, 0];
      const f = toRgb(ledKf.Front);
      const m = toRgb(ledKf.Middle);
      const b = toRgb(ledKf.Back);
      const sum = f[0] + f[1] + f[2] + m[0] + m[1] + m[2] + b[0] + b[1] + b[2];
      this.state.hasLedFrame = sum > 0;
      if (sum > 0) this.state.leds = [f, m, b];
    } else {
      this.state.hasLedFrame = false;
    }
  }
}
