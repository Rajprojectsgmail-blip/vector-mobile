/**
 * BehaviorTree — faithful port of Vector's hierarchical behavior tree:
 *   ModeSelector (DispatcherStrictPriority)
 *     └── GlobalInterruptions (DispatcherStrictPriority)
 *           ├── MandatoryPhysicalReactions (Cliff / PickedUp)
 *           ├── TriggerWordDetected ("Hey Vector")
 *           ├── ReactToRobotShaken
 *           ├── ReactToTouchPetting
 *           ├── SimpleVoiceResponses
 *           ├── ReactToObstacle
 *           ├── OptionalReactions (Motion / Sound / Face)
 *           └── HighLevelAI (ObservingOnCharger, Observing, Exploring, Socializing, PlayingWithCube)
 *
 * Outputs pure hardware-agnostic commands to HardwareBridge, ProceduralFace, and AudioCueEngine.
 */

import { BEHAVIOR_PRIORITIES } from '../config/vectorConfigs.js';

export class BehaviorTree {
  constructor({ mood, face, audio, hardware, animPlayer = null }) {
    this.mood = mood;
    this.face = face;
    this.audio = audio;
    this.hardware = hardware;
    this.animPlayer = animPlayer;

    this.activeMode = 'Normal'; // Normal | QuietMode | SleepCycle | EmergencyMode
    this.activeBranch = 'HighLevelAI';
    this.activeBehavior = 'Observing';
    this.highLevelState = 'Observing';
    this.behaviorTime_s = 0;
    this.highLevelTime_s = 0;
    this.totalTime_s = 0;

    // External world/sensor inputs
    this.sensors = {
      onCharger: false,
      cliffDetected: false,
      obstacleDetected: false,
      pickedUp: false,
      shaken: false,
      pettingActive: false,
      pettingDuration_s: 0,
      pettingBlissStage: 0,
      faceVisible: false,
      faceX: 0, // -1..1
      faceY: 0, // -1..1
      motionDetected: false,
      motionX: 0,
      motionY: 0,
      motionLevel: 0,
      ambientDark: false,
      soundLevel: 0,
      batteryLow: false,
      wakeWordActive: false,
      wakeWordTimer_s: 0,
      voiceIntent: null,
      voiceIntentTimer_s: 0,
    };

    // Reaction timers & autonomous wander sub-state
    this.reactionTimer_s = 0;
    this.wanderPhase = 'idle'; // idle | turn | forward | look
    this.wanderTimer_s = 1.5;
    this.wanderDir = 1;
    this.lastWanderLog = '';
    this.idleLookTimer_s = 2.0;
    this.idleLookTarget = { x: 0, y: 0 };
    this.snoreTimer_s = 2.5;
    this.cooldowns = {
      motion: 0,
      obstacle: 0,
      face: 0,
      cliff: 0,
      shake: 0,
      sound: 0,
      cube: 0,
    };

    // Current robot command snapshot
    this.cmd = {
      leftWheel: 0,   // -1..1
      rightWheel: 0,  // -1..1
      headAngle: 0.15,// rad (-0.38..0.78)
      liftHeight: 0.0,// 0..1
    };

    this.onStateChange = null;
    this.autonomousDrive = true;
    this.eventLog = [];
  }

  _log(msg) {
    this.eventLog.unshift({ t: this.totalTime_s.toFixed(1), msg });
    if (this.eventLog.length > 24) this.eventLog.pop();
  }

  setState(branch, behavior, opts = {}) {
    if (this.activeBranch === branch && this.activeBehavior === behavior && !opts.force) {
      return;
    }
    const prev = `${this.activeBranch}/${this.activeBehavior}`;
    this.activeBranch = branch;
    this.activeBehavior = behavior;
    this.behaviorTime_s = 0;
    if (opts.soundCue) {
      this.audio.playCue(opts.soundCue, this.mood.getAudioParameters());
    }
    if (opts.expression) {
      this.face.setExpression(opts.expression);
    }
    // Trigger real extracted Anki Vector JSON animation clip for this behavior/reaction
    if (this.animPlayer) {
      const ANIM_MAP = {
        Listening: 'wake',
        Celebrate: 'happy',
        ReactToScold: 'frustrated',
        PettingStart: 'pet_start',
        PettingBliss: 'pet_bliss',
        CliffReact: 'cliff',
        AvoidObstacle: 'obstacle',
        DizzyShake: 'dizzy',
        Sleeping: 'sleep_loop',
        GoToSleep: 'sleep_in',
        ObservingOnCharger: 'charger',
        PlayingWithCube: 'cube',
        Socializing: 'greeting',
        Exploring: 'explore',
      };
      const cat = ANIM_MAP[behavior];
      if (cat) {
        this.animPlayer.playCategory(cat, { loop: behavior === 'Sleeping' || behavior === 'PettingBliss' });
      }
    }
    this._log(`${behavior}`);
    if (this.onStateChange) {
      this.onStateChange({
        prev,
        branch,
        behavior,
        mode: this.activeMode,
        highLevelState: this.highLevelState,
      });
    }
  }

  // ---- External Trigger Methods (used by Camera, Mic, Touch, UI buttons) ----

  triggerWakeWord() {
    this.sensors.wakeWordActive = true;
    this.sensors.wakeWordTimer_s = 4.2;
    this.activeMode = 'Normal';
    this.mood.triggerEmotionEvent('ReactToTriggerWord');
    this.setState('TriggerWordDetected', 'Listening', {
      force: true,
      soundCue: 'wake_chime',
      expression: 'listening',
    });
  }

  triggerVoiceIntent(intent) {
    this.sensors.wakeWordActive = false;
    this.sensors.voiceIntent = intent;
    this.sensors.voiceIntentTimer_s = 3.2;

    if (intent === 'goodnight' || intent === 'sleep') {
      this.mood.triggerEmotionEvent('RespondToGoodNight');
      this.activeMode = 'SleepCycle';
      this.setState('SleepCycle', 'GoToSleep', {
        force: true,
        soundCue: 'sleep_yawn',
        expression: 'sleepy',
      });
    } else if (intent === 'quiet') {
      this.mood.triggerEmotionEvent('BeQuietVoiceCommand');
      this.activeMode = 'QuietMode';
      this.setState('QuietMode', 'QuietIdle', {
        force: true,
        soundCue: 'ack_soft',
        expression: 'shy',
      });
    } else if (intent === 'explore') {
      this.activeMode = 'Normal';
      this.mood.triggerEmotionEvent('RespondToShortVoiceCommand');
      this.highLevelState = 'Exploring';
      this.highLevelTime_s = 0;
      this.wanderPhase = 'forward';
      this.wanderTimer_s = 2.4;
      this.setState('HighLevelAI', 'Exploring', {
        force: true,
        soundCue: 'chirp_curious',
        expression: 'curious',
      });
    } else if (intent === 'happy' || intent === 'praise') {
      this.activeMode = 'Normal';
      this.mood.triggerEmotionEvent('FistBumpSuccess');
      this.setState('SimpleVoiceResponses', 'Celebrate', {
        force: true,
        soundCue: 'happy_trill',
        expression: 'happy',
      });
    } else if (intent === 'scold') {
      this.activeMode = 'Normal';
      this.mood.triggerEmotionEvent('RespondToAbuseVoiceCommand');
      this.setState('SimpleVoiceResponses', 'ReactToScold', {
        force: true,
        soundCue: 'annoyed_grunt',
        expression: 'annoyed',
      });
    } else if (intent === 'cube') {
      this.activeMode = 'Normal';
      this.mood.triggerEmotionEvent('RespondToShortVoiceCommand');
      this.highLevelState = 'PlayingWithCube';
      this.highLevelTime_s = 0;
      this.setState('HighLevelAI', 'PlayingWithCube', {
        force: true,
        soundCue: 'determined_blip',
        expression: 'determined',
      });
    } else {
      this.mood.triggerEmotionEvent('RespondToShortVoiceCommand');
      this.setState('SimpleVoiceResponses', 'Acknowledge', {
        force: true,
        soundCue: 'ack_chirp',
        expression: 'happy',
      });
    }
  }

  setPetting(active) {
    if (active && !this.sensors.pettingActive) {
      this.sensors.pettingActive = true;
      this.sensors.pettingDuration_s = 0;
      this.sensors.pettingBlissStage = 1;
      this.activeMode = 'Normal';
      this.mood.triggerEmotionEvent('PettingStarted');
      this.setState('ReactToTouchPetting', 'PettingStart', {
        force: true,
        soundCue: 'pet_start',
        expression: 'happy',
      });
    } else if (!active && this.sensors.pettingActive) {
      this.sensors.pettingActive = false;
      this.sensors.pettingDuration_s = 0;
      this.sensors.pettingBlissStage = 0;
    }
  }

  triggerCliff() {
    this.sensors.cliffDetected = true;
    this.reactionTimer_s = 2.4;
    this.cooldowns.cliff = 3.0;
    this.activeMode = 'Normal';
    this.mood.triggerEmotionEvent('CliffReact');
    this.setState('MandatoryPhysicalReactions', 'CliffReact', {
      force: true,
      soundCue: 'alert_startle',
      expression: 'startled',
    });
  }

  triggerObstacle() {
    this.sensors.obstacleDetected = true;
    this.reactionTimer_s = 2.0;
    this.cooldowns.obstacle = 2.5;
    this.mood.triggerEmotionEvent('ReactToObstacle');
    this.setState('ReactToObstacle', 'AvoidObstacle', {
      force: true,
      soundCue: 'obstacle_chirp',
      expression: 'determined',
    });
  }

  triggerShake() {
    this.sensors.shaken = true;
    this.reactionTimer_s = 2.8;
    this.cooldowns.shake = 4.0;
    this.activeMode = 'Normal';
    this.mood.triggerEmotionEvent('RobotShaken');
    this.setState('ReactToRobotShaken', 'DizzyShake', {
      force: true,
      soundCue: 'dizzy_warble',
      expression: 'dizzy',
    });
  }

  setOnCharger(on) {
    this.sensors.onCharger = on;
    if (on) {
      this.mood.triggerEmotionEvent('PlacedOnCharger');
      this.highLevelState = 'ObservingOnCharger';
      this.highLevelTime_s = 0;
      this.setState('HighLevelAI', 'ObservingOnCharger', {
        force: true,
        soundCue: 'charger_dock',
        expression: 'calm' in {} ? 'neutral' : 'happy',
      });
    } else {
      this.mood.triggerEmotionEvent('DriveOffCharger');
      this.highLevelState = 'Observing';
      this.highLevelTime_s = 0;
      this.setState('HighLevelAI', 'Observing', {
        force: true,
        soundCue: 'ack_chirp',
        expression: 'curious',
      });
    }
  }

  toggleSleep() {
    if (this.activeMode === 'SleepCycle') {
      this.activeMode = 'Normal';
      this.mood.setEmotionManual('Stimulated', 0.6);
      this.setState('HighLevelAI', 'Observing', {
        force: true,
        soundCue: 'wake_chime',
        expression: 'alert',
      });
    } else {
      this.activeMode = 'SleepCycle';
      this.mood.setEmotionManual('Stimulated', 0.12);
      this.setState('SleepCycle', 'Sleeping', {
        force: true,
        soundCue: 'sleep_yawn',
        expression: 'sleeping',
      });
    }
  }

  updateVisionSensors({ faceVisible, faceX, faceY, motionDetected, motionX, motionY, motionLevel, ambientDark, obstacleDetected }) {
    this.sensors.faceVisible = faceVisible;
    this.sensors.faceX = faceX;
    this.sensors.faceY = faceY;
    this.sensors.motionDetected = motionDetected;
    this.sensors.motionX = motionX;
    this.sensors.motionY = motionY;
    this.sensors.motionLevel = motionLevel;
    this.sensors.ambientDark = ambientDark;
    if (obstacleDetected && this.cooldowns.obstacle <= 0 && !this.sensors.cliffDetected) {
      this.triggerObstacle();
    }
  }

  // ---- Main BT Tick (60 Hz) ----

  update(dt_s) {
    const dt = Math.min(dt_s, 0.1);
    this.totalTime_s += dt;
    this.behaviorTime_s += dt;
    this.highLevelTime_s += dt;

    for (const k of Object.keys(this.cooldowns)) {
      if (this.cooldowns[k] > 0) this.cooldowns[k] = Math.max(0, this.cooldowns[k] - dt);
    }
    if (this.sensors.wakeWordTimer_s > 0) {
      this.sensors.wakeWordTimer_s = Math.max(0, this.sensors.wakeWordTimer_s - dt);
      if (this.sensors.wakeWordTimer_s === 0) this.sensors.wakeWordActive = false;
    }
    if (this.sensors.voiceIntentTimer_s > 0) {
      this.sensors.voiceIntentTimer_s = Math.max(0, this.sensors.voiceIntentTimer_s - dt);
      if (this.sensors.voiceIntentTimer_s === 0) this.sensors.voiceIntent = null;
    }
    if (this.reactionTimer_s > 0) {
      this.reactionTimer_s = Math.max(0, this.reactionTimer_s - dt);
      if (this.reactionTimer_s === 0) {
        this.sensors.cliffDetected = false;
        this.sensors.obstacleDetected = false;
        this.sensors.shaken = false;
      }
    }

    // Update petting bliss escalation (exact Vector 3-stage progression)
    if (this.sensors.pettingActive) {
      this.sensors.pettingDuration_s += dt;
      if (this.sensors.pettingDuration_s > 1.8 && this.sensors.pettingBlissStage === 1) {
        this.sensors.pettingBlissStage = 2;
        this.mood.triggerEmotionEvent('PettingBlissLevelIncrease');
        this.audio.playCue('pet_purr', this.mood.getAudioParameters());
        this.face.setExpression('bliss');
      } else if (this.sensors.pettingDuration_s > 4.2 && this.sensors.pettingBlissStage === 2) {
        this.sensors.pettingBlissStage = 3;
        this.mood.triggerEmotionEvent('PettingReachedMaxBliss');
        this.audio.playCue('happy_trill', this.mood.getAudioParameters());
        this.face.setExpression('bliss');
      }
    }

    // Automatic ambient darkness -> SleepCycle transition (like real Vector ReactToDark)
    const simpleMood = this.mood.getSimpleMood();
    if (this.sensors.ambientDark && !this.sensors.wakeWordActive && !this.sensors.pettingActive) {
      this.mood.triggerEmotionEvent('ReactToDark');
      if (this.mood.values.Stimulated < 0.18 && this.activeMode === 'Normal') {
        this.activeMode = 'SleepCycle';
      }
    }

    // Default zero motor velocity before evaluating active priority branch
    let targetL = 0;
    let targetR = 0;
    let targetHead = 0.14;
    let targetLift = 0.0;
    let gazeX = 0;
    let gazeY = 0;

    // ======== 1. ModeSelector (Strict Priority) ========
    if (this.sensors.batteryLow) {
      this.activeMode = 'EmergencyMode';
      this.setState('EmergencyMode', 'LowBatteryReturn', { expression: 'sleepy' });
      targetHead = -0.15;
    } else if (this.activeMode === 'QuietMode') {
      this.setState('QuietMode', 'QuietIdle', { expression: 'shy' });
      targetHead = 0.05;
      if (this.behaviorTime_s > 12) this.activeMode = 'Normal';
    } else if (this.activeMode === 'SleepCycle' || simpleMood === 'LowStim') {
      // Allow wake word / petting / shake to exit sleep
      if (!this.sensors.wakeWordActive && !this.sensors.pettingActive && !this.sensors.shaken) {
        if (this.activeBehavior !== 'Sleeping') {
          this.setState('SleepCycle', 'Sleeping', { expression: 'sleeping' });
        }
        targetHead = -0.22 + Math.sin(this.totalTime_s * 1.1) * 0.03;
        targetLift = 0.0;
        gazeX = 0;
        gazeY = 0.25;
        this.snoreTimer_s -= dt;
        if (this.snoreTimer_s <= 0) {
          this.snoreTimer_s = 3.8 + Math.random() * 1.6;
          this.audio.playCue('sleep_snore', this.mood.getAudioParameters());
        }
        this._applyOutputs(targetL, targetR, targetHead, targetLift, gazeX, gazeY, dt);
        return;
      } else {
        this.activeMode = 'Normal';
      }
    }

    // ======== 2. GlobalInterruptions (Strict Priority) ========
    if (this.sensors.cliffDetected) {
      this.setState('MandatoryPhysicalReactions', 'CliffReact', { expression: 'startled' });
      targetL = -0.55;
      targetR = -0.55;
      targetHead = -0.2;
      targetLift = 0.35;
      gazeY = 0.7;
    } else if (this.sensors.wakeWordActive) {
      this.setState('TriggerWordDetected', 'Listening', { expression: 'listening' });
      targetHead = 0.42;
      targetLift = 0.0;
      gazeX = this.sensors.faceVisible ? this.sensors.faceX * 0.7 : 0;
      gazeY = -0.18;
    } else if (this.sensors.shaken) {
      this.setState('ReactToRobotShaken', 'DizzyShake', { expression: 'dizzy' });
      targetL = Math.sin(this.totalTime_s * 14) * 0.2;
      targetR = -targetL;
      targetHead = 0.1 + Math.sin(this.totalTime_s * 10) * 0.2;
      gazeX = Math.sin(this.totalTime_s * 8) * 0.7;
      gazeY = Math.cos(this.totalTime_s * 6) * 0.35;
    } else if (this.sensors.pettingActive) {
      this.setState('ReactToTouchPetting', this.sensors.pettingBlissStage >= 2 ? 'PettingBliss' : 'PettingStart', {
        expression: this.sensors.pettingBlissStage >= 2 ? 'bliss' : 'happy',
      });
      targetHead = 0.22 + Math.sin(this.totalTime_s * 2.5) * 0.04;
      gazeY = 0.05;
    } else if (this.sensors.voiceIntent && this.sensors.voiceIntentTimer_s > 0) {
      if (this.sensors.voiceIntent === 'happy' || this.sensors.voiceIntent === 'praise') {
        targetLift = 0.5 + Math.sin(this.totalTime_s * 9) * 0.35;
        targetHead = 0.35;
        targetL = Math.sin(this.totalTime_s * 5) * 0.3;
        targetR = -targetL;
      } else if (this.sensors.voiceIntent === 'scold') {
        targetHead = -0.15;
        targetLift = 0.0;
      } else {
        targetHead = 0.28;
      }
    } else if (this.sensors.obstacleDetected) {
      this.setState('ReactToObstacle', 'AvoidObstacle', { expression: 'determined' });
      if (this.reactionTimer_s > 1.2) {
        targetL = -0.35;
        targetR = -0.35;
      } else {
        targetL = 0.45 * this.wanderDir;
        targetR = -0.45 * this.wanderDir;
      }
      targetHead = 0.05;
      gazeX = 0.45 * this.wanderDir;
    } else if (this.sensors.faceVisible) {
      // OptionalReactions / Socializing with detected face
      if (this.cooldowns.face <= 0) {
        this.cooldowns.face = 6.0;
        this.mood.triggerEmotionEvent('LookAtFaceVerified');
        this.audio.playCue('chirp_greet', this.mood.getAudioParameters());
      }
      this.highLevelState = 'Socializing';
      this.setState('HighLevelAI', 'Socializing', { expression: this.mood.values.Happy > 0.4 ? 'happy' : 'curious' });
      gazeX = this.sensors.faceX;
      gazeY = this.sensors.faceY;
      targetHead = 0.35 - this.sensors.faceY * 0.22;
      // Gently turn toward face if off-center
      if (this.autonomousDrive && !this.sensors.onCharger && Math.abs(this.sensors.faceX) > 0.25) {
        const turn = this.sensors.faceX * 0.32;
        targetL = turn;
        targetR = -turn;
      }
    } else {
      // ======== 3. HighLevelAI Autonomous State Machine ========
      if (this.sensors.motionDetected && this.cooldowns.motion <= 0) {
        this.cooldowns.motion = 4.5;
        this.mood.triggerEmotionEvent('ReactToMotion');
        this.audio.playCue('chirp_curious', this.mood.getAudioParameters());
        this.idleLookTarget = { x: this.sensors.motionX, y: this.sensors.motionY };
        this.idleLookTimer_s = 2.0;
      }

      const timers = BEHAVIOR_PRIORITIES.highLevelAITimers;
      if (this.sensors.onCharger) {
        this.highLevelState = 'ObservingOnCharger';
        this.setState('HighLevelAI', 'ObservingOnCharger', {
          expression: simpleMood === 'Frustrated' ? 'annoyed' : 'neutral',
        });
        const lk = this._updateIdleLook(dt);
        gazeX = lk.x;
        gazeY = lk.y;
        targetHead = 0.16 - lk.y * 0.16;
      } else {
        // Cycle between Observing -> Exploring -> PlayingWithCube based on mood & timers
        if (this.highLevelState === 'Socializing' && this.behaviorTime_s > 2.5) {
          this.highLevelState = 'Observing';
          this.highLevelTime_s = 0;
        }
        if (this.highLevelState === 'Observing' && this.highLevelTime_s > timers.BoredOfObserving_s) {
          this.highLevelState = 'Exploring';
          this.highLevelTime_s = 0;
          this.wanderPhase = 'forward';
          this.wanderTimer_s = 2.6;
          this.audio.playCue('chirp_curious', this.mood.getAudioParameters());
        } else if (this.highLevelState === 'Exploring' && this.highLevelTime_s > timers.BoredOfExploring_s) {
          this.highLevelState = Math.random() < 0.35 ? 'PlayingWithCube' : 'Observing';
          this.highLevelTime_s = 0;
          if (this.highLevelState === 'PlayingWithCube') {
            this.audio.playCue('determined_blip', this.mood.getAudioParameters());
          }
        } else if (this.highLevelState === 'PlayingWithCube' && this.highLevelTime_s > 10.0) {
          this.highLevelState = 'Observing';
          this.highLevelTime_s = 0;
        }

        // Map simple mood to face expression when in HighLevelAI
        let expr = 'neutral';
        if (simpleMood === 'Frustrated') expr = 'frustrated';
        else if (this.mood.values.Happy > 0.55) expr = 'happy';
        else if (this.highLevelState === 'Exploring') expr = 'curious';
        else if (this.highLevelState === 'PlayingWithCube') expr = 'determined';
        else if (simpleMood === 'HighStim') expr = 'alert';

        this.setState('HighLevelAI', this.highLevelState, { expression: expr });

        if (this.highLevelState === 'Observing') {
          const lk = this._updateIdleLook(dt);
          gazeX = lk.x;
          gazeY = lk.y;
          targetHead = 0.14 - lk.y * 0.2;
          // Subtle micro-turns when alert
          if (this.autonomousDrive && simpleMood === 'HighStim') {
            const p = Math.sin(this.totalTime_s * 0.7);
            if (Math.abs(p) > 0.85) {
              targetL = Math.sign(p) * 0.18;
              targetR = -targetL;
            }
          }
        } else if (this.highLevelState === 'Exploring') {
          this.wanderTimer_s -= dt;
          if (this.wanderTimer_s <= 0) {
            const phases = ['forward', 'turn', 'look'];
            const next = phases[(phases.indexOf(this.wanderPhase) + 1) % phases.length];
            this.wanderPhase = next;
            if (next === 'forward') {
              this.wanderTimer_s = 2.0 + Math.random() * 1.8;
            } else if (next === 'turn') {
              this.wanderDir = Math.random() < 0.5 ? -1 : 1;
              this.wanderTimer_s = 0.9 + Math.random() * 0.9;
            } else {
              this.wanderTimer_s = 1.6 + Math.random() * 1.0;
              this.idleLookTarget = { x: (Math.random() * 2 - 1) * 0.75, y: (Math.random() * 2 - 1) * 0.35 };
              this.audio.playCue('idle_blip', this.mood.getAudioParameters());
            }
          }
          if (this.wanderPhase === 'forward') {
            if (this.autonomousDrive) { targetL = 0.48; targetR = 0.48; }
            targetHead = 0.12;
            gazeX = Math.sin(this.totalTime_s * 1.5) * 0.22;
          } else if (this.wanderPhase === 'turn') {
            if (this.autonomousDrive) { targetL = 0.38 * this.wanderDir; targetR = -0.38 * this.wanderDir; }
            targetHead = 0.22;
            gazeX = 0.65 * this.wanderDir;
          } else {
            targetHead = 0.26;
            gazeX = this.idleLookTarget.x;
            gazeY = this.idleLookTarget.y;
          }
        } else if (this.highLevelState === 'PlayingWithCube') {
          // Lift tap & playful nudge sequence
          const cyc = (this.behaviorTime_s % 3.2);
          if (cyc < 1.1) {
            if (this.autonomousDrive) { targetL = 0.35; targetR = 0.35; }
            targetLift = 0.15;
            targetHead = 0.0;
            gazeY = 0.3;
          } else if (cyc < 2.0) {
            targetLift = 0.82;
            targetHead = 0.3;
            gazeY = -0.15;
          } else {
            targetLift = 0.05;
            if (this.autonomousDrive) { targetL = -0.25; targetR = -0.25; }
            targetHead = 0.18;
          }
        }
      }
    }

    this._applyOutputs(targetL, targetR, targetHead, targetLift, gazeX, gazeY, dt);
  }

  _updateIdleLook(dt) {
    this.idleLookTimer_s -= dt;
    if (this.idleLookTimer_s <= 0) {
      this.idleLookTimer_s = 1.6 + Math.random() * 2.8;
      // 70% chance to look somewhere new, 30% back to center
      if (Math.random() < 0.7) {
        this.idleLookTarget = {
          x: (Math.random() * 2 - 1) * 0.72,
          y: (Math.random() * 2 - 1) * 0.42,
        };
      } else {
        this.idleLookTarget = { x: 0, y: 0 };
      }
    }
    return this.idleLookTarget;
  }

  _applyOutputs(l, r, head, lift, gx, gy, dt) {
    const smooth = Math.min(1, dt * 8);
    const targetHead = this.animPlayer?.currentHeadRad ?? head;
    const targetLift = this.animPlayer?.currentLift01 ?? lift;
    this.cmd.leftWheel += (l - this.cmd.leftWheel) * smooth;
    this.cmd.rightWheel += (r - this.cmd.rightWheel) * smooth;
    this.cmd.headAngle += (targetHead - this.cmd.headAngle) * smooth;
    this.cmd.liftHeight += (targetLift - this.cmd.liftHeight) * smooth;

    this.face.setGazeTarget(gx, gy);
    this.hardware.sendCommand({
      leftWheel: this.cmd.leftWheel,
      rightWheel: this.cmd.rightWheel,
      headAngle: this.cmd.headAngle,
      liftHeight: this.cmd.liftHeight,
      behavior: this.activeBehavior,
      mood: this.mood.getSimpleMood(),
    });
  }

  getSnapshot() {
    return {
      mode: this.activeMode,
      branch: this.activeBranch,
      behavior: this.activeBehavior,
      highLevelState: this.highLevelState,
      cmd: { ...this.cmd },
      sensors: { ...this.sensors },
      log: this.eventLog.slice(0, 8),
    };
  }
}
