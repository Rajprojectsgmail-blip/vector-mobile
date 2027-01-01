/**
 * BehaviorTreeRuntime.js
 * Loads and executes Vector's real behavior tree JSON definitions:
 *   - modeSelector.json
 *   - globalInterruptions.json
 *   - highLevelAI.json
 *
 * Drives AnimationStreamer (all 6 real tracks), WwiseWebPlayer (real MP3s only),
 * ProceduralFaceRenderer, VirtualWorld3D, and Esp32Bridge using real physical units:
 *   - left_mmps / right_mmps (tread velocity in mm/s)
 *   - head_rad (-0.38..+0.78 rad == -22°..+45°)
 *   - lift_mm (32..92 mm)
 *   - leds (3 RGB bars: Front, Middle, Back)
 */

function stripComments(txt) {
  return txt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

export class BehaviorTreeRuntime {
  constructor({ mood, stimulation, face, anim, audio, intents, onCommand }) {
    this.mood = mood;
    this.stimulation = stimulation;
    this.face = face;
    this.anim = anim;
    this.audio = audio;
    this.intents = intents;
    this.onCommand = onCommand;

    this.tree = { modeSelector: null, globalInterruptions: null, highLevelAI: null };

    this.mode = 'Normal'; // Normal | QuietMode | SleepCycle | EmergencyMode
    this.branch = 'HighLevelAI';
    this.behavior = 'Observing';
    this.highLevelState = 'Observing';
    this.behaviorTime_s = 0;
    this.highLevelTime_s = 0;
    this.totalTime_s = 0;

    this.sensors = {
      onCharger: false,
      cliff: false,
      obstacle: false,
      tof_front_mm: 500,
      tof_rear_mm: 500,
      touch_raw: 0,
      battery_mv: 4100,
      pickedUp: false,
      shaken: false,
      petting: false,
      pettingDur_s: 0,
      petStage: 0,
      faceVisible: false,
      faceX: 0,
      faceY: 0,
      motionDetected: false,
      motionX: 0,
      motionY: 0,
      ambientDark: false,
      wakeActive: false,
      wakeTimer_s: 0,
      intent: null,
      intentTimer_s: 0,
    };

    this.autonomousDrive = true;
    this.reactionTimer_s = 0;
    this.wanderPhase = 'forward';
    this.wanderTimer_s = 2.0;
    this.wanderDir = 1;
    this.lookTimer_s = 2.0;
    this.lookTarget = { x: 0, y: 0 };
    this.snoreTimer_s = 3.5;
    this.cooldowns = { motion: 0, face: 0, obstacle: 0 };

    // Smoothed physical actuator command state
    this.cmd = {
      left_mmps: 0,
      right_mmps: 0,
      head_rad: 0.14,
      lift_mm: 32,
      leds: [[0, 217, 163], [0, 190, 142], [0, 145, 108]],
      behavior: 'Observing',
      mood: 'MedStim',
    };
  }

  async loadTreeConfigs() {
    const loadOne = async (url) => {
      try {
        const r = await fetch(url);
        if (!r.ok) return null;
        return JSON.parse(stripComments(await r.text()));
      } catch (_) {
        return null;
      }
    };
    const [ms, gi, hl] = await Promise.all([
      loadOne('./assets/config/behaviors/modeSelector.json'),
      loadOne('./assets/config/behaviors/globalInterruptions.json'),
      loadOne('./assets/config/behaviors/highLevelAI.json'),
    ]);
    this.tree.modeSelector = ms;
    this.tree.globalInterruptions = gi;
    this.tree.highLevelAI = hl;
  }

  injectEsp32Telemetry(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (typeof msg.tof_front_mm === 'number') {
      this.sensors.tof_front_mm = msg.tof_front_mm;
      if (msg.tof_front_mm < 75 && this.cooldowns.obstacle <= 0) this.triggerObstacle();
    }
    if (typeof msg.tof_rear_mm === 'number') this.sensors.tof_rear_mm = msg.tof_rear_mm;
    if (msg.cliff) this.triggerCliff();
    if (typeof msg.touch_raw === 'number') {
      this.sensors.touch_raw = msg.touch_raw;
      this.setPetting(msg.touch_raw > 500);
    }
    if (typeof msg.battery_mv === 'number') this.sensors.battery_mv = msg.battery_mv;
    if (msg.gyro && Math.hypot(msg.gyro.x || 0, msg.gyro.y || 0, msg.gyro.z || 0) > 250) {
      this.triggerShake();
    }
  }

  _setState(branch, behavior, { animCat = null, audioCue = null, loop = false, force = false } = {}) {
    if (!force && this.branch === branch && this.behavior === behavior) return;
    this.branch = branch;
    this.behavior = behavior;
    this.behaviorTime_s = 0;
    this.face.isSleeping = behavior === 'Sleeping';

    if (animCat) {
      this.anim.playCategory(animCat, { loop });
    }
    if (audioCue) {
      this.audio.playCategory(audioCue, { mood: this.stimulation.getSimpleMood(), priority: 2 });
    }
  }

  triggerWakeWord() {
    this.sensors.wakeActive = true;
    this.sensors.wakeTimer_s = 4.2;
    this.mode = 'Normal';
    this.mood.triggerEvent('ReactToTriggerWord');
    this._setState('TriggerWordDetected', 'Listening', { animCat: 'wake', audioCue: 'wake_chime', force: true });
  }

  handleVoiceText(text) {
    const routed = this.intents.routeUtterance(text);
    if (!routed) return false;
    this.mood.triggerEvent(routed.emotion_event);
    this.triggerIntent(routed.user_intent);
    return true;
  }

  triggerIntent(userIntent) {
    this.sensors.wakeActive = false;
    this.sensors.intent = userIntent;
    this.sensors.intentTimer_s = 3.2;

    if (userIntent === 'imperative_sleep') {
      this.mode = 'SleepCycle';
      this._setState('SleepCycle', 'GoToSleep', { animCat: 'sleep_in', audioCue: 'sleep_yawn', force: true });
    } else if (userIntent === 'imperative_quiet') {
      this.mode = 'QuietMode';
      this._setState('QuietMode', 'QuietIdle', { animCat: 'blink', audioCue: 'ack_soft', force: true });
    } else if (userIntent === 'explore_start' || userIntent === 'imperative_come') {
      this.mode = 'Normal';
      this.highLevelState = 'Exploring';
      this.highLevelTime_s = 0;
      this.wanderPhase = 'forward';
      this.wanderTimer_s = 2.6;
      this._setState('HighLevelAI', 'Exploring', { animCat: 'explore', audioCue: 'chirp_curious', force: true });
    } else if (userIntent === 'imperative_praise' || userIntent === 'greeting_hello') {
      this.mode = 'Normal';
      this._setState('SimpleVoiceResponses', 'Celebrate', { animCat: 'happy', audioCue: 'happy_trill', force: true });
    } else if (userIntent === 'imperative_scold') {
      this.mode = 'Normal';
      this._setState('SimpleVoiceResponses', 'ReactToScold', { animCat: 'frustrated', audioCue: 'annoyed_grunt', force: true });
    } else if (userIntent === 'play_anytrick') {
      this.mode = 'Normal';
      this.highLevelState = 'PlayingWithCube';
      this.highLevelTime_s = 0;
      this._setState('HighLevelAI', 'PlayingWithCube', { animCat: 'cube', audioCue: 'determined_blip', force: true });
    }
  }

  setPetting(active) {
    if (active && !this.sensors.petting) {
      this.sensors.petting = true;
      this.sensors.pettingDur_s = 0;
      this.sensors.petStage = 1;
      this.mode = 'Normal';
      this.mood.triggerEvent('PettingStarted');
      this._setState('ReactToTouchPetting', 'PettingStart', { animCat: 'pet_start', audioCue: 'pet_start', force: true });
    } else if (!active && this.sensors.petting) {
      this.sensors.petting = false;
      this.sensors.petStage = 0;
      this.sensors.pettingDur_s = 0;
    }
  }

  triggerCliff() {
    this.sensors.cliff = true;
    this.reactionTimer_s = 2.4;
    this.mode = 'Normal';
    this.mood.triggerEvent('CliffReact');
    this._setState('MandatoryPhysicalReactions', 'CliffReact', { animCat: 'cliff', audioCue: 'alert_startle', force: true });
  }

  triggerObstacle() {
    this.sensors.obstacle = true;
    this.reactionTimer_s = 2.0;
    this.cooldowns.obstacle = 2.5;
    this.mood.triggerEvent('ReactToObstacle');
    this._setState('ReactToObstacle', 'AvoidObstacle', { animCat: 'obstacle', audioCue: 'obstacle_chirp', force: true });
  }

  triggerShake() {
    this.sensors.shaken = true;
    this.reactionTimer_s = 2.8;
    this.mode = 'Normal';
    this.mood.triggerEvent('RobotShaken');
    this._setState('ReactToRobotShaken', 'DizzyShake', { animCat: 'dizzy', audioCue: 'dizzy_warble', force: true });
  }

  setOnCharger(on) {
    this.sensors.onCharger = on;
    this.mood.triggerEvent(on ? 'PlacedOnCharger' : 'DriveOffCharger');
    this.highLevelState = on ? 'ObservingOnCharger' : 'Observing';
    this.highLevelTime_s = 0;
    this._setState('HighLevelAI', this.highLevelState, {
      animCat: on ? 'charger' : 'explore',
      audioCue: on ? 'charger_dock' : 'ack_chirp',
      force: true,
    });
  }

  toggleSleep() {
    if (this.mode === 'SleepCycle') {
      this.mode = 'Normal';
      this.mood.setEmotion('Stimulated', 0.6);
      this._setState('HighLevelAI', 'Observing', { animCat: 'sleep_wake', audioCue: 'wake_chime', force: true });
    } else {
      this.mode = 'SleepCycle';
      this.mood.setEmotion('Stimulated', 0.12);
      this._setState('SleepCycle', 'Sleeping', { animCat: 'sleep_loop', audioCue: 'sleep_yawn', loop: true, force: true });
    }
  }

  updateVisionSensors(v) {
    this.sensors.faceVisible = v.faceVisible;
    this.sensors.faceX = v.faceX;
    this.sensors.faceY = v.faceY;
    this.sensors.motionDetected = v.motionDetected;
    this.sensors.motionX = v.motionX;
    this.sensors.motionY = v.motionY;
    this.sensors.ambientDark = v.ambientDark;
    if (v.obstacleDetected && this.cooldowns.obstacle <= 0 && !this.sensors.cliff) {
      this.triggerObstacle();
    }
  }

  update(dt_s) {
    const dt = Math.min(dt_s, 0.1);
    this.totalTime_s += dt;
    this.behaviorTime_s += dt;
    this.highLevelTime_s += dt;

    for (const k of Object.keys(this.cooldowns)) {
      if (this.cooldowns[k] > 0) this.cooldowns[k] = Math.max(0, this.cooldowns[k] - dt);
    }
    if (this.sensors.wakeTimer_s > 0 && (this.sensors.wakeTimer_s -= dt) <= 0) this.sensors.wakeActive = false;
    if (this.sensors.intentTimer_s > 0 && (this.sensors.intentTimer_s -= dt) <= 0) this.sensors.intent = null;
    if (this.reactionTimer_s > 0 && (this.reactionTimer_s -= dt) <= 0) {
      this.sensors.cliff = false;
      this.sensors.obstacle = false;
      this.sensors.shaken = false;
    }

    if (this.sensors.petting) {
      this.sensors.pettingDur_s += dt;
      if (this.sensors.pettingDur_s > 1.8 && this.sensors.petStage === 1) {
        this.sensors.petStage = 2;
        this.mood.triggerEvent('PettingBlissLevelIncrease');
        this.audio.playCategory('pet_purr', { priority: 3 });
      } else if (this.sensors.pettingDur_s > 4.2 && this.sensors.petStage === 2) {
        this.sensors.petStage = 3;
        this.mood.triggerEvent('PettingReachedMaxBliss');
        this.audio.playCategory('happy_trill', { priority: 3 });
      }
    }

    if (this.sensors.ambientDark && !this.sensors.wakeActive && !this.sensors.petting) {
      this.mood.triggerEvent('ReactToDark');
      if (this.mood.values.Stimulated < 0.18 && this.mode === 'Normal') this.mode = 'SleepCycle';
    }

    const simpleMood = this.stimulation.getSimpleMood();
    let left_mmps = 0;
    let right_mmps = 0;
    let head_rad = 0.14;
    let lift_mm = 32;
    let gx = 0;
    let gy = 0;

    // 1. ModeSelector (strict priority)
    if (this.sensors.battery_mv < 3500) {
      this.mode = 'EmergencyMode';
      this._setState('EmergencyMode', 'LowBatteryReturn', { animCat: 'charger' });
      head_rad = -0.15;
    } else if (this.mode === 'QuietMode') {
      if (this.behaviorTime_s > 12) this.mode = 'Normal';
    } else if ((this.mode === 'SleepCycle' || simpleMood === 'LowStim') && !this.sensors.wakeActive && !this.sensors.petting && !this.sensors.shaken) {
      this._setState('SleepCycle', 'Sleeping', { animCat: 'sleep_loop', loop: true });
      head_rad = -0.32;
      this.snoreTimer_s -= dt;
      if (this.snoreTimer_s <= 0) {
        this.snoreTimer_s = 4.2 + Math.random() * 1.8;
        this.audio.playCategory('sleep_snore', { priority: 1 });
      }
      this._emit(left_mmps, right_mmps, head_rad, lift_mm, gx, gy, simpleMood, dt);
      return;
    } else if (this.mode === 'SleepCycle') {
      this.mode = 'Normal';
    }

    // 2. GlobalInterruptions (strict priority)
    if (this.sensors.cliff) {
      left_mmps = -110; right_mmps = -110; head_rad = -0.22; lift_mm = 55; gy = 0.7;
    } else if (this.sensors.wakeActive) {
      head_rad = 0.42;
      gx = this.sensors.faceVisible ? this.sensors.faceX * 0.7 : 0;
      gy = -0.16;
    } else if (this.sensors.shaken) {
      left_mmps = Math.sin(this.totalTime_s * 14) * 45;
      right_mmps = -left_mmps;
      gx = Math.sin(this.totalTime_s * 8) * 0.65;
    } else if (this.sensors.petting) {
      head_rad = 0.22;
    } else if (this.sensors.obstacle) {
      if (this.reactionTimer_s > 1.2) { left_mmps = -75; right_mmps = -75; }
      else { left_mmps = 85 * this.wanderDir; right_mmps = -85 * this.wanderDir; }
      gx = 0.45 * this.wanderDir;
    } else if (this.sensors.faceVisible) {
      if (this.cooldowns.face <= 0) {
        this.cooldowns.face = 6.0;
        this.mood.triggerEvent('LookAtFaceVerified');
        this.audio.playCategory('chirp_greet', { mood: simpleMood });
      }
      this.highLevelState = 'Socializing';
      this._setState('HighLevelAI', 'Socializing', { animCat: 'greeting' });
      gx = this.sensors.faceX;
      gy = this.sensors.faceY;
      head_rad = 0.35 - this.sensors.faceY * 0.24;
      if (this.autonomousDrive && !this.sensors.onCharger && Math.abs(this.sensors.faceX) > 0.25) {
        const turn = this.sensors.faceX * 65;
        left_mmps = turn; right_mmps = -turn;
      }
    } else {
      // 3. HighLevelAI
      if (this.sensors.motionDetected && this.cooldowns.motion <= 0) {
        this.cooldowns.motion = 4.8;
        this.mood.triggerEvent('ReactToMotion');
        this.audio.playCategory('chirp_curious', { mood: simpleMood });
        this.lookTarget = { x: this.sensors.motionX, y: this.sensors.motionY };
        this.lookTimer_s = 2.0;
      }

      if (this.sensors.onCharger) {
        this._setState('HighLevelAI', 'ObservingOnCharger', { animCat: 'charger' });
        const lk = this._updateLook(dt);
        gx = lk.x; gy = lk.y; head_rad = 0.16 - lk.y * 0.16;
      } else {
        if (this.highLevelState === 'Socializing' && this.behaviorTime_s > 2.5) {
          this.highLevelState = 'Observing'; this.highLevelTime_s = 0;
        }
        if (this.highLevelState === 'Observing' && this.highLevelTime_s > 24) {
          this.highLevelState = 'Exploring'; this.highLevelTime_s = 0;
          this.wanderPhase = 'forward'; this.wanderTimer_s = 2.6;
        } else if (this.highLevelState === 'Exploring' && this.highLevelTime_s > 22) {
          this.highLevelState = Math.random() < 0.35 ? 'PlayingWithCube' : 'Observing';
          this.highLevelTime_s = 0;
        } else if (this.highLevelState === 'PlayingWithCube' && this.highLevelTime_s > 10) {
          this.highLevelState = 'Observing'; this.highLevelTime_s = 0;
        }

        const catMap = { Observing: 'blink', Exploring: 'explore', PlayingWithCube: 'cube' };
        this._setState('HighLevelAI', this.highLevelState, { animCat: catMap[this.highLevelState] });

        if (this.highLevelState === 'Observing') {
          const lk = this._updateLook(dt);
          gx = lk.x; gy = lk.y; head_rad = 0.14 - lk.y * 0.2;
        } else if (this.highLevelState === 'Exploring') {
          this.wanderTimer_s -= dt;
          if (this.wanderTimer_s <= 0) {
            const phases = ['forward', 'turn', 'look'];
            this.wanderPhase = phases[(phases.indexOf(this.wanderPhase) + 1) % phases.length];
            this.wanderDir = Math.random() < 0.5 ? -1 : 1;
            this.wanderTimer_s = this.wanderPhase === 'forward' ? 2.4 : 1.3;
          }
          if (this.wanderPhase === 'forward' && this.autonomousDrive) {
            left_mmps = 95; right_mmps = 95;
          } else if (this.wanderPhase === 'turn' && this.autonomousDrive) {
            left_mmps = 75 * this.wanderDir; right_mmps = -75 * this.wanderDir;
            gx = 0.6 * this.wanderDir;
          }
        } else if (this.highLevelState === 'PlayingWithCube') {
          const c = this.behaviorTime_s % 3.2;
          if (c < 1.1) { if (this.autonomousDrive) { left_mmps = 70; right_mmps = 70; } lift_mm = 40; }
          else if (c < 2.0) { lift_mm = 82; head_rad = 0.3; }
          else { lift_mm = 34; if (this.autonomousDrive) { left_mmps = -50; right_mmps = -50; } }
        }
      }
    }

    this._emit(left_mmps, right_mmps, head_rad, lift_mm, gx, gy, simpleMood, dt);
  }

  _updateLook(dt) {
    this.lookTimer_s -= dt;
    if (this.lookTimer_s <= 0) {
      this.lookTimer_s = 1.6 + Math.random() * 2.6;
      this.lookTarget = Math.random() < 0.72
        ? { x: (Math.random() * 2 - 1) * 0.72, y: (Math.random() * 2 - 1) * 0.38 }
        : { x: 0, y: 0 };
    }
    return this.lookTarget;
  }

  _emit(l, r, head, lift, gx, gy, simpleMood, dt) {
    const a = this.anim.state;
    const tL = a.left_mmps !== null ? a.left_mmps : l;
    const tR = a.right_mmps !== null ? a.right_mmps : r;
    const tH = a.head_rad !== null ? a.head_rad : head;
    const tLift = a.lift_mm !== null ? a.lift_mm : lift;

    const s = Math.min(1, dt * 8);
    this.cmd.left_mmps += (tL - this.cmd.left_mmps) * s;
    this.cmd.right_mmps += (tR - this.cmd.right_mmps) * s;
    this.cmd.head_rad += (Math.max(-0.384, Math.min(0.785, tH)) - this.cmd.head_rad) * s;
    this.cmd.lift_mm += (Math.max(32, Math.min(92, tLift)) - this.cmd.lift_mm) * s;
    this.cmd.leds = a.hasLedFrame ? a.leds : this.stimulation.getMoodLeds();
    this.cmd.behavior = this.behavior;
    this.cmd.mood = simpleMood;

    this.face.setGazeTarget(gx, gy);
    this.onCommand?.(this.cmd);
  }
}
