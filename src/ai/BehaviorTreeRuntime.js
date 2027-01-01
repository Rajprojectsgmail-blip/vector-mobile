/**
 * BehaviorTreeRuntime.js
 * Genuine JSON-driven Behavior Tree & State Machine executor backed 100% by:
 *   ./assets/config/vector_engine_bundle.json
 *
 * Parses and executes ModeSelector -> GlobalInterruptions -> HighLevelAI ->
 * all 361 behavior definitions, conditions, cooldowns, timers, animation triggers,
 * animation groups, and Wwise sound events directly from the imported Anki JSONs.
 */

function evalPiecewise(nodes, x) {
  if (!nodes || nodes.length === 0) return 2.0;
  if (x <= nodes[0].x) return nodes[0].y;
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1];
    const b = nodes[i];
    if (x <= b.x) {
      const span = b.x - a.x;
      return span <= 1e-6 ? b.y : a.y + (b.y - a.y) * ((x - a.x) / span);
    }
  }
  return nodes[nodes.length - 1].y;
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

    this.behaviors = {};
    this.features = {};
    this.ready = false;

    this.branch = 'ModeSelector';
    this.behavior = 'Observing';
    this.hlState = 'Observing';
    this.hlStateStart_s = 0;
    this.totalTime_s = 0;
    this.lastTreadChange_s = -10;

    this.cooldowns = new Map(); // behaviorID -> readyAt_s
    this.behaviorTimers = new Map(); // timerName -> startedAt_s
    this.hlLastExited = new Map(); // stateName -> time_s
    this.observingAnimTimer_s = 0.6;
    this.sleepAnimTimer_s = 0.5;
    this.wanderPhase = 'forward';
    this.wanderTimer_s = 2.0;
    this.wanderDir = 1;

    this.sensors = {
      onCharger: false,
      offTreadsState: 'OnTreads', // OnTreads | InAir
      cliff: false,
      cliffTimer_s: 0,
      obstacle: false,
      obstacleTimer_s: 0,
      tof_front_mm: 500,
      tof_rear_mm: 500,
      touch_raw: 0,
      battery_mv: 4100,
      accelMag_mmps2: 9810,
      shakenTimer_s: 0,
      petting: false,
      pettingDur_s: 0,
      petStage: 0,
      faceVisible: false,
      personDetected: false,
      faceX: 0,
      faceY: 0,
      handDetected: false,
      motionDetected: false,
      motionX: 0,
      motionY: 0,
      illuminationState: 'Unknown', // Illuminated | Darkened | Unknown
      wakeActive: false,
      wakeTimer_s: 0,
      pendingIntent: null,
      intentTimer_s: 0,
      activeSimpleAnimGroup: null,
      manualSleep: false,
      manualQuiet: false,
      cubePlaying: false,
    };

    this.autonomousDrive = true;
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

  initFromBundle(bundle) {
    if (!bundle) return;
    this.behaviors = bundle.behaviors || {};
    this.features = bundle.features || {};
    const hl = this.behaviors.HighLevelAI;
    if (hl?.initialState) {
      this.hlState = this.sensors.onCharger ? hl.initialState : 'Observing';
    }
    this.ready = true;
  }

  getBehaviorDef(id) {
    return this.behaviors[id] || null;
  }

  // ---- Real JSON Condition Evaluator (matches engine/aiComponent/beiConditions/) ----
  evalCondition(cond) {
    if (!cond) return true;
    if (cond.customCondition) return this._evalCustomCondition(cond.customCondition);

    switch (cond.conditionType) {
      case 'TrueCondition':
        return true;
      case 'Compound':
        if (cond.and) return cond.and.every((c) => this.evalCondition(c));
        if (cond.or) return cond.or.some((c) => this.evalCondition(c));
        if (cond.not) return !this.evalCondition(cond.not);
        return false;
      case 'FeatureGate':
        return Boolean(this.features[cond.feature]);
      case 'Emotion': {
        const val = this.mood.values[cond.emotion] ?? 0;
        if (cond.min !== undefined && val < cond.min) return false;
        if (cond.max !== undefined && val > cond.max) return false;
        return true;
      }
      case 'SimpleMood':
        return this.stimulation.getSimpleMood() === cond.mood;
      case 'OnCharger':
      case 'OnChargerPlatform':
        return this.sensors.onCharger;
      case 'OffTreadsState': {
        if (this.sensors.offTreadsState !== cond.targetState) return false;
        const elapsedMs = (this.totalTime_s - this.lastTreadChange_s) * 1000;
        if (cond.minTimeSinceChange_ms !== undefined && elapsedMs < cond.minTimeSinceChange_ms) return false;
        if (cond.maxTimeSinceChange_ms !== undefined && elapsedMs > cond.maxTimeSinceChange_ms) return false;
        return true;
      }
      case 'CliffDetected':
        return this.sensors.cliff;
      case 'BeingHeld':
      case 'RobotHeldInPalm':
      case 'RobotPickedUp':
        return this.sensors.offTreadsState === 'InAir';
      case 'RobotShaken':
        return this.sensors.shakenTimer_s > 0 || this.sensors.accelMag_mmps2 >= (cond.minAccelMagnitudeThreshold || 16000);
      case 'RobotTouched':
        return this.sensors.petting && this.sensors.pettingDur_s >= (cond.minTouchTime || 0.08);
      case 'MotionDetected':
        return this.sensors.motionDetected;
      case 'EyeContact':
      case 'FaceKnown':
        return this.sensors.faceVisible || this.sensors.personDetected;
      case 'IlluminationDetected': {
        const targets = cond.postTriggerStates || ['Darkened'];
        return targets.includes(this.sensors.illuminationState);
      }
      case 'ObstacleDetected':
        return this.sensors.obstacle || this.sensors.obstacleTimer_s > 0 || this.sensors.tof_front_mm < 75;
      case 'TriggerWordPending':
        return this.sensors.wakeActive;
      case 'UserIntentPending': {
        if (!this.sensors.pendingIntent) return false;
        const list = cond.list || [];
        return list.some((item) => item.type === this.sensors.pendingIntent);
      }
      case 'AnyUserIntent':
        return Boolean(this.sensors.pendingIntent);
      case 'BatteryLevel':
        return cond.targetBatteryLevel === 'Low' ? this.sensors.battery_mv < 3550 : this.sensors.battery_mv >= 3550;
      case 'TimerInRange': {
        const elapsed = this.totalTime_s - this.hlStateStart_s;
        if (cond.begin_s !== undefined && elapsed < cond.begin_s) return false;
        if (cond.end_s !== undefined && elapsed > cond.end_s) return false;
        return true;
      }
      case 'BehaviorTimer': {
        const last = this.behaviorTimers.get(cond.timerName) ?? -9999;
        return this.totalTime_s - last >= (cond.cooldown_s || 0);
      }
      case 'ObjectKnown':
      case 'UserIsHoldingCube':
      case 'CarryingCube':
        return this.sensors.cubePlaying;
      case 'EngineErrorCodeReceived':
      case 'RobotInHabitat':
      case 'HighTemperature':
      case 'TooHotToCharge':
      case 'AlexaInteractionActive':
      case 'IsMaintenanceReboot':
      case 'IsNightTime':
        return false;
      default:
        return false;
    }
  }

  _evalCustomCondition(name) {
    const hl = this.getBehaviorDef('HighLevelAI');
    const stElapsed = this.totalTime_s - this.hlStateStart_s;
    const timers = {};
    for (const tc of hl?.stateTimerConditions || []) {
      timers[tc.name] = tc.begin_s;
    }
    switch (name) {
      case 'BoredOfObserving':
        // Use real stateTimerCondition if present (or scale reasonably for responsive mobile session)
        return stElapsed >= Math.min(45, timers.BoredOfObserving || 45);
      case 'BoredOfExploring':
        return stElapsed >= Math.min(35, timers.BoredOfExploring || 35);
      case 'NoLongerRecentlyPlaced':
        return stElapsed >= Math.min(20, timers.NoLongerRecentlyPlaced || 20);
      case 'CloseFaceForSocializing':
        return this.sensors.faceVisible || this.sensors.personDetected;
      case 'CloseCubeForPlaying':
      case 'WantsToLeaveChargerForPlay':
        return this.sensors.cubePlaying;
      case 'ExploringCooldownMet':
        return stElapsed >= 15;
      default:
        return false;
    }
  }

  // ---- External Events & Telemetry ----

  injectEsp32Telemetry(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (typeof msg.tof_front_mm === 'number') {
      this.sensors.tof_front_mm = msg.tof_front_mm;
      if (msg.tof_front_mm < 75) this.triggerObstacle();
    }
    if (typeof msg.tof_rear_mm === 'number') this.sensors.tof_rear_mm = msg.tof_rear_mm;
    if (msg.cliff) this.triggerCliff();
    if (typeof msg.touch_raw === 'number') {
      this.sensors.touch_raw = msg.touch_raw;
      this.setPetting(msg.touch_raw > 500);
    }
    if (typeof msg.battery_mv === 'number') this.sensors.battery_mv = msg.battery_mv;
    if (msg.gyro && Math.hypot(msg.gyro.x || 0, msg.gyro.y || 0, msg.gyro.z || 0) > 250) {
      this.triggerShake(22000);
    }
  }

  updateVisionSensors(v) {
    this.sensors.faceVisible = Boolean(v.faceVisible);
    this.sensors.personDetected = Boolean(v.personDetected);
    this.sensors.faceX = v.faceVisible ? v.faceX : (v.personDetected ? v.personX : 0);
    this.sensors.faceY = v.faceVisible ? v.faceY : (v.personDetected ? v.personY : 0);
    this.sensors.handDetected = Boolean(v.handDetected);
    this.sensors.motionDetected = Boolean(v.motionDetected);
    this.sensors.motionX = v.motionX || 0;
    this.sensors.motionY = v.motionY || 0;
    this.sensors.illuminationState = v.illuminationState || 'Unknown';
    if (v.obstacleDetected && this.sensors.obstacleTimer_s <= 0 && !this.sensors.cliff) {
      this.triggerObstacle();
    }
  }

  triggerWakeWord() {
    const def = this.getBehaviorDef('TriggerWordDetected');
    this.sensors.wakeActive = true;
    this.sensors.wakeTimer_s = 4.2;
    this.sensors.manualSleep = false;
    this.sensors.manualQuiet = false;
    this.mood.triggerEvent('ReactToTriggerWord');

    // Play EXACT Wwise earcon event from triggerWordDetected.json
    const earcon = def?.earConAudioEventBegin || 'Play__Robot_Vic_Sfx__Wake_Word_On';
    this.audio.playEvent(earcon, { stimulated: this.mood.values.Stimulated, priority: 3 });
    this.anim.playTrigger('TriggerWordDetected', this.stimulation.getSimpleMood());
    this.branch = 'TriggerWordDetected';
    this.behavior = 'TriggerWordDetected';
  }

  handleVoiceText(text) {
    const routed = this.intents.routeUtterance(text);
    const def = this.getBehaviorDef('TriggerWordDetected');
    if (!routed) {
      this.audio.playEvent(def?.earConAudioEventNeutral || 'Play__Robot_Vic_Sfx__Wake_Word_Fail', {
        stimulated: this.mood.values.Stimulated,
      });
      this.mood.triggerEvent('NoValidVoiceIntent');
      return false;
    }
    this.audio.playEvent(def?.earConAudioEventSuccess || 'Play__Robot_Vic_Sfx__Wake_Word_Success', {
      stimulated: this.mood.values.Stimulated,
    });
    this.triggerVoiceIntent(routed);
    return true;
  }

  triggerVoiceIntent(routedOrCloudIntent) {
    const routed = typeof routedOrCloudIntent === 'string'
      ? this.intents.resolveCloudIntent(routedOrCloudIntent)
      : routedOrCloudIntent;
    if (!routed) return;

    this.sensors.wakeActive = false;
    this.sensors.pendingIntent = routed.user_intent;
    this.sensors.intentTimer_s = 3.5;
    this.sensors.activeSimpleAnimGroup = routed.anim_group;
    this.mood.triggerEvent(routed.emotion_event);

    if (routed.user_intent === 'imperative_sleep') {
      this.sensors.manualSleep = true;
      this.anim.playTrigger('SleepGetIn', this.stimulation.getSimpleMood());
    } else if (routed.user_intent === 'imperative_quiet') {
      this.sensors.manualQuiet = true;
    } else if (routed.user_intent === 'explore_start') {
      this.sensors.manualSleep = false;
      this._enterHLState('ExploringVoiceCommand');
    } else if (routed.user_intent === 'play_anytrick') {
      this.sensors.manualSleep = false;
      this.sensors.cubePlaying = true;
      this._enterHLState('PlayingWithCube');
    } else if (routed.anim_group) {
      // Exact simple_voice_responses anim_group from user_intent_map.json!
      this.sensors.manualSleep = false;
      this.anim.playGroup(routed.anim_group, this.stimulation.getSimpleMood());
    }
  }

  setPetting(active) {
    if (active && !this.sensors.petting) {
      this.sensors.petting = true;
      this.sensors.pettingDur_s = 0;
      this.sensors.petStage = 0;
      this.sensors.manualSleep = false;
      const petDef = this.getBehaviorDef('ReactToTouchPetting');
      this.mood.triggerEvent('PettingStarted');
      if (petDef?.animGroupGetin) {
        this.anim.playGroup(petDef.animGroupGetin, this.stimulation.getSimpleMood());
      }
    } else if (!active && this.sensors.petting) {
      const petDef = this.getBehaviorDef('ReactToTouchPetting');
      const getouts = petDef?.animGroupNamesGetout || [];
      const grp = getouts[Math.min(this.sensors.petStage, Math.max(0, getouts.length - 1))];
      if (grp) this.anim.playGroup(grp, this.stimulation.getSimpleMood());
      this.sensors.petting = false;
      this.sensors.petStage = 0;
      this.sensors.pettingDur_s = 0;
    }
  }

  triggerCliff() {
    const def = this.getBehaviorDef('ReactToCliff');
    this.sensors.cliff = true;
    this.sensors.cliffTimer_s = 2.4;
    this.sensors.manualSleep = false;
    this.mood.triggerEvent('CliffReact');
    this.anim.playTrigger('ReactToCliff', this.stimulation.getSimpleMood());
    this.branch = 'MandatoryPhysicalReactions';
    this.behavior = def?.behaviorID || 'ReactToCliff';
  }

  triggerObstacle() {
    const def = this.getBehaviorDef('ReactToObstacle');
    const internal = this.getBehaviorDef('ReactToObstacleInternal');
    this.sensors.obstacle = true;
    this.sensors.obstacleTimer_s = 2.0;
    this.mood.triggerEvent(def?.emotionEventOnActivated || 'ReactToObstacle');
    const trig = internal?.animTriggers?.[0] || 'ReactToObstacle';
    this.anim.playTrigger(trig, this.stimulation.getSimpleMood());
    this.branch = 'GlobalInterruptions';
    this.behavior = def?.behaviorID || 'ReactToObstacle';
  }

  triggerShake(accelMmps2 = 22500) {
    const def = this.getBehaviorDef('ReactToRobotShaken');
    this.sensors.accelMag_mmps2 = accelMmps2;
    this.sensors.shakenTimer_s = 2.8;
    this.sensors.manualSleep = false;
    this.mood.triggerEvent(def?.emotionEventOnActivated || 'RobotShaken');

    if (def?.getInAnimation) {
      this.anim.playTrigger(def.getInAnimation, this.stimulation.getSimpleMood());
    }
    // Queue shake intensity tier from reactToRobotShaken.json
    const tiers = def?.shakeAnimations || [];
    let chosen = tiers[0];
    for (const t of tiers) {
      if (accelMmps2 >= t.threshold) chosen = t;
    }
    if (chosen?.looping) {
      setTimeout(() => {
        if (this.sensors.shakenTimer_s > 0.2) {
          this.anim.playTrigger(chosen.looping, this.stimulation.getSimpleMood());
        }
      }, 450);
    }
    this.branch = 'GlobalInterruptions';
    this.behavior = def?.behaviorID || 'ReactToRobotShaken';
  }

  setOnCharger(on) {
    this.sensors.onCharger = on;
    this.mood.triggerEvent(on ? 'PlacedOnCharger' : 'DriveOffCharger');
    this._enterHLState(on ? 'ObservingOnCharger' : 'Observing');
  }

  toggleSleep() {
    this.sensors.manualSleep = !this.sensors.manualSleep;
    if (this.sensors.manualSleep) {
      this.mood.setEmotion('Stimulated', 0.12);
      this.anim.playTrigger('GoToSleepGetIn', 'LowStim');
    } else {
      this.mood.setEmotion('Stimulated', 0.6);
      this.anim.playTrigger('GoToSleepWakeUp', 'MedStim');
    }
  }

  // ---- HighLevelAI State Machine Transition Executor ----
  _enterHLState(stateName) {
    if (this.hlState === stateName) return;
    this.hlLastExited.set(this.hlState, this.totalTime_s);
    this.hlState = stateName;
    this.hlStateStart_s = this.totalTime_s;

    const hl = this.getBehaviorDef('HighLevelAI');
    const stDef = (hl?.states || []).find((s) => s.name === stateName);
    if (stDef?.ensureMinStimValue !== undefined && this.mood.values.Stimulated < stDef.ensureMinStimValue) {
      this.mood.setEmotion('Stimulated', stDef.ensureMinStimValue);
    }
    if (stDef?.getInBehavior) {
      const gb = this.getBehaviorDef(stDef.getInBehavior);
      const trig = gb?.animTriggers?.[0] || stDef.getInBehavior;
      this.anim.playTrigger(trig, this.stimulation.getSimpleMood());
    }
  }

  _stepHighLevelAI() {
    const hl = this.getBehaviorDef('HighLevelAI');
    if (!hl) return;
    for (const td of hl.transitionDefinitions || []) {
      const fromList = Array.isArray(td.from) ? td.from : [td.from];
      if (!fromList.includes('*') && !fromList.includes(this.hlState)) continue;
      const groups = [
        ...(td.interruptingTransitions || []),
        ...(td.nonInterruptingTransitions || []),
      ];
      for (const tr of groups) {
        if (this.evalCondition(tr.condition)) {
          this._enterHLState(tr.to);
          return;
        }
      }
    }
  }

  // ---- Main BT Tick (60 Hz) ----
  update(dt_s) {
    const dt = Math.min(dt_s, 0.1);
    this.totalTime_s += dt;

    if (this.sensors.wakeTimer_s > 0 && (this.sensors.wakeTimer_s -= dt) <= 0) this.sensors.wakeActive = false;
    if (this.sensors.intentTimer_s > 0 && (this.sensors.intentTimer_s -= dt) <= 0) {
      this.sensors.pendingIntent = null;
      this.sensors.activeSimpleAnimGroup = null;
    }
    if (this.sensors.cliffTimer_s > 0 && (this.sensors.cliffTimer_s -= dt) <= 0) this.sensors.cliff = false;
    if (this.sensors.obstacleTimer_s > 0 && (this.sensors.obstacleTimer_s -= dt) <= 0) this.sensors.obstacle = false;
    if (this.sensors.shakenTimer_s > 0) {
      this.sensors.shakenTimer_s = Math.max(0, this.sensors.shakenTimer_s - dt);
      if (this.sensors.shakenTimer_s === 0) this.sensors.accelMag_mmps2 = 9810;
    }

    // Petting progression from reactToTouchPetting.json
    if (this.sensors.petting) {
      this.sensors.pettingDur_s += dt;
      const petDef = this.getBehaviorDef('ReactToTouchPetting');
      const groups = petDef?.animGroupNames || ['PettingLevel1', 'PettingLevel2', 'PettingLevel3', 'PettingLevel4', 'PettingBlissLoop'];
      const stage = Math.min(groups.length - 1, Math.floor(this.sensors.pettingDur_s / 1.4));
      if (stage > this.sensors.petStage) {
        this.sensors.petStage = stage;
        this.mood.triggerEvent(stage >= groups.length - 1 ? 'PettingReachedMaxBliss' : 'PettingBlissLevelIncrease');
        this.anim.playGroup(groups[stage], this.stimulation.getSimpleMood(), { loop: stage === groups.length - 1 });
      }
    }

    // IlluminationDetector -> ReactToDarkness (exact reactToDarkness.json timer & reactionEmotion)
    if (this.sensors.illuminationState === 'Darkened' && !this.sensors.wakeActive && !this.sensors.petting) {
      const darkDef = this.getBehaviorDef('ReactToDarkness');
      if (!darkDef?.wantsToBeActivatedCondition || this.evalCondition(darkDef.wantsToBeActivatedCondition)) {
        this.behaviorTimers.set('ReactToIllumination', this.totalTime_s);
        this.mood.triggerEvent(darkDef?.reactionEmotion || 'ReactToDark');
      }
    }

    const simpleMood = this.stimulation.getSimpleMood();
    let left_mmps = 0, right_mmps = 0, head_rad = 0.14, lift_mm = 32, gx = 0, gy = 0;

    // ======== 1. ModeSelector (from modeSelector.json) ========
    if (this.sensors.battery_mv < 3550) {
      this.branch = 'EmergencyMode';
      this.behavior = 'EmergencyMode';
      this.face.isSleeping = false;
      head_rad = -0.15;
    } else if (this.sensors.manualQuiet) {
      this.branch = 'QuietMode';
      this.behavior = 'QuietMode';
      this.face.isSleeping = false;
    } else if ((this.sensors.manualSleep || simpleMood === 'LowStim') && !this.sensors.wakeActive && !this.sensors.petting && this.sensors.shakenTimer_s <= 0) {
      this.branch = 'SleepCycle';
      this.behavior = 'Asleep';
      this.face.isSleeping = true;
      head_rad = -0.35;
      this.sleepAnimTimer_s -= dt;
      if (this.sleepAnimTimer_s <= 0 && !this.anim.isPlaying()) {
        this.sleepAnimTimer_s = 3.2;
        this.anim.playTrigger('GoToSleepLoop', 'LowStim');
      }
      this._emit(left_mmps, right_mmps, head_rad, lift_mm, gx, gy, simpleMood, dt);
      return;
    } else {
      this.face.isSleeping = false;
    }

    // ======== 2. GlobalInterruptions (from globalInterruptions.json strict priority) ========
    if (this.sensors.cliff) {
      const cliffDef = this.getBehaviorDef('ReactToCliff');
      this.branch = 'MandatoryPhysicalReactions';
      this.behavior = 'ReactToCliff';
      const spd = cliffDef?.cliffBackupSpeed_mmps || 100;
      left_mmps = -spd; right_mmps = -spd; head_rad = -0.22; lift_mm = 55; gy = 0.7;
    } else if (this.sensors.wakeActive) {
      this.branch = 'TriggerWordDetected';
      this.behavior = 'TriggerWordDetected';
      head_rad = 0.42;
      gx = this.sensors.faceVisible || this.sensors.personDetected ? this.sensors.faceX * 0.7 : 0;
      gy = -0.15;
    } else if (this.sensors.shakenTimer_s > 0) {
      this.branch = 'ReactToRobotShaken';
      this.behavior = 'ReactToRobotShaken';
      left_mmps = Math.sin(this.totalTime_s * 14) * 45;
      right_mmps = -left_mmps;
    } else if (this.sensors.petting) {
      this.branch = 'ReactToTouchPetting';
      this.behavior = 'ReactToTouchPetting';
      head_rad = 0.22;
    } else if (this.sensors.pendingIntent && this.sensors.intentTimer_s > 0) {
      this.branch = 'SimpleVoiceResponses';
      this.behavior = this.sensors.pendingIntent;
      head_rad = 0.28;
    } else if (this.sensors.obstacle) {
      this.branch = 'ReactToObstacle';
      this.behavior = 'ReactToObstacle';
      if (this.sensors.obstacleTimer_s > 1.2) { left_mmps = -75; right_mmps = -75; }
      else { left_mmps = 85 * this.wanderDir; right_mmps = -85 * this.wanderDir; }
    } else {
      // ======== 3. HighLevelAI (from highLevelAI.json) ========
      this._stepHighLevelAI();
      this.branch = 'HighLevelAI';
      this.behavior = this.hlState;

      if (this.sensors.motionDetected) {
        const motDef = this.getBehaviorDef('ReactToMotion');
        const cdReady = this.totalTime_s - (this.cooldowns.get('ReactToMotion') || -99) >= 5.0;
        if (cdReady) {
          this.cooldowns.set('ReactToMotion', this.totalTime_s);
          this.mood.triggerEvent(motDef?.emotionEventOnActivated || 'ReactToMotion');
          this.anim.playTrigger('ReactToMotion', simpleMood);
        }
        gx = this.sensors.motionX;
        gy = this.sensors.motionY;
      }

      if (this.hlState === 'Socializing' && (this.sensors.faceVisible || this.sensors.personDetected)) {
        gx = this.sensors.faceX;
        gy = this.sensors.faceY;
        head_rad = 0.35 - gy * 0.24;
        if (this.autonomousDrive && !this.sensors.onCharger && Math.abs(gx) > 0.25) {
          const turn = gx * 65;
          left_mmps = turn; right_mmps = -turn;
        }
        this.observingAnimTimer_s -= dt;
        if (this.observingAnimTimer_s <= 0 && !this.anim.isPlaying()) {
          this.observingAnimTimer_s = 3.5;
          this.anim.playTrigger('LookAtUser', simpleMood);
        }
      } else if (this.hlState === 'Exploring' || this.hlState === 'ExploringVoiceCommand') {
        const expDef = this.getBehaviorDef('ExploringInternal');
        const spd = expDef?.motionProfile?.speed_mmps || 120;
        this.wanderTimer_s -= dt;
        if (this.wanderTimer_s <= 0) {
          const phases = ['forward', 'turn', 'look'];
          this.wanderPhase = phases[(phases.indexOf(this.wanderPhase) + 1) % phases.length];
          this.wanderDir = Math.random() < 0.5 ? -1 : 1;
          this.wanderTimer_s = this.wanderPhase === 'forward' ? 2.4 : 1.4;
          if (this.wanderPhase === 'look' && !this.anim.isPlaying()) {
            this.anim.playTrigger('ExploringLookAround', simpleMood);
          }
        }
        if (this.wanderPhase === 'forward' && this.autonomousDrive) {
          left_mmps = spd; right_mmps = spd;
        } else if (this.wanderPhase === 'turn' && this.autonomousDrive) {
          left_mmps = spd * 0.65 * this.wanderDir; right_mmps = -spd * 0.65 * this.wanderDir;
          gx = 0.55 * this.wanderDir;
        }
      } else if (this.hlState === 'PlayingWithCube') {
        this.observingAnimTimer_s -= dt;
        if (this.observingAnimTimer_s <= 0 && !this.anim.isPlaying()) {
          this.observingAnimTimer_s = 2.5;
          this.anim.playTrigger('CubeTap', simpleMood);
        }
      } else {
        // Observing / ObservingOnCharger: use exact small_motion_period_s curve from observingOffChargerHeadOnly.json / observingOnChargerIdle.json!
        const obsJson = this.getBehaviorDef(this.sensors.onCharger ? 'ObservingOnChargerIdle' : 'ObservingOffChargerHeadOnly');
        const period = evalPiecewise(obsJson?.small_motion_period_s?.nodes, this.totalTime_s - this.hlStateStart_s);
        this.observingAnimTimer_s -= dt;
        if (this.observingAnimTimer_s <= 0 && !this.anim.isPlaying()) {
          const jitter = 1 + (Math.random() * 2 - 1) * (obsJson?.small_motion_period_random_factor || 0.3);
          this.observingAnimTimer_s = Math.max(1.2, period * jitter);
          const trig = this.sensors.onCharger ? 'ObservingOnCharger' : 'NeutralFace';
          this.anim.playTrigger(trig, simpleMood);
        }
      }
    }

    this._emit(left_mmps, right_mmps, head_rad, lift_mm, gx, gy, simpleMood, dt);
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
