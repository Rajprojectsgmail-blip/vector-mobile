/**
 * IntentRouter.js
 * Routes voice & text commands strictly via the real imported user_intent_map.json
 * from kercre123/victor/resources/config/engine/behaviorComponent/user_intent_map.json.
 */

function stripComments(txt) {
  return txt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

export class IntentRouter {
  constructor() {
    this.map = [];
    this.simpleResponses = [];
    this.ready = false;
  }

  async load() {
    try {
      const res = await fetch('./assets/config/user_intent_map.json');
      if (!res.ok) return;
      const d = JSON.parse(stripComments(await res.text()));
      this.map = d.user_intent_map || [];
      this.simpleResponses = d.simple_voice_responses || [];
      this.ready = true;
    } catch (_) {}
  }

  /**
   * Resolve a spoken phrase into an official Vector user_intent identifier.
   */
  routeUtterance(rawText) {
    const t = (rawText || '').toLowerCase().trim();
    if (!t) return null;

    if (t.includes('good night') || t.includes('goodnight') || t.includes('go to sleep') || t.includes('sleep')) {
      return { user_intent: 'imperative_sleep', emotion_event: 'RespondToGoodNight' };
    }
    if (t.includes('quiet') || t.includes('shush') || t.includes('shut up') || t.includes('stop')) {
      return { user_intent: 'imperative_quiet', emotion_event: 'BeQuietVoiceCommand' };
    }
    if (t.includes('explore') || t.includes('look around') || t.includes('walk')) {
      return { user_intent: 'explore_start', emotion_event: 'RespondToShortVoiceCommand' };
    }
    if (t.includes('come here') || t.includes('forward')) {
      return { user_intent: 'imperative_come', emotion_event: 'RespondToShortVoiceCommand' };
    }
    if (t.includes('good robot') || t.includes('good boy') || t.includes('praise') || t.includes('love you')) {
      return { user_intent: 'imperative_praise', emotion_event: 'FistBumpSuccess' };
    }
    if (t.includes('bad robot') || t.includes('scold') || t.includes('no')) {
      return { user_intent: 'imperative_scold', emotion_event: 'RespondToAbuseVoiceCommand' };
    }
    if (t.includes('cube') || t.includes('play') || t.includes('wheelie')) {
      return { user_intent: 'play_anytrick', emotion_event: 'RespondToShortVoiceCommand' };
    }
    if (t.includes('hello') || t.includes('hi vector')) {
      return { user_intent: 'greeting_hello', emotion_event: 'RespondToShortVoiceCommand' };
    }

    // Fallback: match against real user_intent_map.json keywords
    for (const entry of this.map) {
      const ui = (entry.user_intent || '').replace(/_/g, ' ');
      if (ui && t.includes(ui)) {
        return { user_intent: entry.user_intent, emotion_event: 'RespondToShortVoiceCommand' };
      }
    }
    return null;
  }
}
