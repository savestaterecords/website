#!/usr/bin/env zsh
# Pulls one SoundCloud track into an album as track <nn>.
# Artwork: one cover per album. The track's art becomes cover.jpg only if the
# album has no cover yet; otherwise it's ignored.
#   scripts/soundcloud-track.sh <track url> <artist> <album> <nn> [--replace]
# --replace moves an existing track <nn> to demo/_to_delete/replaced/ first.
set -euo pipefail

usage='usage: soundcloud-track.sh <track url> <artist> <album> <nn> [--replace]'
url=${1:?$usage} artist=${2:?$usage} album=${3:?$usage} nn=${4:?$usage}
replace=${5:-}
nn=$(printf '%02d' $((10#$nn)))

cfg=${DEMOS_HOME:-$HOME/.config/demos}/config.toml
root=$(sed -n 's/^library_root *= *"\(.*\)"/\1/p' "$cfg")
[[ -d $root ]] || { print -u2 "library_root '$root' (from $cfg) is not available"; exit 1; }
for c in yt-dlp ffmpeg; do command -v $c >/dev/null || brew install $c; done

dest="$root/$artist/${album//\//-}"
mkdir -p "$dest"
existing=("$dest"/$nn-*.wav(N))
if (( ${#existing} )); then
  if [[ $replace != --replace ]]; then
    print -u2 "track $nn already exists: ${existing[1]:t} (pass --replace)"; exit 1
  fi
  bin=${0:A:h:h}/_to_delete/replaced
  mkdir -p "$bin"
  mv "${existing[@]}" "$bin/"
  print "  moved   ${existing[1]:t} -> _to_delete/replaced/"
fi

tmp=$(mktemp -d)
yt-dlp "$url" --no-playlist -f 'download/bestaudio' -x --audio-format wav \
  --write-thumbnail --convert-thumbnails jpg \
  -o "$tmp/track.%(ext)s" -o "thumbnail:$tmp/art.%(ext)s" \
  --print-to-file '%(title)s' "$tmp/title.txt"
title=$(head -1 "$tmp/title.txt" | ${0:A:h}/clean-title.pl "$artist")
title=${title//\//-}
mv "$tmp/track.wav" "$dest/$nn-$title.wav"
print "  added   $nn-$title.wav"
if [[ -e "$tmp/art.jpg" && ! -e "$dest/cover.jpg" && ! -e "$dest/cover.png" ]]; then
  mv "$tmp/art.jpg" "$dest/cover.jpg"
  print "  added   cover.jpg (album had none)"
fi
rm -rf "$tmp"
