#!/usr/bin/env python3
"""Extract & convert all real Anki Vector Wwise .bnk/.wem audio assets to browser-ready .mp3.
Uses:
  - DIDX/DATA parser for embedded WEMs inside Victor_SFX.bnk & Victor_Alexa.bnk
  - ffmpeg directly for RIFF Microsoft ADPCM (0x2) & PCM (0x1)
  - ww2ogg + ffmpeg for Wwise Vorbis (0xffff)
Produces:
  - assets/audio/sfx/<id>.mp3
  - assets/audio/audio_manifest.json
"""
import concurrent.futures
import glob
import json
import os
import re
import struct
import subprocess
import tempfile

SRC_AUDIO = "/home/antigravity/vector-sources/victor-audio-assets/trunk/victor_robot/victor_linux"
SRC_META = "/home/antigravity/vector-sources/victor-audio-assets/trunk/metadata/Victor_Linux"
WW2OGG = "/home/antigravity/tools/ww2ogg/ww2ogg"
CODEBOOKS = "/home/antigravity/tools/ww2ogg/packed_codebooks_aoTuV_603.bin"

OUT_DIR = "/home/antigravity/vector-mobile/assets/audio"
OUT_SFX = os.path.join(OUT_DIR, "sfx")
TMP_WEM = "/tmp/vector_wems"

os.makedirs(OUT_SFX, exist_ok=True)
os.makedirs(TMP_WEM, exist_ok=True)

# 1. Load metadata mapping fileId -> ShortName
meta = json.load(open(os.path.join(SRC_META, "SoundbanksInfo.json")))
id_to_name = {}
for f in meta["SoundBanksInfo"].get("StreamedFiles", []):
    id_to_name[str(f["Id"])] = f.get("ShortName", "")

event_names = []
for b in meta["SoundBanksInfo"].get("SoundBanks", []):
    for f in b.get("IncludedMemoryFiles", []):
        id_to_name[str(f["Id"])] = f.get("ShortName", id_to_name.get(str(f["Id"]), ""))
    if b.get("ShortName") in ("Victor_SFX", "Victor_Alexa", "Victor_VO"):
        for ev in b.get("IncludedEvents", []):
            event_names.append({"id": str(ev["Id"]), "name": ev["Name"], "bank": b["ShortName"]})

# 2. Extract embedded WEMs from BNK files
bnk_extracted = 0
for bnk_name in ("Victor_SFX.bnk", "Victor_Alexa.bnk", "Victor_VO.bnk"):
    bnk_path = os.path.join(SRC_AUDIO, bnk_name)
    if not os.path.exists(bnk_path):
        continue
    raw = open(bnk_path, "rb").read()
    pos = 0
    didx = []
    data_off = None
    while pos + 8 <= len(raw):
        cid = raw[pos:pos+4]
        csz = struct.unpack("<I", raw[pos+4:pos+8])[0]
        if cid == b"DIDX":
            for i in range(0, csz, 12):
                fid, off, length = struct.unpack("<III", raw[pos+8+i:pos+8+i+12])
                didx.append((str(fid), off, length))
        elif cid == b"DATA":
            data_off = pos + 8
        pos += 8 + csz
    if data_off is not None:
        for fid, off, length in didx:
            out_wem = os.path.join(TMP_WEM, f"{fid}.wem")
            if not os.path.exists(out_wem) or os.path.getsize(out_wem) < length:
                with open(out_wem, "wb") as out:
                    out.write(raw[data_off + off : data_off + off + length])
                bnk_extracted += 1

# 3. Link/copy streamed WEMs from victor_linux/ (prefer larger full file over prefetch!)
streamed_copied = 0
for wem_path in glob.glob(os.path.join(SRC_AUDIO, "*.wem")):
    fid = os.path.splitext(os.path.basename(wem_path))[0]
    dst = os.path.join(TMP_WEM, f"{fid}.wem")
    if not os.path.exists(dst) or os.path.getsize(wem_path) > os.path.getsize(dst):
        if os.path.exists(dst):
            os.remove(dst)
        os.symlink(wem_path, dst)
        streamed_copied += 1

all_wems = sorted(glob.glob(os.path.join(TMP_WEM, "*.wem")))
print(f"Total unique WEMs gathered: {len(all_wems)} (bnk_extracted={bnk_extracted}, streamed_linked={streamed_copied})")

def detect_fmt(path):
    data = open(path, "rb").read(64)
    if data[:4] == b"RIFF":
        idx = data.find(b"fmt ")
        if idx != -1 and idx + 10 <= len(data):
            return struct.unpack("<H", data[idx+8:idx+10])[0]
    return -1

def convert_one(wem_path):
    fid = os.path.splitext(os.path.basename(wem_path))[0]
    mp3_path = os.path.join(OUT_SFX, f"{fid}.mp3")
    if os.path.exists(mp3_path) and os.path.getsize(mp3_path) > 100:
        return (fid, True, "cached", os.path.getsize(mp3_path))

    fmt = detect_fmt(wem_path)
    src_for_ffmpeg = wem_path
    temp_ogg = None
    try:
        if fmt == 0xffff:
            # Wwise Vorbis -> ww2ogg -> ogg -> mp3
            fd, temp_ogg = tempfile.mkstemp(suffix=".ogg", prefix=f"v_{fid}_")
            os.close(fd)
            r = subprocess.run(
                [WW2OGG, wem_path, "-o", temp_ogg, "--pcb", CODEBOOKS],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            if r.returncode != 0 or not os.path.exists(temp_ogg) or os.path.getsize(temp_ogg) < 64:
                return (fid, False, f"ww2ogg_fail_{hex(fmt)}", 0)
            src_for_ffmpeg = temp_ogg

        r2 = subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
             "-i", src_for_ffmpeg, "-ac", "1", "-ar", "32000",
             "-c:a", "libmp3lame", "-q:a", "6", mp3_path],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        if r2.returncode != 0 or not os.path.exists(mp3_path) or os.path.getsize(mp3_path) < 64:
            # Retry with forced s16le/wav hint if needed
            return (fid, False, f"ffmpeg_fail_{hex(fmt)}:{r2.stderr.decode()[:80].strip()}", 0)
        return (fid, True, hex(fmt), os.path.getsize(mp3_path))
    except Exception as e:
        return (fid, False, str(e)[:80], 0)
    finally:
        if temp_ogg and os.path.exists(temp_ogg):
            os.remove(temp_ogg)

ok = 0
fail = 0
failed_samples = []
manifest_files = {}

with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
    for fid, success, info, sz in ex.map(convert_one, all_wems):
        if success:
            ok += 1
            manifest_files[fid] = {
                "name": id_to_name.get(fid, f"{fid}.wav"),
                "url": f"./assets/audio/sfx/{fid}.mp3",
                "size": sz,
            }
        else:
            fail += 1
            if len(failed_samples) < 15:
                failed_samples.append((fid, id_to_name.get(fid, ""), info))

print(f"Converted OK: {ok}, Failed: {fail}")
if failed_samples:
    print("Failed samples:")
    for x in failed_samples:
        print(" ", x)

# 4. Build searchable name index for real Wwise sound events & behaviors
def norm_tokens(s):
    s = re.sub(r"^(Play__|Stop__)", "", s)
    s = re.sub(r"\.(wav|mp3|wem)$", "", s, flags=re.I)
    s = re.sub(r"_WM$", "", s, flags=re.I)
    s = re.sub(r"_\d+$", "", s)
    return s.lower()

# Group converted files by normalized stem prefix
by_stem = {}
for fid, info in manifest_files.items():
    base = os.path.basename(info["name"].replace("\\", "/"))
    stem = norm_tokens(base)
    by_stem.setdefault(stem, []).append(info["url"])

# Build category buckets directly from real Vector SFX filenames
def match_urls(pattern):
    rx = re.compile(pattern, re.I)
    urls = []
    for fid, info in manifest_files.items():
        if rx.search(info["name"]):
            urls.append(info["url"])
    return sorted(urls)

categories = {
    "wake": match_urls(r"Trigger_Word|Wake_Up|Listen_In|Attention|AVS.*Getin"),
    "curious": match_urls(r"Scrn_Curious|Head_Curious|Curious_"),
    "happy": match_urls(r"Scrn_Happy|Happy_Short|Happy_Long|Praise|Celebrate|Giggle"),
    "greeting": match_urls(r"Greeting|Hello|Recognize_Face|Eye_Contact|Happy_Short"),
    "pet_start": match_urls(r"Petting_Start|Purr|Petting.*In"),
    "pet_purr": match_urls(r"Purr|Petting.*Loop|Petting.*Bliss"),
    "angry": match_urls(r"Scrn_Angry|Frustrated|Annoyed|Grunt|Scrn_Sad"),
    "startle": match_urls(r"Cliff|Startle|Surprised|Scrn_Surprised|Gasp|Whoa"),
    "obstacle": match_urls(r"Obstacle|Bump|Bonk|Hit|Effort_Fail"),
    "dizzy": match_urls(r"Dizzy|Shaken|Shake|Spin|Squeak"),
    "determined": match_urls(r"Determined|Pounce|Cube|Lift_Pickup|Effort_Medium"),
    "idle": match_urls(r"Scrn_Neutral|Scrn_Blink|Idle|Head_Neutral"),
    "charger": match_urls(r"Charger|Dock|Power_Up|Battery"),
    "sleep_in": match_urls(r"Sleep.*In|Yawn|Go_To_Sleep|Power_Down"),
    "sleep_snore": match_urls(r"Snore|Sleep.*Loop"),
    "ack": match_urls(r"Ack|Confirm|Beep|Timer_Set|Yes"),
}

# Print category counts
print("Real SFX category counts:")
for k, v in categories.items():
    print(f"  {k}: {len(v)} real files")

# Map exact Wwise event names -> matching real MP3s
event_map = {}
for ev in event_names:
    stem = norm_tokens(ev["name"])
    # Exact or substring match against real filenames
    hits = by_stem.get(stem, [])
    if not hits:
        parts = [p for p in stem.split("__") if len(p) > 2]
        if parts:
            key = parts[-1]
            hits = [u for st, us in by_stem.items() if key in st for u in us][:12]
    if hits:
        event_map[ev["name"]] = sorted(set(hits))

out_manifest = {
    "totalConverted": ok,
    "totalFailed": fail,
    "categories": categories,
    "events": event_map,
    "files": manifest_files,
}

with open(os.path.join(OUT_DIR, "audio_manifest.json"), "w") as f:
    json.dump(out_manifest, f, separators=(",", ":"))

print(f"Mapped {len(event_map)} / {len(event_names)} Wwise event names to real MP3 files.")
