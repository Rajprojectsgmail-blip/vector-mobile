/**
 * StimulationEngine.js
 * Exact port of MoodManager::GetSimpleMood(float stimulated, float confident)
 * from kercre123/victor/engine/moodSystem/moodManager.cpp.
 */

export class StimulationEngine {
  constructor(moodManager) {
    this.mood = moodManager;
    this.lastSimpleMood = 'MedStim';
  }

  /**
   * Returns: 'LowStim' | 'Frustrated' | 'MedStim' | 'HighStim'
   */
  getSimpleMood() {
    const stim = this.mood.values.Stimulated;
    const conf = this.mood.values.Confident;
    if (stim <= 0.2) return 'LowStim';
    if (conf < -0.29) return 'Frustrated';
    if (stim <= 0.8) return 'MedStim';
    return 'HighStim';
  }

  /**
   * Normalized autonomous activity factor (0..1) used to modulate wandering & blink tempo.
   */
  getActivityScale() {
    const sm = this.getSimpleMood();
    if (sm === 'LowStim') return 0.1;
    if (sm === 'Frustrated') return 0.65;
    if (sm === 'HighStim') return 1.0;
    return 0.55;
  }

  /**
   * Official backpack LED mood tint when no BackpackLightsKeyFrame is active.
   */
  getMoodLeds() {
    const sm = this.getSimpleMood();
    if (sm === 'LowStim') return [[25, 60, 110], [20, 50, 95], [15, 35, 75]];
    if (sm === 'Frustrated') return [[255, 72, 36], [220, 52, 28], [160, 32, 20]];
    if (sm === 'HighStim') return [[0, 255, 195], [0, 235, 175], [0, 195, 145]];
    return [[0, 217, 163], [0, 190, 142], [0, 145, 108]];
  }
}
