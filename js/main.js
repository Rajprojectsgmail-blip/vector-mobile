/**
 * main.js — Vector Mobile entry point.
 * Connects MoodEngine, BehaviorTree, ProceduralFace, AudioCueEngine,
 * CameraVision, HardwareBridge (ESP32 WS), and VirtualWorld3D in a 60 FPS loop.
 */

import { EYE_COLOR_PRESETS, MOOD_CONFIG } from './config/vectorConfigs.js';
import { loadRealVectorConfigs } from './engine/configLoader.js';
import { MoodEngine } from './engine/moodEngine.js';
import { BehaviorTree } from './engine/behaviorTree.js';
import { ProceduralFace } from './face/proceduralFace.js';
import { AnimationPlayer } from './face/animationPlayer.js';
import { AudioCueEngine } from './audio/audioCueEngine.js';
import { CameraVision } from './vision/cameraVision.js';
import { HardwareBridge } from './hardware/hardwareBridge.js';
import { VirtualWorld3D } from './world3d/virtualWorld.js';

const faceCanvas = document.getElementById('face-canvas');
const world3dOverlay = document.getElementById('world3d-overlay');
const world3dContainer = document.getElementById('world3d-container');
const world3dStateBadge = document.getElementById('world3d-state-badge');
const settingsDrawer = document.getElementById('settings-drawer');
const miniToast = document.getElementById('mini-toast');

// Core modular subsystems (backed by real kercre123/victor JSON configs, animations & MP3 SFX)
const mood = new MoodEngine();
const face = new ProceduralFace(faceCanvas);
const audio = new AudioCueEngine();
const animPlayer = new AnimationPlayer({ face, audio });
const hardware = new HardwareBridge();
const vision = new CameraVision();
const bt = new BehaviorTree({ mood, face, audio, hardware, animPlayer });
const world3d = new VirtualWorld3D(world3dContainer, faceCanvas, hardware);

// Load authentic JSON configs from ./assets/config/ (non-blocking)
loadRealVectorConfigs().then((cfg) => {
  mood.applyRealConfigs(cfg);
});

// UI helpers
let toastTimer = null;
function showToast(text) {
  miniToast.textContent = text;
  miniToast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => miniToast.classList.remove('show'), 1800);
}

// Populate eye color presets from exact kercre123/victor eye_color_config.json
const eyeColorSelect = document.getElementById('select-eye-color');
for (const [key, preset] of Object.entries(EYE_COLOR_PRESETS)) {
  const opt = document.createElement('option');
  opt.value = key;
  opt.textContent = preset.label;
  eyeColorSelect.appendChild(opt);
}
eyeColorSelect.value = 'DEFAULT_TEAL';
eyeColorSelect.addEventListener('change', () => {
  face.setEyeColorPreset(eyeColorSelect.value);
  showToast(EYE_COLOR_PRESETS[eyeColorSelect.value].label);
});

// Build mood telemetry bars
const moodBarsContainer = document.getElementById('mood-bars');
const moodBarRefs = {};
for (const type of MOOD_CONFIG.emotionTypes) {
  const row = document.createElement('div');
  row.className = 'mood-bar-row';
  row.innerHTML = `
    <span class="mood-bar-name">${type}</span>
    <div class="mood-bar-track"><div class="mood-bar-fill"></div></div>
    <span class="mood-bar-val">0.00</span>
  `;
  moodBarsContainer.appendChild(row);
  moodBarRefs[type] = {
    fill: row.querySelector('.mood-bar-fill'),
    val: row.querySelector('.mood-bar-val'),
  };
}

// Wire voice callbacks
audio.onWakeWord = () => {
  bt.triggerWakeWord();
  showToast('Hey Vector!');
};
audio.onVoiceIntent = (intent) => {
  bt.triggerVoiceIntent(intent);
  showToast(`Voice: ${intent}`);
};
let lastVoiceStatus = 'Voice off';
let lastCamStatus = 'Camera off';
const sensorStatusEl = document.getElementById('sensor-status');
function updateSensorStatus() {
  sensorStatusEl.textContent = `${lastCamStatus} · ${lastVoiceStatus}`;
}
audio.onVoiceStatus = (s) => { lastVoiceStatus = s; updateSensorStatus(); };
vision.onStatus = (s) => { lastCamStatus = s; updateSensorStatus(); };

// Wire ESP32 status
const espStatusEl = document.getElementById('esp-status');
const espConnectBtn = document.getElementById('btn-esp-connect');
hardware.onStatusChange = (status, url) => {
  if (status === 'connected') {
    espStatusEl.textContent = `Connected → ${url}`;
    espConnectBtn.textContent = 'Disconnect';
    espConnectBtn.classList.add('btn-active');
    showToast('ESP32 Connected');
  } else if (status === 'connecting') {
    espStatusEl.textContent = `Connecting to ${url}…`;
    espConnectBtn.textContent = 'Cancel';
  } else if (status === 'error') {
    espStatusEl.textContent = `Connection error (${url})`;
    espConnectBtn.textContent = 'Connect';
    espConnectBtn.classList.remove('btn-active');
  } else {
    espStatusEl.textContent = 'Disconnected · virtual outputs only';
    espConnectBtn.textContent = 'Connect';
    espConnectBtn.classList.remove('btn-active');
  }
};

// Settings drawer open/close
document.getElementById('btn-settings-toggle').addEventListener('click', () => {
  audio.unlock();
  settingsDrawer.classList.toggle('hidden');
});
document.getElementById('btn-drawer-close').addEventListener('click', () => {
  settingsDrawer.classList.add('hidden');
});

// 3D Virtual World toggle
const toggle3dBtn = document.getElementById('btn-toggle-3d');
async function set3DWorld(open) {
  if (open) {
    world3dOverlay.classList.remove('hidden');
    await world3d.setActive(true);
    toggle3dBtn.textContent = 'Close 3D World';
    toggle3dBtn.classList.add('btn-active');
    settingsDrawer.classList.add('hidden');
  } else {
    world3dOverlay.classList.add('hidden');
    await world3d.setActive(false);
    toggle3dBtn.textContent = 'Open 3D World';
    toggle3dBtn.classList.remove('btn-active');
  }
}
toggle3dBtn.addEventListener('click', () => set3DWorld(!world3d.active));
document.getElementById('btn-world3d-close').addEventListener('click', () => set3DWorld(false));
document.getElementById('btn-world3d-reset').addEventListener('click', () => world3d.resetPose());

// Audio toggle
const toggleSoundBtn = document.getElementById('btn-toggle-sound');
toggleSoundBtn.addEventListener('click', () => {
  audio.unlock();
  audio.enabled = !audio.enabled;
  toggleSoundBtn.textContent = audio.enabled ? 'Audio: ON' : 'Audio: OFF';
  toggleSoundBtn.classList.toggle('btn-active', audio.enabled);
  if (audio.enabled) audio.playCue('ack_chirp', mood.getAudioParameters());
});

// Display checkboxes
document.getElementById('chk-scanlines').addEventListener('change', (e) => { face.scanlines = e.target.checked; });
document.getElementById('chk-glow').addEventListener('change', (e) => { face.glow = e.target.checked; });
document.getElementById('chk-autodrive').addEventListener('change', (e) => { bt.autonomousDrive = e.target.checked; });

// Camera Vision controls
const camBtn = document.getElementById('btn-toggle-camera');
const camPreview = document.getElementById('camera-preview');
camBtn.addEventListener('click', async () => {
  audio.unlock();
  const on = await vision.toggle();
  camBtn.textContent = on ? 'Camera: ON' : 'Camera: OFF';
  camBtn.classList.toggle('btn-active', on);
  camPreview.classList.toggle('hidden', !on);
});
document.getElementById('btn-flip-camera').addEventListener('click', () => vision.switchFacing());

// Voice / Vosk toggle
const micBtn = document.getElementById('btn-toggle-voice');
const voskInput = document.getElementById('input-vosk-url');
micBtn.addEventListener('click', () => {
  const on = audio.toggleVoiceListening(voskInput.value.trim());
  micBtn.textContent = on ? 'Mic: ON' : 'Mic: OFF';
  micBtn.classList.toggle('btn-active', on);
});

// Behavior trigger chips
document.querySelectorAll('[data-trigger]').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.unlock();
    const t = btn.getAttribute('data-trigger');
    switch (t) {
      case 'wake': bt.triggerWakeWord(); showToast('Hey Vector!'); break;
      case 'explore': bt.triggerVoiceIntent('explore'); showToast('Exploring'); break;
      case 'cube': bt.triggerVoiceIntent('cube'); showToast('Playing with cube'); break;
      case 'happy': bt.triggerVoiceIntent('praise'); showToast('Happy!'); break;
      case 'scold': bt.triggerVoiceIntent('scold'); showToast('Annoyed'); break;
      case 'cliff': bt.triggerCliff(); showToast('Cliff react!'); break;
      case 'obstacle': bt.triggerObstacle(); showToast('Obstacle react'); break;
      case 'shake': bt.triggerShake(); showToast('Shaken!'); break;
      case 'charger':
        bt.setOnCharger(!bt.sensors.onCharger);
        showToast(bt.sensors.onCharger ? 'On charger' : 'Off charger');
        break;
      case 'sleep':
        bt.toggleSleep();
        showToast(bt.activeMode === 'SleepCycle' ? 'Sleeping' : 'Awake');
        break;
    }
  });
});

// ESP32 connect button
const espInput = document.getElementById('input-esp-url');
espConnectBtn.addEventListener('click', () => {
  if (hardware.status === 'connected' || hardware.status === 'connecting') {
    hardware.disconnect();
  } else {
    const url = espInput.value.trim();
    if (!url) {
      showToast('Enter ws://<ESP32_IP>:<PORT>');
      return;
    }
    hardware.connect(url);
  }
});

// Direct touch / mouse interaction on the OLED face screen
let isPointerDown = false;
let lastTapTime = 0;
let petHoldTimer = null;

faceCanvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  isPointerDown = true;

  const now = performance.now();
  if (now - lastTapTime < 300) {
    // Double-tap -> Hey Vector wake word
    bt.triggerWakeWord();
    showToast('Hey Vector!');
  }
  lastTapTime = now;

  // Hold -> Petting bliss progression
  clearTimeout(petHoldTimer);
  petHoldTimer = setTimeout(() => {
    if (isPointerDown) {
      bt.setPetting(true);
      showToast('Purring…');
    }
  }, 260);
});

faceCanvas.addEventListener('pointermove', (e) => {
  const rect = faceCanvas.getBoundingClientRect();
  const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
  if (isPointerDown || e.pointerType === 'mouse') {
    face.setGazeTarget(nx * 0.85, ny * 0.85);
  }
});

// One-tap iOS/Android start overlay: unlocks Audio, Camera, Mic, and Gyroscope together
const startOverlay = document.getElementById('start-overlay');
let gyroActive = false;
let lastShakeTrigger = 0;

function dismissStartOverlay() {
  startOverlay.classList.add('fade-out');
  setTimeout(() => startOverlay.classList.add('hidden'), 380);
}

function attachGyroListeners() {
  if (gyroActive) return;
  gyroActive = true;
  window.addEventListener('devicemotion', (e) => {
    const acc = e.accelerationIncludingGravity || e.acceleration;
    if (!acc) return;
    const mag = Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0);
    // Strong shake triggers real Vector RobotShaken / Dizzy animation & SFX
    const now = performance.now();
    if (mag > 22 && now - lastShakeTrigger > 3200) {
      lastShakeTrigger = now;
      bt.triggerShake();
      showToast('Shaken!');
    }
  });
  window.addEventListener('deviceorientation', (e) => {
    if (isPointerDown || vision.state.faceVisible) return;
    if (e.gamma == null || e.beta == null) return;
    // Subtle natural eye gaze counterbalance when tilting iPhone
    const gx = Math.max(-0.55, Math.min(0.55, (e.gamma || 0) / 45));
    const gy = Math.max(-0.45, Math.min(0.45, ((e.beta || 45) - 45) / 45));
    face.setGazeTarget(gx, gy);
  });
}

async function requestAllSensorsAndStart() {
  audio.unlock();

  // 1. iOS 13+ Gyroscope / Motion permission MUST be called directly inside user gesture
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const mPerm = await DeviceMotionEvent.requestPermission();
      if (mPerm === 'granted') attachGyroListeners();
    } else if (typeof DeviceMotionEvent !== 'undefined') {
      attachGyroListeners();
    }
  } catch (_) {}

  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      await DeviceOrientationEvent.requestPermission();
    }
  } catch (_) {}

  // 2. Camera permission (starts face/motion/darkness vision)
  try {
    const camOn = await vision.start();
    camBtn.textContent = camOn ? 'Camera: ON' : 'Camera: OFF';
    camBtn.classList.toggle('btn-active', camOn);
    camPreview.classList.toggle('hidden', !camOn);
  } catch (_) {}

  // 3. Microphone / Wake-word permission
  try {
    const micOn = audio.toggleVoiceListening(voskInput.value.trim());
    micBtn.textContent = micOn ? 'Mic: ON' : 'Mic: OFF';
    micBtn.classList.toggle('btn-active', micOn);
  } catch (_) {}

  dismissStartOverlay();
  bt.triggerWakeWord();
  showToast('Vector awake!');
}

document.getElementById('btn-start-vector').addEventListener('click', requestAllSensorsAndStart);
document.getElementById('btn-skip-start').addEventListener('click', () => {
  audio.unlock();
  dismissStartOverlay();
});

function releasePointer() {
  isPointerDown = false;
  clearTimeout(petHoldTimer);
  bt.setPetting(false);
}
window.addEventListener('pointerup', releasePointer);
window.addEventListener('pointercancel', releasePointer);

// Resize handler
window.addEventListener('resize', () => {
  face.resize();
  world3d.resize();
});

// Telemetry DOM refs
const btBranchEl = document.getElementById('bt-branch');
const btBehaviorEl = document.getElementById('bt-behavior');
const btMoodEl = document.getElementById('bt-mood');
const btCueEl = document.getElementById('bt-cue');

let lastTelemetryTime = 0;
function updateTelemetry(nowMs) {
  if (nowMs - lastTelemetryTime < 140) return;
  lastTelemetryTime = nowMs;

  const mSnap = mood.getSnapshot();
  btBranchEl.textContent = bt.activeBranch;
  btBehaviorEl.textContent = bt.activeBehavior;
  btMoodEl.textContent = mSnap.simpleMood;
  btCueEl.textContent = audio.lastFile
    ? `${audio.lastCue} (${audio.lastFile})`
    : audio.lastCue;
  const animTag = animPlayer.activeClipName ? ` · ${animPlayer.activeClipName}` : '';
  world3dStateBadge.textContent = `${bt.activeBehavior} · ${mSnap.simpleMood}${animTag}`;

  for (const type of MOOD_CONFIG.emotionTypes) {
    const val = mSnap.values[type];
    const range = MOOD_CONFIG.valueRanges[type];
    const pct = ((val - range.min) / (range.max - range.min)) * 100;
    const ref = moodBarRefs[type];
    ref.fill.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
    ref.val.textContent = val.toFixed(2);
  }
}

// Main 60 FPS animation loop
let lastFrame = performance.now();
function loop(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrame) / 1000));
  lastFrame = nowMs;

  // 1. Sample on-device camera vision (~12 Hz internally)
  if (vision.active) {
    const vState = vision.sample(nowMs, settingsDrawer.classList.contains('hidden') ? null : camPreview);
    bt.updateVisionSensors(vState);
  }

  // 2. Step exact Vector MoodEngine & BehaviorTree
  mood.update(dt);
  bt.update(dt);

  // 3. Step real Vector JSON keyframe AnimationPlayer (drives real eyes, head, lift & RobotAudioKeyFrames)
  animPlayer.update(dt);

  // 4. Render fullscreen ProceduralFace (184×96 native rig)
  face.update(dt);
  face.render();

  // 4. Render optional Three.js 3D world when toggled on
  if (world3d.active) {
    world3d.update(dt);
  }

  // 5. Refresh compact telemetry
  updateTelemetry(nowMs);

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
