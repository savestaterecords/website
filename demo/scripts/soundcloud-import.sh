#!/usr/bin/env zsh
# Pulls a SoundCloud set into the demos library as one album, then you publish.
#   scripts/soundcloud-import.sh <set url> <artist> [album name]
# Album name defaults to the set's title. Existing files are never overwritten.
# Prefers each track's original upload (if downloads are enabled on it);
# otherwise takes SoundCloud's stream, which is already lossy.
set -euo pipefail

url=${1:?usage: soundcloud-import.sh <set url> <artist> [album]}
artist=${2:?usage: soundcloud-import.sh <set url> <artist> [album]}
album=${3:-}

cfg=${DEMOS_HOME:-$HOME/.config/demos}/config.toml
root=$(sed -n 's/^library_root *= *"\(.*\)"/\1/p' "$cfg")
[[ -d $root ]] || { print -u2 "library_root '$root' (from $cfg) is not available"; exit 1; }
for c in yt-dlp ffmpeg; do command -v $c >/dev/null || brew install $c; done

if [[ -z $album ]]; then
  album=$(yt-dlp --flat-playlist --print playlist_title -I 1 "$url" 2>/dev/null | head -1)
  [[ -n $album ]] || { print -u2 "couldn't read the set's title; pass an album name"; exit 1; }
fi
album=${album//\//-}
dest="$root/$artist/$album"
tmp=$(mktemp -d)
mkdir -p "$dest"
print "importing into $dest"

yt-dlp "$url" \
  -f 'download/bestaudio' -x --audio-format wav \
  --write-thumbnail --convert-thumbnails jpg \
  -o "$tmp/%(playlist_index)02d-%(title)s.%(ext)s" \
  -o "thumbnail:$tmp/art-%(playlist_index)02d.%(ext)s"

# "01-lllll - 01 - Song" -> "01-Song" (see clean-title.pl)
for f in "$tmp"/<->-*.wav(N); do
  base=${f:t:r}
  name="${base%%-*}-$(print -r -- "${base#*-}" | ${0:A:h}/clean-title.pl "$artist").wav"
  if [[ -e "$dest/$name" ]]; then print "  exists  $name"; else mv "$f" "$dest/$name"; print "  added   $name"; fi
done

# Set artwork = first track's artwork (SoundCloud's largest size is ~500px).
art=("$tmp"/art-*.jpg(N))
if [[ -n ${art[1]:-} && ! -e "$dest/cover.jpg" && ! -e "$dest/cover.png" ]]; then
  mv "${art[1]}" "$dest/cover.jpg"
  print "  added   cover.jpg"
fi
rm -rf "$tmp"

print "\nnext: demos -n   (then: demos)"
