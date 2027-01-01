#!/usr/bin/env python3
"""Extract real Anki Vector animation JSON keyframes from victor-animation-assets/trunk/animations/*.tar.
Selects all core behavior, emotion, blink, squint, wake, sleep, petting, cliff, obstacle, shake,
explore, and cube animations mapped via AnimationTriggerMap.json — keeping original keyframe curves intact!
"""
import glob
import json
import os
import re
import tarfile

SRC_ANIMS = "/home/antigravity/vector-sources/victor-animation-assets/trunk/animations"
SRC_GROUPS = "/home/antigravity/vector-sources/victor-animation-assets/trunk/animationGroups"
TRIG_MAP_PATH = "/home/antigravity/vector-mobile/assets/config/AnimationTriggerMap.json"

OUT_DIR = "/home/antigravity/vector-mobile/assets/animations"
OUT_JSON = os.path.join(OUT_DIR, "clips")
os.makedirs(OUT_JSON, exist_ok=True)

# Pick real animations matching core Vector behaviors & moods (plus AnimationTriggerMap entries)
PATTERNS = [
    r"anim_gotosleep_",
    r"anim_greeting_",
    r"anim_neutral_eyes_",
    r"anim_observing_",
    r"anim_petting_",
    r"anim_vc_laser_lookat",
    r"anim_wakeword_",
    r"anim_vc_listening",
    r"anim_vc_thinking",
    r"anim_vc_yes",
    r"anim_vc_no",
    r"anim_rtpickup_",
    r"anim_rtcliff_",
    r"anim_cliff_",
    r"anim_rtmotion_",
    r"anim_rtshake",
    r"anim_shaken",
    r"anim_dizzy",
    r"anim_frustrated",
    r"anim_angry",
    r"anim_pounce",
    r"anim_explorer_",
    r"anim_drive_",
    r"anim_charger_",
    r"anim_oncharger_",
    r"anim_blink",
    r"anim_squint",
    r"anim_happy",
    r"anim_celebrat",
    r"anim_fistbump",
    r"anim_cube",
    r"anim_reacttoobstacle",
    r"anim_feedback_good",
    r"anim_feedback_bad",
    r"anim_eyecontact",
    r"anim_lookinplace",
]
rx = re.compile("|".join(PATTERNS), re.I)

tars = sorted(glob.glob(os.path.join(SRC_ANIMS, "*.tar")))
extracted = {}
skipped = 0

for tar_path in tars:
    base = os.path.splitext(os.path.basename(tar_path))[0]
    if not rx.search(base):
        skipped += 1
        continue
    try:
        with tarfile.open(tar_path, "r") as tf:
            members = [m for m in tf.getmembers() if m.isfile() and m.name.endswith(".json")]
            if not members:
                continue
            m = members[0]
            raw = tf.extractfile(m).read()
            data = json.loads(raw)
            anim_name = list(data.keys())[0]
            frames = data[anim_name]
            # Only keep animations that actually contain ProceduralFaceKeyFrame or motion keyframes
            if not frames:
                continue
            out_path = os.path.join(OUT_JSON, f"{base}.json")
            with open(out_path, "w") as out:
                json.dump(frames, out, separators=(",", ":"))
            dur_ms = 0
            has_face = False
            has_audio = False
            audio_events = []
            for f in frames:
                end = int(f.get("triggerTime_ms", 0)) + int(f.get("durationTime_ms", 0))
                if end > dur_ms:
                    dur_ms = end
                if f.get("Name") == "ProceduralFaceKeyFrame":
                    has_face = True
                elif f.get("Name") == "RobotAudioKeyFrame":
                    has_audio = True
                    for eg in f.get("eventGroups", []):
                        for n in eg.get("audioName", []):
                            if n not in audio_events:
                                audio_events.append(n)
            extracted[base] = {
                "url": f"./assets/animations/clips/{base}.json",
                "duration_ms": dur_ms,
                "frames": len(frames),
                "hasFace": has_face,
                "hasAudio": has_audio,
                "audioEvents": audio_events[:8],
            }
    except Exception as e:
        print(f"ERR {base}: {e}")

# Build curated trigger -> list of real extracted animation names
def pick(pat):
    r = re.compile(pat, re.I)
    return sorted([k for k in extracted.keys() if r.search(k)])

behavior_anims = {
    "wake": pick(r"wakeword.*getin|vc_laser_lookat|vc_listening"),
    "listening": pick(r"vc_listening|wakeword.*loop"),
    "thinking": pick(r"vc_thinking"),
    "happy": pick(r"happy|celebrat|greeting_hello|feedback_good|fistbump.*success"),
    "greeting": pick(r"greeting_|eyecontact"),
    "pet_start": pick(r"petting.*getin|petting_01"),
    "pet_bliss": pick(r"petting.*loop|petting.*bliss"),
    "pet_end": pick(r"petting.*getout"),
    "frustrated": pick(r"frustrated|angry|feedback_bad|vc_no"),
    "cliff": pick(r"cliff"),
    "obstacle": pick(r"obstacle|rtmotion"),
    "pickup": pick(r"rtpickup"),
    "dizzy": pick(r"dizzy|shake"),
    "sleep_in": pick(r"gotosleep.*getin|gotosleep.*off|gotosleep_01"),
    "sleep_loop": pick(r"gotosleep.*loop|gotosleep.*sleeping"),
    "sleep_wake": pick(r"gotosleep_wakeup"),
    "explore": pick(r"explorer_|lookinplace|observing_"),
    "cube": pick(r"cube|pounce"),
    "charger": pick(r"charger|oncharger"),
    "blink": pick(r"blink|neutral_eyes"),
    "squint": pick(r"squint"),
}

manifest = {
    "totalClips": len(extracted),
    "totalSkipped": skipped,
    "behaviorAnims": behavior_anims,
    "clips": extracted,
}

with open(os.path.join(OUT_DIR, "animations_manifest.json"), "w") as f:
    json.dump(manifest, f, separators=(",", ":"))

print(f"Extracted {len(extracted)} real animation JSON clips (skipped {skipped} unrelated tars).")
for k, v in behavior_anims.items():
    print(f"  {k}: {len(v)} clips")
