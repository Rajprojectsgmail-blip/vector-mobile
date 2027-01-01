/**
 * src/main.js — 100% Authentic Anki Vector Mobile Port entry point.
 * Connects:
 *   - ProceduralFaceRenderer (184x96 native OLED, 25-param model)
 *   - AnimationStreamer (30ms native tick, all 6 real tracks + AnimationGroupChooser)
 *   - WwiseWebPlayer (1,171 real extracted MP3 clips, ZERO oscillators)
 *   - MoodManager (real mood_config.json + 11 emotionevents/*.json)
 *   - StimulationEngine (LowStim / MedStim / HighStim / Frustrated)
 *   - IntentRouter (real user_intent_map.json)
 *   - BehaviorTreeRuntime (modeSelector + globalInterruptions + highLevelAI JSONs)
 *   - MobileSensors (Camera + iOS Gyroscope/IMU + Vosk/Web Speech)
 *   - Esp32Bridge (bidirectional WS: drive mm/s, head rad, lift mm, 3 RGB LEDs <-> telemetry)
 *   - VirtualWorld3D (Three.js desk driven 100% by BehaviorTreeRuntime + AnimationStreamer)
 */

import { ProceduralFaceRenderer, OFFICIAL_EYE_HUES, loadEyeColorPresets } from './face/ProceduralFaceRenderer.js';
import { AnimationStreamer } from './anim/AnimationStreamer.js';
import { WwiseWebPlayer } from './audio/WwiseWebPlayer.js';
import { MoodManager, EMOTION_TYPES } from './ai/MoodManager.js';
import { StimulationEngine } from './ai/StimulationEngine.js';
import { IntentRouter } from './ai/IntentRouter.js';
import { BehaviorTreeRuntime } from './ai/BehaviorTreeRuntime.js';
import { MobileSensors } from './sensors/MobileSensors.js';
import { Esp32Bridge } from './hal/Esp32Bridge.js';
import { VirtualWorld3D } from './world3d/VirtualWorld3D.js';

const faceCanvas = document.getElementById('face-canvas');
const world3dOverlay = document.getElementById('world3d-overlay');
const world3dContainer = document.getElementById('world3d-container');
const world3dStateBadge = document.getElementById('world3d-state-badge');
const settingsDrawer = document.getElementById('settings-drawer');
const miniToast = document.getElementById('mini-toast');

// Instantiate subsystems
const face = new ProceduralFaceRenderer(faceCanvas);
const audio = new WwiseWebPlayer();
const anim = new AnimationStreamer({ faceRenderer: face, audioPlayer: audio });
const mood = new MoodManager();
const stimulation = new StimulationEngine(mood);
const intents = new IntentRouter();
const sensors = new MobileSensors();
const hal = new Esp32Bridge();
const bt = new BehaviorTreeRuntime({
  mood,
  stimulation,
  face,
  anim,
  audio,
  intents,
  onCommand: (cmd) => hal.sendCommand(cmd),
});
const world3d = new VirtualWorld3D(world3dContainer, faceCanvas, hal);

// Load real JSON configs from ./assets/config/
Promise.all([mood.load(), intents.load(), bt.loadTreeConfigs()]);

// Bidirectional ESP32 sensor telemetry -> BehaviorTreeRuntime
hal.onTelemetry = (msg) => bt.injectEsp32Telemetry(msg);

// Toast helper
let toastTimer = null;
function showToast(text) {
  miniToast.textContent = text;
  miniToast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => miniToast.classList.remove('show'), 1800);
}

// Eye color presets loaded dynamically from ./assets/config/eye_color_config.json
const eyeColorSelect = document.getElementById('select-eye-color');
loadEyeColorPresets().then((presets) => {
  Object.assign(OFFICIAL_EYE_HUES, presets);
  eyeColorSelect.innerHTML = '';
  for (const [key, p] of Object.entries(OFFICIAL_EYE_HUES)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = p.label;
    eyeColorSelect.appendChild(opt);
  }
  if (OFFICIAL_EYE_HUES.TIP_OVER_TEAL) {
    eyeColorSelect.value = 'TIP_OVER_TEAL';
    face.setHuePreset('TIP_OVER_TEAL');
  }
});
eyeColorSelect.addEventListener('change', () => {
  face.setHuePreset(eyeColorSelect.value);
  const chosen = OFFICIAL_EYE_HUES[eyeColorSelect.value];
  if (chosen) showToast(chosen.label);
});

// Live mood telemetry bars
const moodBarsContainer = document.getElementById('mood-bars');
const moodBarRefs = {};
for (const type of EMOTION_TYPES) {
  const row = document.createElement('div');
  row.className = 'mood-bar-row';
  row.innerHTML = `<span class="mood-bar-name">${type}</span><div class="mood-bar-track"><div class="mood-bar-fill"></div></div><span class="mood-bar-val">0.00</span>`;
  moodBarsContainer.appendChild(row);
  moodBarRefs[type] = {
    fill: row.querySelector('.mood-bar-fill'),
    val: row.querySelector('.mood-bar-val'),
  };
}

// Sensor status wiring
let camStatus = 'Camera off';
let voiceStatus = 'Voice off';
const sensorStatusEl = document.getElementById('sensor-status');
const refreshSensorStatus = () => { sensorStatusEl.textContent = `${camStatus} · ${voiceStatus}`; };
sensors.onCamStatus = (s) => { camStatus = s; refreshSensorStatus(); };
sensors.onVoiceStatus = (s) => { voiceStatus = s; refreshSensorStatus(); };
sensors.onShake = () => { bt.triggerShake(); showToast('Shaken!'); };
sensors.onTilt = (gx, gy) => {
  if (!isPointerDown && !sensors.vision.faceVisible) face.setGazeTarget(gx, gy);
};
sensors.onWakeWord = () => { bt.triggerWakeWord(); showToast('Hey Vector!'); };
sensors.onUtterance = (txt) => {
  if (bt.handleVoiceText(txt)) showToast(`Intent: ${txt}`);
};

// ESP32 UI wiring
const espStatusEl = document.getElementById('esp-status');
const espConnectBtn = document.getElementById('btn-esp-connect');
hal.onStatus = (status, url) => {
  if (status === 'connected') {
    espStatusEl.textContent = `Connected → ${url}`;
    espConnectBtn.textContent = 'Disconnect';
    espConnectBtn.classList.add('btn-active');
    showToast('ESP32 Connected');
  } else if (status === 'connecting') {
    espStatusEl.textContent = `Connecting to ${url}…`;
    espConnectBtn.textContent = 'Cancel';
  } else if (status === 'error') {
    espStatusEl.textContent = `Error (${url})`;
    espConnectBtn.textContent = 'Connect';
    espConnectBtn.classList.remove('btn-active');
  } else {
    espStatusEl.textContent = 'Disconnected · virtual outputs only';
    espConnectBtn.textContent = 'Connect';
    espConnectBtn.classList.remove('btn-active');
  }
};

// Drawer & 3D World toggles
document.getElementById('btn-settings-toggle').addEventListener('click', () => {
  audio.unlock();
  settingsDrawer.classList.toggle('hidden');
});
document.getElementById('btn-drawer-close').addEventListener('click', () => settingsDrawer.classList.add('hidden'));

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
  if (audio.enabled) audio.playCategory('ack_chirp');
});

document.getElementById('chk-scanlines').addEventListener('change', (e) => { face.scanlines = e.target.checked; });
document.getElementById('chk-glow').addEventListener('change', (e) => { face.glow = e.target.checked; });
document.getElementById('chk-autodrive').addEventListener('change', (e) => { bt.autonomousDrive = e.target.checked; });

// Camera & Voice buttons
const camBtn = document.getElementById('btn-toggle-camera');
const camPreview = document.getElementById('camera-preview');
camBtn.addEventListener('click', async () => {
  audio.unlock();
  const on = await sensors.toggleCamera();
  camBtn.textContent = on ? 'Camera: ON' : 'Camera: OFF';
  camBtn.classList.toggle('btn-active', on);
  camPreview.classList.toggle('hidden', !on);
});
document.getElementById('btn-flip-camera').addEventListener('click', () => sensors.flipCamera());

const micBtn = document.getElementById('btn-toggle-voice');
const voskInput = document.getElementById('input-vosk-url');
micBtn.addEventListener('click', () => {
  audio.unlock();
  const on = sensors.toggleVoice(voskInput.value.trim());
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
      case 'explore': bt.triggerIntent('explore_start'); showToast('Exploring'); break;
      case 'cube': bt.triggerIntent('play_anytrick'); showToast('Playing with cube'); break;
      case 'happy': bt.triggerIntent('imperative_praise'); showToast('Happy!'); break;
      case 'scold': bt.triggerIntent('imperative_scold'); showToast('Annoyed'); break;
      case 'cliff': bt.triggerCliff(); showToast('Cliff react!'); break;
      case 'obstacle': bt.triggerObstacle(); showToast('Obstacle react'); break;
      case 'shake': bt.triggerShake(); showToast('Shaken!'); break;
      case 'charger':
        bt.setOnCharger(!bt.sensors.onCharger);
        showToast(bt.sensors.onCharger ? 'On charger' : 'Off charger');
        break;
      case 'sleep':
        bt.toggleSleep();
        showToast(bt.mode === 'SleepCycle' ? 'Sleeping' : 'Awake');
        break;
    }
  });
});

// ESP32 connect
const espInput = document.getElementById('input-esp-url');
espConnectBtn.addEventListener('click', () => {
  if (hal.status === 'connected' || hal.status === 'connecting') hal.disconnect();
  else if (espInput.value.trim()) hal.connect(espInput.value.trim());
  else showToast('Enter ws://<ESP32_IP>:<PORT>');
});

// Direct touch gestures on face (drag = gaze, hold = pet, double-tap = Hey Vector)
let isPointerDown = false;
let lastTap = 0;
let petTimer = null;

faceCanvas.addEventListener('pointerdown', () => {
  audio.unlock();
  isPointerDown = true;
  const now = performance.now();
  if (now - lastTap < 300) {
    bt.triggerWakeWord();
    showToast('Hey Vector!');
  }
  lastTap = now;
  clearTimeout(petTimer);
  petTimer = setTimeout(() => {
    if (isPointerDown) { bt.setPetting(true); showToast('Purring…'); }
  }, 260);
});

faceCanvas.addEventListener('pointermove', (e) => {
  const r = faceCanvas.getBoundingClientRect();
  const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
  const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
  if (isPointerDown || e.pointerType === 'mouse') face.setGazeTarget(nx * 0.85, ny * 0.85);
});

const releasePointer = () => {
  isPointerDown = false;
  clearTimeout(petTimer);
  bt.setPetting(false);
};
window.addEventListener('pointerup', releasePointer);
window.addEventListener('pointercancel', releasePointer);

// One-tap iOS/Android Wake Vector permission overlay
const startOverlay = document.getElementById('start-overlay');
const dismissOverlay = () => {
  startOverlay.classList.add('fade-out');
  setTimeout(() => startOverlay.classList.add('hidden'), 380);
};
document.getElementById('btn-start-vector').addEventListener('click', async () => {
  audio.unlock();
  await sensors.requestGyro();
  const camOn = await sensors.startCamera();
  camBtn.textContent = camOn ? 'Camera: ON' : 'Camera: OFF';
  camBtn.classList.toggle('btn-active', camOn);
  camPreview.classList.toggle('hidden', !camOn);
  const micOn = sensors.toggleVoice(voskInput.value.trim());
  micBtn.textContent = micOn ? 'Mic: ON' : 'Mic: OFF';
  micBtn.classList.toggle('btn-active', micOn);
  dismissOverlay();
  bt.triggerWakeWord();
  showToast('Vector awake!');
});
document.getElementById('btn-skip-start').addEventListener('click', () => {
  audio.unlock();
  dismissOverlay();
});

window.addEventListener('resize', () => {
  face.resize();
  world3d.resize();
});

// Telemetry UI updater
const btBranchEl = document.getElementById('bt-branch');
const btBehaviorEl = document.getElementById('bt-behavior');
const btMoodEl = document.getElementById('bt-mood');
const btCueEl = document.getElementById('bt-cue');
let lastUiMs = 0;

function updateTelemetry(nowMs) {
  if (nowMs - lastUiMs < 140) return;
  lastUiMs = nowMs;
  const sm = stimulation.getSimpleMood();
  btBranchEl.textContent = bt.branch;
  btBehaviorEl.textContent = bt.behavior;
  btMoodEl.textContent = sm;
  btCueEl.textContent = audio.lastFile ? `${audio.lastEvent} (${audio.lastFile})` : audio.lastEvent;
  const animTag = anim.activeClipName ? ` · ${anim.activeClipName}` : '';
  world3dStateBadge.textContent = `${bt.behavior} · ${sm}${animTag}`;

  for (const t of EMOTION_TYPES) {
    const val = mood.values[t];
    const r = mood.valueRanges[t] || { min: -1, max: 1 };
    const pct = ((val - r.min) / (r.max - r.min)) * 100;
    moodBarRefs[t].fill.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
    moodBarRefs[t].val.textContent = val.toFixed(2);
  }
}

// Main 60 FPS loop (AnimationStreamer runs its native 30ms keyframe tick internally)
let lastFrame = performance.now();
function loop(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrame) / 1000));
  lastFrame = nowMs;

  if (sensors.camActive) {
    const v = sensors.sampleCamera(nowMs, settingsDrawer.classList.contains('hidden') ? null : camPreview);
    bt.updateVisionSensors(v);
  }

  mood.update(dt);
  bt.update(dt);
  anim.update(dt, stimulation.getSimpleMood());
  face.update(dt);
  face.render();
  if (world3d.active) world3d.update(dt);
  updateTelemetry(nowMs);

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
