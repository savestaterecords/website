#!/usr/bin/env zsh
# Generates a placeholder demos library (sine-tone WAVs + generated covers)
# following the spec's layout. Never overwrites existing files.
#   scripts/sample-library.sh [target-dir]   (default: demo/temp)
set -euo pipefail

here=${0:A:h}
root=${1:-$here/../temp}
mkdir -p "$root"

tone() { # path seconds freq
  [[ -e "$1" ]] && return
  mkdir -p "${1:h}"
  ffmpeg -nostdin -loglevel error -f lavfi -i "sine=frequency=$3:duration=$2" -ar 44100 -ac 2 "$1"
}

cover() { # path color
  [[ -e "$1" ]] && return
  mkdir -p "${1:h}"
  ffmpeg -nostdin -loglevel error -f lavfi -i "color=c=$2:s=600x600,format=rgb24" \
    -vf "drawgrid=w=75:h=75:t=1:c=white@0.15" -frames:v 1 "$1"
}

write_once() { # path contents
  [[ -e "$1" ]] || print -r -- "$2" > "$1"
}

a="$root/lllll/Album One"
tone "$a/01-Intro.wav" 8 220
tone "$a/02-Song.wav" 14 262
tone "$a/03-Another Song.wav" 11 294
tone "$a/Unnumbered Sketch.wav" 6 330
cover "$a/cover.jpg" 0x3a2a4a
write_once "$a/.album.toml" 'title = "Working Album Title"
release_order = 2
year = 2027'
tone "$root/lllll/misc/Demo.wav" 9 349

a="$root/reset memory/Album Two"
tone "$a/01-Track.wav" 12 392
tone "$a/02-Track.wav" 10 440
cover "$a/cover.png" 0x1f3a3a
tone "$root/reset memory/misc/Unreleased.wav" 7 494

tone "$root/XROSZ/Album Three/01-Demo.wav" 13 523
tone "$root/misc/Untitled.wav" 5 587

# Things the scanner must ignore
mkdir -p "$root/lllll/Album One/stems"
tone "$root/lllll/Album One/stems/01-Intro-drums.wav" 2 110
write_once "$root/lllll/Album One/session.txt" 'not audio'

print "sample library at ${root:A}"
