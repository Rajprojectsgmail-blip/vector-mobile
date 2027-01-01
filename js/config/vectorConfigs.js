/**
 * Verbatim ported configuration data from kercre123/victor (Anki Vector).
 * Sources:
 *  - resources/config/engine/mood_config.json
 *  - resources/config/engine/eye_color_config.json
 *  - resources/config/engine/emotionevents/*.json
 *  - cannedAnimLib/proceduralFace/proceduralFace.h & .cpp
 *  - resources/config/engine/behaviorComponent/behaviors/victorBehaviorTree/*.json
 *
 * Asset pruning: zero binary textures, animations, firmware, or Wwise banks included.
 */

export const FACE_DISPLAY = {
  WIDTH: 184,
  HEIGHT: 96,
  NOMINAL_EYE_WIDTH: 43,
  NOMINAL_EYE_HEIGHT: 57,
  NOMINAL_EYE_SPACING: 92,
  DEFAULT_HUE: 0.45,
  DEFAULT_SATURATION: 1.0,
};

/**
 * Exact presets from resources/config/engine/eye_color_config.json
 */
export const EYE_COLOR_PRESETS = {
  DEFAULT_TEAL: { label: 'Vector Teal', Hue: 0.45, Saturation: 1.0 },
  TIP_OVER_TEAL: { label: 'Tip-Over Teal', Hue: 0.42, Saturation: 1.0 },
  OVERFIT_ORANGE: { label: 'Overfit Orange', Hue: 0.05, Saturation: 0.95 },
  UNCANNY_YELLOW: { label: 'Uncanny Yellow', Hue: 0.11, Saturation: 1.0 },
  NON_LINEAR_LIME: { label: 'Non-Linear Lime', Hue: 0.21, Saturation: 1.0 },
  SINGULARITY_SAPPHIRE: { label: 'Singularity Sapphire', Hue: 0.57, Saturation: 1.0 },
  FALSE_POSITIVE_PURPLE: { label: 'False Positive Purple', Hue: 0.83, Saturation: 0.76 },
  CONFUSION_MATRIX_GREEN: { label: 'Confusion Matrix Green', Hue: 0.30, Saturation: 1.0 },
  RAINBOW_EYES: { label: 'Rainbow Eyes', Hue: 0.97, Saturation: 0.98 },
};

/**
 * Exact defaults & clip limits from kEyeParamInfoLUT in proceduralFace.cpp
 */
export const EYE_PARAM_DEFAULTS = {
  EyeCenterX: 0.0,
  EyeCenterY: 0.0,
  EyeScaleX: 1.0,
  EyeScaleY: 1.0,
  EyeAngle: 0.0,
  LowerInnerRadiusX: 0.2,
  LowerInnerRadiusY: 0.2,
  UpperInnerRadiusX: 0.2,
  UpperInnerRadiusY: 0.2,
  UpperOuterRadiusX: 0.2,
  UpperOuterRadiusY: 0.2,
  LowerOuterRadiusX: 0.2,
  LowerOuterRadiusY: 0.2,
  UpperLidY: 0.0,
  UpperLidAngle: 0.0,
  UpperLidBend: 0.0,
  LowerLidY: 0.0,
  LowerLidAngle: 0.0,
  LowerLidBend: 0.0,
  Lightness: 1.0,
  HotSpotCenterX: 0.0,
  HotSpotCenterY: 0.0,
};

export const EYE_PARAM_LIMITS = {
  EyeCenterX: [-FACE_DISPLAY.WIDTH / 2, FACE_DISPLAY.WIDTH / 2],
  EyeCenterY: [-FACE_DISPLAY.HEIGHT / 2, FACE_DISPLAY.HEIGHT / 2],
  EyeScaleX: [0.0, 10.0],
  EyeScaleY: [0.0, 10.0],
  EyeAngle: [-360, 360],
  UpperLidY: [0.0, 1.0],
  UpperLidAngle: [-45, 45],
  UpperLidBend: [-1.0, 1.0],
  LowerLidY: [0.0, 1.0],
  LowerLidAngle: [-45, 45],
  LowerLidBend: [-1.0, 1.0],
  Lightness: [-1.0, 1.0],
};

/**
 * Exact mood_config.json decay graphs & value ranges
 */
export const MOOD_CONFIG = {
  emotionTypes: ['Happy', 'Confident', 'Social', 'Stimulated', 'Trust'],
  valueRanges: {
    Happy: { min: -1.0, max: 1.0 },
    Confident: { min: -1.0, max: 1.0 },
    Social: { min: -1.0, max: 1.0 },
    Stimulated: { min: 0.0, max: 1.0 },
    Trust: { min: 0.0, max: 1.0 },
  },
  decayGraphs: {
    default: {
      graphType: 'TimeRatio',
      nodes: [
        { x: 0, y: 1.0 },
        { x: 10, y: 1.0 },
        { x: 30, y: 0.9 },
        { x: 75, y: 0.6 },
        { x: 150, y: 0.0 },
      ],
    },
    Social: {
      graphType: 'TimeRatio',
      nodes: [
        { x: 0, y: 1.0 },
        { x: 10, y: 1.0 },
        { x: 20, y: 0.6 },
        { x: 60, y: 0.2 },
        { x: 100, y: 0.0 },
      ],
    },
    Confident: {
      graphType: 'TimeRatio',
      nodes: [
        { x: 0, y: 1.0 },
        { x: 30, y: 1.0 },
        { x: 60, y: 0.5 },
        { x: 70, y: 0.0 },
      ],
    },
    Stimulated: {
      graphType: 'ValueSlope',
      nodes: [
        { x: 0.0, y: 0.6 },
        { x: 0.2, y: 0.12 },
        { x: 0.8, y: 0.12 },
        { x: 0.8, y: 0.4 },
      ],
    },
    Trust: {
      graphType: 'ValueSlope',
      nodes: [{ x: 0.0, y: 0.0 }],
    },
  },
  defaultRepetitionPenalty: [
    { x: 0.0, y: 0.0 },
    { x: 0.5, y: 0.0 },
    { x: 10.0, y: 1.0 },
  ],
  audioParameterMap: {
    Stimulated: 'Robot_Vic_Stimulation',
    Trust: 'Robot_Vic_Held_Trust',
  },
  simpleMoodThresholds: {
    lowStimMax: 0.2,
    frustratedConfidentMin: -0.29,
    medStimMax: 0.8,
  },
};

/**
 * Exact emotion events ported from resources/config/engine/emotionevents/*.json
 */
export const EMOTION_EVENTS = {
  // face_events.json
  LookAtFaceVerified: {
    affectors: [
      { emotionType: 'Social', value: 0.2 },
      { emotionType: 'Happy', value: 0.15 },
      { emotionType: 'Stimulated', value: 0.1 },
    ],
    repetitionPenalty: [
      { x: 0.0, y: 0.0 },
      { x: 30.0, y: 0.5 },
      { x: 300.0, y: 1.0 },
    ],
  },
  InteractWithNamedFace: {
    affectors: [
      { emotionType: 'Social', value: 0.8 },
      { emotionType: 'Happy', value: 0.5 },
      { emotionType: 'Stimulated', value: 0.4 },
    ],
  },
  InteractWithUnnamedFace: {
    affectors: [
      { emotionType: 'Social', value: 0.6 },
      { emotionType: 'Happy', value: 0.35 },
      { emotionType: 'Stimulated', value: 0.2 },
    ],
  },
  GreetingSayName: {
    affectors: [
      { emotionType: 'Social', value: 0.6 },
      { emotionType: 'Stimulated', value: 0.5 },
      { emotionType: 'Happy', value: 0.5 },
    ],
  },
  EyeContactReaction: {
    affectors: [
      { emotionType: 'Social', value: 0.8 },
      { emotionType: 'Stimulated', value: 0.55 },
    ],
  },
  DriveToFaceSuccess: {
    affectors: [
      { emotionType: 'Social', value: 0.4 },
      { emotionType: 'Happy', value: 0.7 },
      { emotionType: 'Confident', value: 0.3 },
    ],
  },

  // interaction_events.json
  FistBumpSuccess: {
    affectors: [
      { emotionType: 'Social', value: 0.4 },
      { emotionType: 'Happy', value: 0.5 },
      { emotionType: 'Stimulated', value: 0.4 },
      { emotionType: 'Confident', value: 0.3 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  PettingStarted: {
    affectors: [
      { emotionType: 'Trust', value: 0.05 },
      { emotionType: 'Happy', value: 0.15 },
      { emotionType: 'Stimulated', value: 0.05 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  PettingBlissLevelIncrease: {
    affectors: [
      { emotionType: 'Trust', value: 0.1 },
      { emotionType: 'Happy', value: 0.15 },
      { emotionType: 'Stimulated', value: -0.01 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  PettingReachedMaxBliss: {
    affectors: [
      { emotionType: 'Trust', value: 0.1 },
      { emotionType: 'Happy', value: 1.0 },
      { emotionType: 'Stimulated', value: -0.15 },
      { emotionType: 'Social', value: 1.0 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  ReactToPickedUp: {
    affectors: [
      { emotionType: 'Confident', value: -0.25 },
      { emotionType: 'Stimulated', value: 0.2 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  RobotShaken: {
    affectors: [
      { emotionType: 'Confident', value: -0.5 },
      { emotionType: 'Happy', value: -0.35 },
      { emotionType: 'Stimulated', value: 0.45 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },

  // reaction_events.json
  ReactToUnexpectedMovement: {
    affectors: [
      { emotionType: 'Confident', value: -0.2 },
      { emotionType: 'Happy', value: -0.1 },
      { emotionType: 'Stimulated', value: 0.05 },
    ],
    repetitionPenalty: [
      { x: 0.0, y: 0.0 },
      { x: 0.1, y: 0.0 },
      { x: 0.1, y: 1.0 },
    ],
  },
  ReactToMotion: {
    affectors: [{ emotionType: 'Stimulated', value: 0.1 }],
    repetitionPenalty: [
      { x: 0.0, y: 0.0 },
      { x: 0.1, y: 0.1 },
      { x: 10.0, y: 0.2 },
      { x: 30.0, y: 0.4 },
      { x: 60.0, y: 1.0 },
    ],
  },
  ReactToSoundAsleep: {
    affectors: [
      { emotionType: 'Confident', value: -0.2 },
      { emotionType: 'Stimulated', value: 0.15 },
    ],
  },
  ReactToSoundAwake: {
    affectors: [
      { emotionType: 'Confident', value: -0.05 },
      { emotionType: 'Stimulated', value: 0.15 },
    ],
    repetitionPenalty: [
      { x: 0.0, y: 0.0 },
      { x: 0.1, y: 0.1 },
      { x: 10.0, y: 0.2 },
      { x: 60.0, y: 0.5 },
      { x: 120.0, y: 1.0 },
    ],
  },
  ReactToObstacle: {
    affectors: [
      { emotionType: 'Confident', value: -0.1 },
      { emotionType: 'Happy', value: 0.0 },
      { emotionType: 'Stimulated', value: 0.1 },
    ],
    repetitionPenalty: [
      { x: 0.0, y: 0.0 },
      { x: 0.1, y: 0.1 },
      { x: 10.0, y: 0.2 },
      { x: 30.0, y: 0.4 },
      { x: 60.0, y: 1.0 },
    ],
  },
  ReactToDark: {
    affectors: [{ emotionType: 'Stimulated', value: -1.0 }],
  },

  // voice_events.json
  ReactToTriggerWord: {
    affectors: [
      { emotionType: 'Stimulated', value: 1.0 },
      { emotionType: 'Social', value: 0.5 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  RespondToShortVoiceCommand: {
    affectors: [
      { emotionType: 'Stimulated', value: 0.1 },
      { emotionType: 'Social', value: 0.2 },
      { emotionType: 'Happy', value: 0.15 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  RespondToAbuseVoiceCommand: {
    affectors: [
      { emotionType: 'Stimulated', value: -0.1 },
      { emotionType: 'Social', value: 0.2 },
      { emotionType: 'Happy', value: -0.15 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  BeQuietVoiceCommand: {
    affectors: [{ emotionType: 'Stimulated', value: -1.0 }],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  NoValidVoiceIntent: {
    affectors: [{ emotionType: 'Stimulated', value: -0.6 }],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },
  RespondToGoodNight: {
    affectors: [
      { emotionType: 'Stimulated', value: -0.7 },
      { emotionType: 'Happy', value: 0.4 },
    ],
    repetitionPenalty: [{ x: 0.0, y: 1.0 }],
  },

  // cliff_events.json
  CliffReact: {
    affectors: [
      { emotionType: 'Happy', value: -0.12 },
      { emotionType: 'Stimulated', value: 0.04 },
    ],
    repetitionPenalty: [
      { x: 0.0, y: 0.0 },
      { x: 0.1, y: 0.1 },
      { x: 10.0, y: 0.3 },
      { x: 30.0, y: 0.5 },
      { x: 60.0, y: 1.0 },
    ],
  },

  // charger_events.json
  DriveOffCharger: {
    affectors: [{ emotionType: 'Confident', value: 0.3 }],
  },
  PlacedOnCharger: {
    affectors: [{ emotionType: 'Stimulated', value: -0.5 }],
  },
};

/**
 * Exact HighLevelAI & GlobalInterruptions priority order
 * from resources/config/engine/behaviorComponent/behaviors/victorBehaviorTree/
 */
export const BEHAVIOR_PRIORITIES = {
  modeSelector: ['EmergencyMode', 'QuietMode', 'SleepCycle'],
  globalInterruptions: [
    'MandatoryPhysicalReactions', // Cliff, Pickup, OnBack
    'TriggerWordDetected',        // "Hey Vector"
    'ReactToRobotShaken',
    'ReactToTouchPetting',
    'SimpleVoiceResponses',
    'ReactToObstacle',
    'OptionalReactions',          // Motion, Sound, Face contact
    'HighLevelAI',
  ],
  highLevelAIStates: [
    'ObservingOnCharger',
    'Observing',
    'Exploring',
    'Socializing',
    'PlayingWithCube',
  ],
  highLevelAITimers: {
    BoredOfObserving_s: 28,    // compressed from 1100s for responsive mobile demo; configurable
    BoredOfExploring_s: 24,    // compressed from 600s for responsive mobile demo
    NoLongerRecentlyPlaced_s: 10,
  },
};

/**
 * Procedural face expression presets mapped to Vector's emotional & behavior states.
 * Parameter names match ProceduralEyeParameter in proceduralFace.cpp.
 */
export const FACE_EXPRESSIONS = {
  neutral: {
    EyeScaleX: 1.0, EyeScaleY: 1.0,
    UpperLidY: 0.0, UpperLidAngle: 0, UpperLidBend: 0,
    LowerLidY: 0.0, LowerLidAngle: 0, LowerLidBend: 0,
    Lightness: 1.0,
  },
  curious: {
    left: { EyeScaleX: 1.08, EyeScaleY: 1.14, UpperLidY: 0.0, UpperLidAngle: -8, LowerLidY: 0.0, LowerLidAngle: 0 },
    right: { EyeScaleX: 0.94, EyeScaleY: 0.94, UpperLidY: 0.14, UpperLidAngle: 6, LowerLidY: 0.06, LowerLidAngle: 0 },
    faceAngle: -4,
  },
  happy: {
    EyeScaleX: 1.08, EyeScaleY: 0.92,
    UpperLidY: 0.0, UpperLidAngle: 0, UpperLidBend: 0,
    LowerLidY: 0.42, LowerLidAngle: 0, LowerLidBend: 0.65,
    Lightness: 1.0,
  },
  bliss: {
    EyeScaleX: 1.12, EyeScaleY: 0.78,
    UpperLidY: 0.12, UpperLidAngle: 0, UpperLidBend: 0.55,
    LowerLidY: 0.48, LowerLidAngle: 0, LowerLidBend: 0.75,
    Lightness: 1.0,
  },
  annoyed: {
    EyeScaleX: 1.0, EyeScaleY: 0.82,
    UpperLidY: 0.34, UpperLidAngle: 16, UpperLidBend: -0.1,
    LowerLidY: 0.12, LowerLidAngle: -6, LowerLidBend: 0,
    Lightness: 0.92,
  },
  frustrated: {
    EyeScaleX: 1.02, EyeScaleY: 0.74,
    UpperLidY: 0.42, UpperLidAngle: 22, UpperLidBend: -0.15,
    LowerLidY: 0.16, LowerLidAngle: -8, LowerLidBend: 0,
    Lightness: 0.92,
  },
  alert: {
    EyeScaleX: 1.12, EyeScaleY: 1.24,
    UpperLidY: 0.0, UpperLidAngle: 0, UpperLidBend: 0,
    LowerLidY: 0.0, LowerLidAngle: 0, LowerLidBend: 0,
    Lightness: 1.08,
  },
  listening: {
    EyeScaleX: 1.04, EyeScaleY: 1.18,
    UpperLidY: 0.0, UpperLidAngle: -4, UpperLidBend: 0,
    LowerLidY: 0.08, LowerLidAngle: 0, LowerLidBend: 0.15,
    Lightness: 1.05,
  },
  sleepy: {
    EyeScaleX: 1.0, EyeScaleY: 0.65,
    UpperLidY: 0.56, UpperLidAngle: 0, UpperLidBend: 0.08,
    LowerLidY: 0.16, LowerLidAngle: 0, LowerLidBend: 0.0,
    Lightness: 0.72,
  },
  sleeping: {
    EyeScaleX: 0.98, EyeScaleY: 0.16,
    UpperLidY: 0.45, UpperLidAngle: 0, UpperLidBend: 0.25,
    LowerLidY: 0.45, LowerLidAngle: 0, LowerLidBend: 0.25,
    Lightness: 0.45,
  },
  startled: {
    EyeScaleX: 0.88, EyeScaleY: 1.32,
    UpperLidY: 0.0, UpperLidAngle: -6, UpperLidBend: 0,
    LowerLidY: 0.0, LowerLidAngle: 0, LowerLidBend: 0,
    Lightness: 1.1,
  },
  shy: {
    EyeScaleX: 0.94, EyeScaleY: 0.88,
    UpperLidY: 0.22, UpperLidAngle: -14, UpperLidBend: 0.15,
    LowerLidY: 0.15, LowerLidAngle: 0, LowerLidBend: 0.2,
    Lightness: 0.88,
  },
  determined: {
    EyeScaleX: 1.04, EyeScaleY: 0.86,
    UpperLidY: 0.28, UpperLidAngle: 12, UpperLidBend: -0.05,
    LowerLidY: 0.14, LowerLidAngle: 0, LowerLidBend: 0.1,
    Lightness: 1.0,
  },
  dizzy: {
    left: { EyeScaleX: 1.0, EyeScaleY: 0.7, UpperLidY: 0.28, UpperLidAngle: 18, LowerLidY: 0.2 },
    right: { EyeScaleX: 1.0, EyeScaleY: 0.7, UpperLidY: 0.28, UpperLidAngle: -18, LowerLidY: 0.2 },
    faceAngle: 8,
  },
};
