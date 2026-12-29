#!/usr/bin/env bash
# 生成主题包封面（9:16 竖幅）。用法：bash design/tools/gen-themes.sh
set -u
cd "$(dirname "$0")/../.." || exit 1
LOG="design/themes/gen.log"; mkdir -p design/themes; : > "$LOG"
SAFE="Original character design, not based on any existing anime, game or franchise. No text, no letters, no watermark, no logo."
gen(){ local n="$1" a="$2" p="$3"; local path; path=$(alma image generate --aspect "$a" "$p" 2>>"$LOG" | tail -1); if [ -f "$path" ]; then mv "$path" "design/themes/$n"; echo "OK   $n" | tee -a "$LOG"; else echo "FAIL $n" | tee -a "$LOG"; fi; }
gen shinkai/cover.png 9:16 "Light novel cover illustration without text, tall portrait: a quiet seaside railway station at night, deep teal and green-black sea with faint bioluminescent waves, an original small cat-eared spirit girl with fluffy dark hair and a tiny star hairpin in an oversized coat standing on the platform, a train with warm lit windows arriving through mist, soft-painted anime style with cinematic lighting, character in the lower third, lots of sky and sea. $SAFE" &
gen yukiyo/cover.png 9:16 "Light novel cover illustration without text, tall portrait: a small rural railway station on a snowy night, snowflakes lit by a single platform lamp, an original small cat-eared spirit girl with fluffy dark hair and a star hairpin wearing a long knitted scarf, a train with warm lit windows, dark slate sky with a few stars, soft-painted anime style, calm and quiet, character in the lower third. $SAFE" &
wait; echo DONE | tee -a "$LOG"
