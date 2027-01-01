#!/usr/bin/env python3
"""Bundle ALL real kercre123/victor JSON configs (stripping C++ // comments cleanly)
into assets/config/vector_engine_bundle.json so the browser loads the complete
302-file victorBehaviorTree + mood_config + 11 emotionevents + features + user_intent_map
+ AnimationTriggerMap + vision_config + illuminationClassifier in a single fetch.
"""
import glob
import json
import os
import re

CFG_DIR = "/home/antigravity/vector-mobile/assets/config"

def strip_comments(text):
    # Remove /* ... */ and // ... outside strings cleanly
    pattern = re.compile(
        r'("([^"\\]|\\.)*")|(/\*[\s\S]*?\*/)|(//[^\r\n]*)',
        re.MULTILINE
    )
    def repl(m):
        if m.group(1) is not None:
            return m.group(1)
        return ""
    cleaned = pattern.sub(repl, text)
    # Remove trailing commas before } or ] that Anki sometimes leaves in commented JSON
    cleaned = re.sub(r",(\s*[}\]])", r"\1", cleaned)
    return cleaned

def load_json(path):
    txt = open(path, encoding="utf-8", errors="ignore").read()
    return json.loads(strip_comments(txt))

behaviors = {}
anon_count = 0
vbt_dir = os.path.join(CFG_DIR, "behaviors", "victorBehaviorTree")
for fn in sorted(glob.glob(os.path.join(vbt_dir, "**", "*.json"), recursive=True)):
    try:
        d = load_json(fn)
    except Exception as e:
        print("WARN parse failed:", fn, e)
        continue
    bid = d.get("behaviorID")
    if bid:
        behaviors[bid] = d
    for ab in d.get("anonymousBehaviors", []):
        aname = ab.get("behaviorName")
        if aname:
            behaviors[aname] = ab
            anon_count += 1

# Features map
features_raw = load_json(os.path.join(CFG_DIR, "features.json"))
features = {x["feature"]: bool(x["enabled"]) for x in features_raw if "feature" in x}

# Emotion events across all 11 files
emotion_events = {}
for fn in sorted(glob.glob(os.path.join(CFG_DIR, "emotionevents", "*.json"))):
    d = load_json(fn)
    for ev in d.get("emotionEvents", []):
        emotion_events[ev["name"]] = {
            "affectors": ev.get("emotionAffectors", []),
            "repetitionPenalty": ev.get("repetitionPenalty", {}).get("nodes"),
        }

# AnimationTriggerMap
trig_raw = load_json(os.path.join(CFG_DIR, "AnimationTriggerMap.json"))
pairs = trig_raw if isinstance(trig_raw, list) else trig_raw.get("Pairs", [])
anim_trigger_map = {p["CladEvent"]: p["AnimName"] for p in pairs if "CladEvent" in p}

bundle = {
    "behaviors": behaviors,
    "features": features,
    "moodConfig": load_json(os.path.join(CFG_DIR, "mood_config.json")),
    "eyeColors": load_json(os.path.join(CFG_DIR, "eye_color_config.json")),
    "userIntentMap": load_json(os.path.join(CFG_DIR, "user_intent_map.json")),
    "emotionEvents": emotion_events,
    "animationTriggerMap": anim_trigger_map,
    "visionConfig": load_json(os.path.join(CFG_DIR, "vision_config.json")),
    "illuminationClassifier": load_json(os.path.join(CFG_DIR, "vision", "illuminationClassifier", "illuminationClassifier.json")),
}

out_path = os.path.join(CFG_DIR, "vector_engine_bundle.json")
with open(out_path, "w") as f:
    json.dump(bundle, f, separators=(",", ":"))

print(f"Built vector_engine_bundle.json: {len(behaviors)} behavior IDs (incl {anon_count} anonymous), {len(features)} features, {len(emotion_events)} emotion events, {len(anim_trigger_map)} anim triggers")
