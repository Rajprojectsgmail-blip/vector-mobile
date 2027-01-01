/**
 * configLoader.js — loads the actual original JSON configs downloaded from kercre123/victor
 * inside ./assets/config/ (stripping C++ // comments used in Anki's original JSON files).
 */

function stripJsonComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

async function fetchJsonWithComments(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const txt = await res.text();
  return JSON.parse(stripJsonComments(txt));
}

const EMOTION_EVENT_FILES = [
  'action_events.json',
  'charger_events.json',
  'cliff_events.json',
  'cube_events.json',
  'face_events.json',
  'game_events.json',
  'interaction_events.json',
  'reaction_events.json',
  'system_events.json',
  'utility_events.json',
  'voice_events.json',
];

export async function loadRealVectorConfigs() {
  const result = {
    moodConfig: null,
    eyeColors: null,
    emotionEvents: {},
    modeSelector: null,
    globalInterruptions: null,
    highLevelAI: null,
    loadedCount: 0,
  };

  const tasks = [
    fetchJsonWithComments('./assets/config/mood_config.json').then((d) => { result.moodConfig = d; result.loadedCount++; }).catch(() => {}),
    fetchJsonWithComments('./assets/config/eye_color_config.json').then((d) => { result.eyeColors = d; result.loadedCount++; }).catch(() => {}),
    fetchJsonWithComments('./assets/config/behaviors/modeSelector.json').then((d) => { result.modeSelector = d; result.loadedCount++; }).catch(() => {}),
    fetchJsonWithComments('./assets/config/behaviors/globalInterruptions.json').then((d) => { result.globalInterruptions = d; result.loadedCount++; }).catch(() => {}),
    fetchJsonWithComments('./assets/config/behaviors/highLevelAI.json').then((d) => { result.highLevelAI = d; result.loadedCount++; }).catch(() => {}),
    ...EMOTION_EVENT_FILES.map((fn) =>
      fetchJsonWithComments(`./assets/config/emotionevents/${fn}`)
        .then((d) => {
          for (const ev of d.emotionEvents || []) {
            result.emotionEvents[ev.name] = {
              affectors: ev.emotionAffectors || [],
              repetitionPenalty: ev.repetitionPenalty?.nodes || null,
            };
          }
          result.loadedCount++;
        })
        .catch(() => {})
    ),
  ];

  await Promise.all(tasks);
  return result;
}
