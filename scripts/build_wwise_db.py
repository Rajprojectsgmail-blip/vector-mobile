#!/usr/bin/env python3
"""Parse real Wwise v128 binary HIRC chunks from Victor_SFX.bnk, Victor_Alexa.bnk, Victor_VO.bnk,
and Init.bnk + Victor_*.txt metadata + audioBehaviorSceneEvents.json into:
  assets/audio/wwise_engine_db.json

Resolves the exact Event -> Action -> SwitchCntr / RanSeqCntr / ActorMixer -> Sound -> .mp3 graph.
"""
import json
import os
import re
import struct

BNK_DIR = "/home/antigravity/vector-sources/victor-audio-assets/trunk/victor_robot/victor_linux"
META_DIR = "/home/antigravity/vector-sources/victor-audio-assets/trunk/metadata/Victor_Linux"
OUT_DIR = "/home/antigravity/vector-mobile/assets/audio"

mp3_files = json.load(open(os.path.join(OUT_DIR, "audio_manifest.json")))["files"]
valid_ids = set(mp3_files.keys())

# 1. Parse all Switch Groups, Switches, State Groups, States, Events from Victor_*.txt
ww_names = {}
events_meta = {}
switch_groups = {}
switch_to_group = {}
state_groups = {}

for fn in ("Victor_SFX.txt", "Victor_Alexa.txt", "Victor_VO.txt", "Init.txt"):
    p = os.path.join(META_DIR, fn)
    if not os.path.exists(p):
        continue
    section = ""
    for line in open(p, encoding="utf-8", errors="ignore").read().splitlines():
        cols = line.split("\t")
        if cols and cols[0].strip():
            section = cols[0].strip()
        if len(cols) >= 3 and cols[1].strip().isdigit():
            uid = int(cols[1].strip())
            name = cols[2].strip()
            ww_names[uid] = name
            if section == "Event":
                events_meta[uid] = name
            elif section == "Switch Group":
                switch_groups[uid] = {"name": name, "switches": {}}
            elif section == "Switch" and len(cols) >= 4:
                grp_name = cols[3].strip()
                switch_to_group[uid] = (name, grp_name)
                for gid, g in switch_groups.items():
                    if g["name"] == grp_name:
                        g["switches"][uid] = name
            elif section == "State Group":
                state_groups[uid] = {"name": name, "states": {}}
            elif section == "State" and len(cols) >= 4:
                grp_name = cols[3].strip()
                for gid, g in state_groups.items():
                    if g["name"] == grp_name:
                        g["states"][uid] = name

# 2. Parse ALL HIRC binary objects across all .bnk files
objs = {}
for bnk in ("Victor_SFX.bnk", "Victor_Alexa.bnk", "Victor_VO.bnk", "Init.bnk"):
    p = os.path.join(BNK_DIR, bnk)
    if not os.path.exists(p):
        continue
    raw = open(p, "rb").read()
    pos = 0
    while pos + 8 <= len(raw):
        cid = raw[pos:pos+4]
        csz = struct.unpack("<I", raw[pos+4:pos+8])[0]
        if cid == b"HIRC":
            h = raw[pos+8:pos+8+csz]
            n = struct.unpack("<I", h[:4])[0]
            off = 4
            for _ in range(n):
                t = h[off]
                sz = struct.unpack("<I", h[off+1:off+5])[0]
                oid = struct.unpack("<I", h[off+5:off+9])[0]
                objs[oid] = (t, h[off+9:off+5+sz])
                off += 5 + sz
        pos += 8 + csz

# 3. Resolve Wwise node tree recursively preserving SwitchCntr switch branches
def resolve_node(oid, visited=None):
    if visited is None:
        visited = set()
    if oid in visited or oid not in objs:
        return None
    visited = visited | {oid}
    t, b = objs[oid]

    if t == 2:  # Sound
        src_id = str(struct.unpack("<I", b[5:9])[0])
        if src_id in valid_ids:
            return {"type": "sound", "url": mp3_files[src_id]["url"], "id": src_id}
        return None

    if t == 6:  # SwitchCntr
        # Extract SwitchGroup & SwitchID -> ChildContainer pairs directly from HIRC bytes
        switch_group_name = None
        default_switch_name = None
        if len(b) >= 35:
            sg_id = struct.unpack("<I", b[27:31])[0]
            ds_id = struct.unpack("<I", b[31:35])[0]
            if sg_id in switch_groups:
                switch_group_name = switch_groups[sg_id]["name"]
            elif sg_id in state_groups:
                switch_group_name = state_groups[sg_id]["name"]
            if ds_id in ww_names:
                default_switch_name = ww_names[ds_id]

        # Collect child container IDs appearing before/within switch table
        direct_parent = struct.unpack("<I", b[7:11])[0] if len(b) >= 11 else 0
        # Find switch->child pairs: in Wwise 128 SwitchCntr, switchList items are (switchID, numItems, itemIDs...)
        branches = {}
        fallback_urls = []
        # Pair every SwitchID / StateID found in b[36:] with the following child container OID
        i = 35
        while i + 8 <= len(b):
            sw_cand = struct.unpack("<I", b[i:i+4])[0]
            if sw_cand in ww_names and sw_cand != oid:
                sw_name = ww_names[sw_cand]
                # Look ahead up to 16 bytes for child OIDs
                for j in range(i + 4, min(len(b) - 3, i + 20), 4):
                    ch_cand = struct.unpack("<I", b[j:j+4])[0]
                    if ch_cand in objs and objs[ch_cand][0] in (2, 5, 6, 7) and ch_cand != direct_parent:
                        sub = resolve_node(ch_cand, visited)
                        if sub:
                            urls = flatten_urls(sub)
                            if urls:
                                branches.setdefault(sw_name, []).extend(urls)
            i += 1

        # Also collect all reachable child containers for fallback
        for k in range(11, len(b) - 3):
            ch = struct.unpack("<I", b[k:k+4])[0]
            if ch in objs and objs[ch][0] in (2, 5, 6, 7) and ch != direct_parent:
                sub = resolve_node(ch, visited)
                if sub:
                    fallback_urls.extend(flatten_urls(sub))

        branches = {k: sorted(set(v)) for k, v in branches.items() if v}
        fallback_urls = sorted(set(fallback_urls))
        if not branches and not fallback_urls:
            return None
        return {
            "type": "switch",
            "group": switch_group_name,
            "default": default_switch_name,
            "branches": branches,
            "urls": fallback_urls,
        }

    # RanSeqCntr (5) or ActorMixer (7)
    direct_parent = struct.unpack("<I", b[7:11])[0] if len(b) >= 11 else 0
    urls = []
    for k in range(11, len(b) - 3):
        ch = struct.unpack("<I", b[k:k+4])[0]
        if ch in objs and objs[ch][0] in (2, 5, 6, 7) and ch != direct_parent:
            sub = resolve_node(ch, visited)
            if sub:
                urls.extend(flatten_urls(sub))
    urls = sorted(set(urls))
    if not urls:
        return None
    return {"type": "container", "urls": urls}

def flatten_urls(node):
    if not node:
        return []
    if node["type"] == "sound":
        return [node["url"]]
    if node["type"] in ("container", "switch"):
        return node.get("urls", [])
    return []

# 4. Resolve all Events
events_db = {}
stop_events = {}
for eid, ename in events_meta.items():
    if eid not in objs:
        continue
    t, b = objs[eid]
    if t != 4:
        continue
    cnt = b[0]
    play_nodes = []
    stop_targets = []
    for k in range(cnt):
        if 1 + 4 * k + 4 > len(b):
            break
        aid = struct.unpack("<I", b[1 + 4*k : 5 + 4*k])[0]
        if aid not in objs or objs[aid][0] != 3:
            continue
        _, ab = objs[aid]
        atype = struct.unpack("<H", ab[0:2])[0]
        tgt = struct.unpack("<I", ab[2:6])[0]
        if atype == 0x403:  # Play
            node = resolve_node(tgt)
            if node:
                play_nodes.append(node)
        elif atype in (0x103, 0x102):  # Stop
            stop_targets.append(tgt)
    if play_nodes:
        # Merge into compact entry
        if len(play_nodes) == 1 and play_nodes[0]["type"] == "switch":
            events_db[ename] = play_nodes[0]
        else:
            all_urls = []
            branches = {}
            group = None
            default_sw = None
            for pn in play_nodes:
                all_urls.extend(flatten_urls(pn))
                if pn["type"] == "switch":
                    group = group or pn.get("group")
                    default_sw = default_sw or pn.get("default")
                    for bk, bv in pn.get("branches", {}).items():
                        branches.setdefault(bk, []).extend(bv)
            if branches:
                events_db[ename] = {
                    "type": "switch",
                    "group": group,
                    "default": default_sw,
                    "branches": {k: sorted(set(v)) for k, v in branches.items()},
                    "urls": sorted(set(all_urls)),
                }
            else:
                events_db[ename] = {"type": "container", "urls": sorted(set(all_urls))}
    elif stop_targets or ename.startswith("Stop__"):
        stop_events[ename] = stop_targets

# Load audioBehaviorSceneEvents.json
scene_path = os.path.join(OUT_DIR, "audioBehaviorSceneEvents.json")
scene_events = json.load(open(scene_path)) if os.path.exists(scene_path) else []

db = {
    "source": "kercre123/victor-audio-assets HIRC (Victor_SFX.bnk, Victor_Alexa.bnk, Victor_VO.bnk)",
    "totalPlayableEvents": len(events_db),
    "totalStopEvents": len(stop_events),
    "totalAudioFiles": len(mp3_files),
    "switchGroups": {g["name"]: list(g["switches"].values()) for g in switch_groups.values()},
    "stateGroups": {g["name"]: list(g["states"].values()) for g in state_groups.values()},
    "events": events_db,
    "eventsLower": {k.lower(): k for k in events_db.keys()},
    "stopEvents": list(stop_events.keys()),
    "stopEventsLower": [k.lower() for k in stop_events.keys()],
    "sceneEvents": scene_events,
}

with open(os.path.join(OUT_DIR, "wwise_engine_db.json"), "w") as f:
    json.dump(db, f, separators=(",", ":"))

print(f"Built wwise_engine_db.json: {len(events_db)} playable HIRC events, {len(stop_events)} stop events, {len(mp3_files)} MP3s")
switch_ev_cnt = sum(1 for v in events_db.values() if v["type"] == "switch")
print(f"  Switch-aware events (e.g. Robot_Vic_Stim_Switch): {switch_ev_cnt}")
