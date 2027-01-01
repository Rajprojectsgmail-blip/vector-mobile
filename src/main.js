/**
 * src/main.js — 100% Authentic Anki Vector Mobile Port entry point.
 * Loads ./assets/config/vector_engine_bundle.json (all 361 behaviors, 54 emotion events,
 * 520 animation triggers, mood_config, eye_color_config, user_intent_map, features,
 * vision_config, illuminationClassifier) + ./assets/audio/wwise_engine_db.json (real HIRC BNKs)
 * + ./assets/animations/ + ./assets/animationGroups/ + ./assets/sprites/ + ./assets/vision/dnn_models/.
 */

import { ProceduralFaceRenderer, OFFICIAL_EYE_HUES } from './face/ProceduralFaceRenderer.js';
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

const eyeColorSelect = document.getElementById('select-eye-color');

// Load full authentic engine bundle from kercre123/victor
fetch('./assets/config/vector_engine_bundle.json')
  .then((r) => (r.ok ? r.json() : null))
  .then(async (bundle) => {
    if (!bundle) return;
    mood.initFromBundle(bundle);
    intents.initFromBundle(bundle);
    bt.initFromBundle(bundle);
    await sensors.initFromBundle(bundle);

    if (bundle.eyeColors) {
      eyeColorSelect.innerHTML = '';
      for (const [key, v] of Object.entries(bundle.eyeColors)) {
        const label = key.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
        OFFICIAL_EYE_HUES[key] = { label, hue: Number(v.Hue), sat: Number(v.Saturation) };
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = label;
        eyeColorSelect.appendChild(opt);
      }
      if (OFFICIAL_EYE_HUES.TIP_OVER_TEAL) {
        eyeColorSelect.value = 'TIP_OVER_TEAL';
        face.setHuePreset('TIP_OVER_TEAL');
      }
    }
  })
  .catch((e) => console.error('Engine bundle load error:', e));

hal.onTelemetry = (msg) => bt.injectEsp32Telemetry(msg);

let toastTimer = null;
function showToast(text) {
  miniToast.textContent = text;
  miniToast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => miniToast.classList.remove('show'), 1800);
}

eyeColorSelect.addEventListener('change', () => {
  face.setHuePreset(eyeColorSelect.value);
  const chosen = OFFICIAL_EYE_HUES[eyeColorSelect.value];
  if (chosen) showToast(chosen.label);
});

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

let camStatus = 'Camera off';
let voiceStatus = 'Voice off';
const sensorStatusEl = document.getElementById('sensor-status');
const visionReadoutEl = document.getElementById('vision-readout');
const refreshSensorStatus = () => { sensorStatusEl.textContent = `${camStatus} · ${voiceStatus}`; };
sensors.onCamStatus = (s) => { camStatus = s; refreshSensorStatus(); };
sensors.onVoiceStatus = (s) => { voiceStatus = s; refreshSensorStatus(); };
sensors.onShake = (mag) => { bt.triggerShake(mag); showToast('Shaken!'); };
sensors.onTilt = (gx, gy) => {
  if (!isPointerDown && !sensors.vision.faceVisible && !sensors.vision.personDetected) {
    face.setGazeTarget(gx, gy);
  }
};
sensors.onWakeWord = () => { bt.triggerWakeWord(); showToast('Hey Vector!'); };
sensors.onUtterance = (txt) => {
  if (bt.handleVoiceText(txt)) showToast(`Intent: ${txt}`);
};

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

const toggleSoundBtn = document.getElementById('btn-toggle-sound');
toggleSoundBtn.addEventListener('click', () => {
  audio.unlock();
  audio.enabled = !audio.enabled;
  toggleSoundBtn.textContent = audio.enabled ? 'Audio: ON' : 'Audio: OFF';
  toggleSoundBtn.classList.toggle('btn-active', audio.enabled);
  if (audio.enabled) {
    audio.playEvent('Play__Robot_Vic_Sfx__Wake_Word_Success', { stimulated: mood.values.Stimulated });
  }
});

document.getElementById('chk-scanlines').addEventListener('change', (e) => { face.scanlines = e.target.checked; });
document.getElementById('chk-glow').addEventListener('change', (e) => { face.glow = e.target.checked; });
document.getElementById('chk-autodrive').addEventListener('change', (e) => { bt.autonomousDrive = e.target.checked; });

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

const testTfliteBtn = document.getElementById('btn-test-tflite');
if (testTfliteBtn) {
  testTfliteBtn.addEventListener('click', async () => {
    visionReadoutEl.textContent = 'Running Vector TFLite WASM models…';
    const res = await sensors.visionEngine.selfTestTflite();
    visionReadoutEl.textContent = res;
    showToast(res.startsWith('TFLite verified') ? 'TFLite OK!' : 'TFLite check');
  });
}

document.querySelectorAll('[data-trigger]').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.unlock();
    const t = btn.getAttribute('data-trigger');
    switch (t) {
      case 'wake': bt.triggerWakeWord(); showToast('Hey Vector!'); break;
      case 'explore': bt.triggerVoiceIntent('intent_explore_start'); showToast('Exploring'); break;
      case 'cube': bt.triggerVoiceIntent('intent_play_anytrick'); showToast('Playing with cube'); break;
      case 'happy': bt.triggerVoiceIntent('intent_imperative_praise'); showToast('Praise'); break;
      case 'scold': bt.triggerVoiceIntent('intent_imperative_abuse'); showToast('Scold'); break;
      case 'cliff': bt.triggerCliff(); showToast('Cliff react!'); break;
      case 'obstacle': bt.triggerObstacle(); showToast('Obstacle react'); break;
      case 'shake': bt.triggerShake(22500); showToast('Shaken!'); break;
      case 'charger':
        bt.setOnCharger(!bt.sensors.onCharger);
        showToast(bt.sensors.onCharger ? 'On charger' : 'Off charger');
        break;
      case 'sleep':
        bt.toggleSleep();
        showToast(bt.sensors.manualSleep ? 'Sleeping' : 'Awake');
        break;
    }
  });
});

const espInput = document.getElementById('input-esp-url');
espConnectBtn.addEventListener('click', () => {
  if (hal.status === 'connected' || hal.status === 'connecting') hal.disconnect();
  else if (espInput.value.trim()) hal.connect(espInput.value.trim());
  else showToast('Enter ws://<ESP32_IP>:<PORT>');
});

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
    if (isPointerDown) { bt.setPetting(true); showToast('Petting…'); }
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

  if (visionReadoutEl) {
    const v = sensors.vision;
    visionReadoutEl.textContent = sensors.camActive
      ? `Illum: ${v.illuminationState} (${(v.illumProb * 100).toFixed(0)}%) · Person: ${v.personDetected ? 'YES' : 'no'} · Hand: ${v.handDetected ? 'YES' : 'no'}${v.topObjectLabel ? ` · Obj: ${v.topObjectLabel}` : ''}`
      : sensors.visionEngine.tfliteStatus;
  }

  for (const t of EMOTION_TYPES) {
    const val = mood.values[t];
    const r = mood.valueRanges[t] || { min: -1, max: 1 };
    const pct = ((val - r.min) / (r.max - r.min)) * 100;
    moodBarRefs[t].fill.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
    moodBarRefs[t].val.textContent = val.toFixed(2);
  }
}

let lastFrame = performance.now();
function loop(nowMs) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrame) / 1000));
  lastFrame = nowMs;

  if (sensors.camActive) {
    const v = sensors.sampleCamera(nowMs, settingsDrawer.classList.contains('hidden') ? null : camPreview);
    bt.updateVisionSensors(v);
  }

  mood.update(dt);
  bt.update(dt);
  anim.update(dt, { simpleMood: stimulation.getSimpleMood(), stimulated: mood.values.Stimulated });
  face.update(dt);
  face.render();
  if (world3d.active) {
    try { world3d.update(dt); } catch (err) { console.error('3D update error:', err); }
  }
  updateTelemetry(nowMs);
}

requestAnimationFrame(loop);
