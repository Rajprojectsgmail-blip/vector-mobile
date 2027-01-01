#!/usr/bin/env python3
"""Index all real Vector PNG sprites (independentSprites + spriteSequences)
under assets/sprites/ into assets/sprites/sprites_manifest.json.
"""
import json
import os

SPRITES_DIR = "/home/antigravity/vector-mobile/assets/sprites"
independent = {}
sequences = {}

ind_root = os.path.join(SPRITES_DIR, "independentSprites")
if os.path.isdir(ind_root):
    for root, _, files in os.walk(ind_root):
        for fn in sorted(files):
            if fn.endswith(".png"):
                name = os.path.splitext(fn)[0]
                rel = os.path.relpath(os.path.join(root, fn), "/home/antigravity/vector-mobile")
                independent[name] = "./" + rel.replace(os.sep, "/")

seq_root = os.path.join(SPRITES_DIR, "spriteSequences")
if os.path.isdir(seq_root):
    for seq_name in sorted(os.listdir(seq_root)):
        seq_dir = os.path.join(seq_root, seq_name)
        if not os.path.isdir(seq_dir):
            continue
        frames = [
            "./assets/sprites/spriteSequences/" + seq_name + "/" + fn
            for fn in sorted(os.listdir(seq_dir))
            if fn.endswith(".png")
        ]
        if frames:
            sequences[seq_name] = frames

manifest = {
    "independentCount": len(independent),
    "sequenceCount": len(sequences),
    "independent": independent,
    "sequences": sequences,
}
with open(os.path.join(SPRITES_DIR, "sprites_manifest.json"), "w") as f:
    json.dump(manifest, f, separators=(",", ":"))

print(f"Built sprites_manifest.json: {len(independent)} independent sprites, {len(sequences)} sprite sequences")
