/**
 * AnimationStreamer.js
 * Native 30ms (~33.33 Hz) multi-track animation streamer driving ALL real tracks
 * from ./assets/animations/clips/*.json + ./assets/animationGroups/ +
 * ./assets/config/AnimationTriggerMap.json + ./assets/sprites/sprites_manifest.json:
 *   1. ProceduralFaceKeyFrame -> ProceduralFaceRenderer
 *   2. FaceAnimationKeyFrame  -> Real Vector PNG sprite sequences on 184x96 OLED
 *   3. HeadAngleKeyFrame      -> -22° to +45°
 *   4. LiftHeightKeyFrame     -> 32mm to 92mm
 *   5. BodyMotionKeyFrame     -> mm/s & arc radius_mm
 *   6. RobotAudioKeyFrame     -> Exact Wwise Event -> WwiseWebPlayer (with real Stim_01..04 switch!)
 *   7. BackpackLightsKeyFrame -> 3 RGB LEDs
 */

const TICK_MS = 30;
const AXLE_HALF_MM = 24.0;

export class AnimationGroupChooser {
  constructor() {
    this.groups = {};
    this.cooldowns = new Map();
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
      const moodFactor = entry.Mood === mood ? 4.0 : entry.Mood === 'Default' ? 1.0 : 0.2;
      const effW = w * moodFactor;
      candidates.push({ entry, effW });
      totalWeight += effW;
    }
    if (candidates.length === 0) {
      // Fallback ignore cooldowns if all clips in group are cooling down
      for (const entry of grp.anims) {
        if (!validClipSet || validClipSet.has(entry.Name)) return entry.Name;
      }
      return null;
    }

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
    this.spritesManifest = null;
    this.triggerMap = {};
    this.ready = false;

    this.activeClipName = null;
    this.activeFrames = null;
    this.duration_ms = 0;
    this.elapsed_ms = 0;
    this.tickAccum_ms = 0;
    this.loop = false;
    this.firedAudio = new Set();

    this.state = {
      head_rad: null,
      lift_mm: null,
      left_mmps: null,
      right_mmps: null,
      leds: [[0, 217, 163], [0, 217, 163], [0, 217, 163]],
      hasLedFrame: false,
    };

    this._init();
  }

  async _init() {
    await Promise.all([
      this.groupChooser.load(),
      fetch('./assets/config/AnimationTriggerMap.json')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          const pairs = Array.isArray(d) ? d : d?.Pairs || [];
          for (const pair of pairs) {
            if (pair.CladEvent && pair.AnimName) {
              this.triggerMap[pair.CladEvent] = pair.AnimName;
            }
          }
        })
        .catch(() => {}),
      fetch('./assets/sprites/sprites_manifest.json')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { this.spritesManifest = d; })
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

  async playGroup(groupName, mood = 'Default', opts = {}) {
    const pick = this.groupChooser.choose(groupName, mood, performance.now() / 1000, this.validClipSet);
    if (pick) return this.playClip(pick, opts);
    return false;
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

  async playClip(name, { loop = false } = {}) {
    const loaded = await this._fetchClip(name);
    if (!loaded) return false;
    this.activeClipName = name;
    this.activeFrames = loaded.frames;
    this.duration_ms = Math.max(120, loaded.info.duration_ms || 1000);
    this.elapsed_ms = 0;
    this.tickAccum_ms = TICK_MS;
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
    this.face.clearSprite?.();
  }

  isPlaying() {
    return Boolean(this.activeFrames);
  }

  update(dt_s, { simpleMood = 'MedStim', stimulated = 0.5 } = {}) {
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

    if (this.tickAccum_ms < TICK_MS) return;
    this.tickAccum_ms -= TICK_MS;

    const t = this.elapsed_ms;
    let faceKf = null;
    let spriteKf = null;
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
            this.audio.playEvent(names[idx], {
              stimulated,
              volume: vols[idx] ?? 1.0,
              priority: 2,
            });
          }
        }
      } else if (f.Name === 'ProceduralFaceKeyFrame' && t >= trig && t <= trig + Math.max(dur, 40)) {
        faceKf = f;
      } else if (f.Name === 'FaceAnimationKeyFrame' && t >= trig && t <= trig + Math.max(dur, 40)) {
        spriteKf = f;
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

    if (spriteKf && this.spritesManifest) {
      const animName = spriteKf.animName;
      const seq = this.spritesManifest.sequences?.[animName];
      if (seq && seq.length > 0) {
        const rel = Math.max(0, t - (Number(spriteKf.triggerTime_ms) || 0));
        const frameIdx = Math.min(seq.length - 1, Math.floor(rel / TICK_MS));
        this.face.showSpriteUrl(seq[frameIdx], 90);
      } else {
        const ind = this.spritesManifest.independent?.[animName];
        if (ind) this.face.showSpriteUrl(ind, 90);
      }
    }

    if (headKf && headKf.angle_deg !== undefined) {
      const deg = Math.max(-22, Math.min(45, Number(headKf.angle_deg)));
      this.state.head_rad = (deg * Math.PI) / 180;
    }

    if (liftKf && liftKf.height_mm !== undefined) {
      this.state.lift_mm = Math.max(32, Math.min(92, Number(liftKf.height_mm)));
    }

    if (bodyKf) {
      const v = Number(bodyKf.speed) || 0;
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
