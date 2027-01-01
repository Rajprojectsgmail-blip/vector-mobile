#!/usr/bin/env bash
# scripts/extract_vector_ota.sh
# One-command extractor to pull official Anki Vector .bnk/.wem audio banks and
# convert ALL clips (including the 51 Wwise ADPCM headers ffmpeg rejects) using
# vgmstream-cli when you supply an official Vector .ota file.
#
# Usage:
#   ./scripts/extract_vector_ota.sh /path/to/vector-2.0.1.6076.ota

set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <path-to-vector.ota>"
  exit 1
fi

OTA_FILE="$1"
WORK_DIR="/tmp/vector_ota_extract"
OUT_SFX="$(cd "$(dirname "$0")/.." && pwd)/assets/audio/sfx"

if [ ! -f "$OTA_FILE" ]; then
  echo "Error: OTA file not found: $OTA_FILE"
  exit 1
fi

mkdir -p "$WORK_DIR" "$OUT_SFX"

echo "[1/3] Checking tools..."
command -v ffmpeg >/dev/null 2>&1 || { echo "Install ffmpeg first (sudo apt-get install ffmpeg)"; exit 1; }
if command -v vgmstream-cli >/dev/null 2>&1; then
  DECODER="vgmstream-cli"
else
  echo "Note: vgmstream-cli not found; falling back to ffmpeg (may skip 51 ADPCM header quirks)."
  DECODER="ffmpeg"
fi

echo "[2/3] Extracting audio soundbanks from OTA ($OTA_FILE)..."
# Official Vector OTAs are tar/zip archives containing payload images;
# list/extract any .wem or .bnk files present.
tar -tf "$OTA_FILE" 2>/dev/null | grep -E '\.(wem|bnk)$' | head -n 40 || true
tar -xf "$OTA_FILE" -C "$WORK_DIR" --wildcards '*.wem' '*.bnk' 2>/dev/null || \
  unzip -o "$OTA_FILE" '*.wem' '*.bnk' -d "$WORK_DIR" 2>/dev/null || \
  echo "If this is an encrypted/ext4 OTA image, mount system.img and copy /anki/data/assets/cozmo_resources/sound/ into $WORK_DIR"

echo "[3/3] Converting extracted .wem clips to MP3 in $OUT_SFX using $DECODER..."
find "$WORK_DIR" -name '*.wem' | while read -r wem; do
  id="$(basename "$wem" .wem)"
  if [ "$DECODER" = "vgmstream-cli" ]; then
    tmp_wav="$WORK_DIR/${id}.wav"
    vgmstream-cli -o "$tmp_wav" "$wem" >/dev/null 2>&1 && \
      ffmpeg -y -loglevel error -i "$tmp_wav" -ac 1 -ar 32000 -c:a libmp3lame -q:a 6 "$OUT_SFX/${id}.mp3" && \
      rm -f "$tmp_wav" || true
  else
    ffmpeg -y -loglevel error -i "$wem" -ac 1 -ar 32000 -c:a libmp3lame -q:a 6 "$OUT_SFX/${id}.mp3" || true
  fi
done

echo "Done. Total MP3 files in $OUT_SFX: $(ls "$OUT_SFX"/*.mp3 2>/dev/null | wc -l)"
