# Vector Mobile — Setup & Port Summary

A lightweight, OLED-first mobile port of Anki Vector's core architecture extracted directly from `kercre123/victor` **without** cloning the 2.4 GB repo or bundling heavy binary assets.

## (a) Original Files & Configs Ported from `kercre123/victor`
| Original File | Ported Into | What Was Kept Intact |
|---|---|---|
| `resources/config/engine/mood_config.json` | `js/config/vectorConfigs.js`, `js/engine/moodEngine.js` | Exact `TimeRatio` (`default`, `Social`, `Confident`) & `ValueSlope` (`Stimulated`, `Trust`) decay curves, `valueRanges`, `defaultRepetitionPenalty`, `audioParameterMap` |
| `engine/moodSystem/moodManager.cpp` | `js/engine/moodEngine.js` | Exact `GetSimpleMood()` thresholds (`LowStim <= 0.2`, `Frustrated < -0.29`, `MedStim <= 0.8`, `HighStim > 0.8`) |
| `resources/config/engine/emotionevents/*.json` | `js/config/vectorConfigs.js` | Exact `emotionAffectors` & `repetitionPenalty` curves for `face_events`, `interaction_events` (3-stage petting bliss, shake, pickup), `reaction_events` (motion, obstacle, dark, sound), `voice_events`, `cliff_events`, `charger_events` |
| `resources/config/engine/eye_color_config.json` | `js/config/vectorConfigs.js` | Exact Hue/Saturation presets (`TIP_OVER_TEAL`, `OVERFIT_ORANGE`, `UNCANNY_YELLOW`, `NON_LINEAR_LIME`, `SINGULARITY_SAPPHIRE`, `FALSE_POSITIVE_PURPLE`, `CONFUSION_MATRIX_GREEN`, `RAINBOW_EYES`) |
| `cannedAnimLib/proceduralFace/proceduralFace.h` & `.cpp` | `js/face/proceduralFace.js` | Exact `184×96` coordinate space, `NominalEyeWidth=43`, `NominalEyeHeight=57`, `NominalEyeSpacing=92`, `DefaultHue=0.45`, `LookAt()` perspective scaling & `MaxIOD=2.0` reduction |
| `resources/config/engine/behaviorComponent/behaviors/victorBehaviorTree/{modeSelector,globalInterruptions,highLevelAI}.json` | `js/engine/behaviorTree.js` | Exact priority order: `ModeSelector` → `GlobalInterruptions` → `HighLevelAI` (`ObservingOnCharger`, `Observing`, `Exploring`, `Socializing`, `PlayingWithCube`) |

## (b) Bloated / Proprietary Assets Replaced with Lightweight Alternatives
- **Skipped**: 2.4 GB `victor` git history, `vector-animations-raw`, `victor-audio-assets`, Wwise `.bnk`/`.wem` audio banks, firmware dumps, `okaoVision` proprietary binaries, `cozmo_mprim.json` (1.27 MB), and unused textures.
- **Replaced with**:
  - **Procedural Web Audio API cues** (`js/audio/audioCueEngine.js`) driven by Vector's `Robot_Vic_Stimulation` and `Robot_Vic_Held_Trust` audio parameters.
  - **On-device Canvas2D vision** (`js/vision/cameraVision.js`) using native Android Chrome `FaceDetector` API + 80×60 frame-diff motion/occlusion/brightness (`ReactToDark`).
  - **Optional voice wake-word**: browser `SpeechRecognition` or a local Termux Vosk WebSocket endpoint (`ws://localhost:2700`).
  - **3D Virtual Vector**: lightweight Three.js ES module loaded on demand only when toggled open from Settings.

## (c) Exact Run Commands (Android / Termux on OnePlus Nord CE 4 Lite 5G)

### 1. Run Locally in Termux
```bash
pkg update && pkg install -y python
cd vector-mobile
python3 server.py 8080
```
Open Chrome on your phone and visit:
```
http://localhost:8080
```
> Chrome treats `http://localhost` as a secure context, so **Camera**, **Microphone**, and **Web Audio** all work locally!

### 2. Optional: Offline Vosk Wake-Word Backend in Termux
```bash
pkg install -y python portaudio
pip install vosk websockets sounddevice
# Download a tiny ~40MB model (vosk-model-small-en-us-0.15)
# and run a Vosk WS server on ws://localhost:2700, then enter it in Settings → Sensors & Voice.
```

### 3. ESP32 Hardware Bridge (`ws://<ESP32_IP>:<PORT>`)
Open **Settings → ESP32 Hardware Bridge**, enter your ESP32's WebSocket URL (e.g. `ws://192.168.1.42:81`), and tap **Connect**. The exact same `BehaviorTree` commands stream at ~20 Hz as JSON:
```json
{
  "type": "cmd",
  "l": 0.48,
  "r": 0.48,
  "head": 0.14,
  "lift": 0.0,
  "behavior": "Exploring",
  "mood": "MedStim"
}
```

### 4. Future APK Packaging via Capacitor / GitHub Actions
`capacitor.config.json` is already configured with `webDir: "."` and `androidScheme: "https"`. On any CI runner with Node 22 + Android SDK:
```bash
npm init -y && npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
```
