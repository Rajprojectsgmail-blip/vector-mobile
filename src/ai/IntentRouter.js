/**
 * IntentRouter.js
 * Strictly driven by vector_engine_bundle.json -> userIntentMap:
 *   - simple_voice_responses (exact cloud_intent -> anim_group, emotion_event, active_feature)
 *   - user_intent_map (cloud_intent -> official user_intent)
 */

export class IntentRouter {
  constructor() {
    this.map = [];
    this.simpleResponses = [];
    this.ready = false;
  }

  initFromBundle(bundle) {
    const uim = bundle?.userIntentMap;
    if (!uim) return;
    this.map = uim.user_intent_map || [];
    this.simpleResponses = uim.simple_voice_responses || [];
    this.ready = true;
  }

  /**
   * Maps natural spoken English phrases to official Vector cloud_intent / user_intent
   * entries present in user_intent_map.json, returning exact anim_group & emotion_event.
   */
  routeUtterance(rawText) {
    const t = (rawText || '').toLowerCase().trim();
    if (!t) return null;

    // Derive cloud_intent from utterance
    let cloudIntent = null;
    if (t.includes('good night') || t.includes('goodnight') || t.includes('sleep')) cloudIntent = 'intent_greeting_goodnight';
    else if (t.includes('good morning')) cloudIntent = 'intent_greeting_goodmorning';
    else if (t.includes('goodbye') || t.includes('bye')) cloudIntent = 'intent_greeting_goodbye';
    else if (t.includes('hello') || t.includes('hi')) cloudIntent = 'intent_greeting_hello';
    else if (t.includes('shut up') || t.includes('quiet') || t.includes('be quiet')) cloudIntent = 'intent_imperative_quiet';
    else if (t.includes('explore') || t.includes('look around')) cloudIntent = 'intent_explore_start';
    else if (t.includes('come here')) cloudIntent = 'intent_imperative_come';
    else if (t.includes('forward')) cloudIntent = 'intent_imperative_forward';
    else if (t.includes('backward') || t.includes('back up')) cloudIntent = 'intent_imperative_backup';
    else if (t.includes('turn left')) cloudIntent = 'intent_imperative_turnleft';
    else if (t.includes('turn right')) cloudIntent = 'intent_imperative_turnright';
    else if (t.includes('turn around')) cloudIntent = 'intent_imperative_turnaround';
    else if (t.includes('dance')) cloudIntent = 'intent_imperative_dance';
    else if (t.includes('good boy') || t.includes('good robot') || t.includes('love you') || t.includes('praise')) cloudIntent = 'intent_imperative_praise';
    else if (t.includes('bad') || t.includes('scold')) cloudIntent = 'intent_imperative_abuse';
    else if (t.includes('cube') || t.includes('play') || t.includes('wheelie')) cloudIntent = 'intent_play_anytrick';

    if (!cloudIntent) {
      // Match directly against user_intent strings from user_intent_map.json
      for (const entry of this.map) {
        const phrase = (entry.user_intent || '').replace(/_/g, ' ');
        if (phrase && t.includes(phrase)) {
          cloudIntent = entry.cloud_intent;
          break;
        }
      }
    }
    if (!cloudIntent) return null;

    return this.resolveCloudIntent(cloudIntent);
  }

  resolveCloudIntent(cloudIntent) {
    const simple = this.simpleResponses.find((s) => s.cloud_intent === cloudIntent);
    const mapped = this.map.find((m) => m.cloud_intent === cloudIntent);
    return {
      cloud_intent: cloudIntent,
      user_intent: mapped?.user_intent || cloudIntent.replace(/^intent_/, ''),
      anim_group: simple?.response?.anim_group || null,
      emotion_event: simple?.response?.emotion_event || 'RespondToShortVoiceCommand',
      active_feature: simple?.response?.active_feature || null,
    };
  }
}
