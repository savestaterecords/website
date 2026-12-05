#!/usr/bin/env python3
# Marks demo names with a leading underscore, on the site (one `demos mv`) and in the outbox.
# Dry run by default; --apply moves, renames outbox copies, writes .album.toml files, publishes.
import json, os, re, subprocess, sys

ROOT = os.environ.get('ROOT', '/mnt/k/Demos_Export')
APPLY = '--apply' in sys.argv

LISTS = {
    ('XROSZ', 'Revenged Ten Times'): ['Revenged Ten Times', 'Black Liquor'],
    ('XROSZ', 'Shklarp'): ['Shklarp', 'Panal Canama'],
    ('XROSZ', 'Album 01'): ['Sexual Toolbox', 'Chuggarhea', 'Revenged Ten Times', 'Shklarp', 'Evaporated Ass',
                            'Crumplesorth', 'H', 'Hindu Jesus', 'White Widow', 'Slitherspoon'],
    ('XROSZ', 'Album 02'): ['Panal Canama', 'Scoopop', 'Black Liquor', 'Whiteboarders', 'Reverie_ftGrex',
                            'SpeakerSong', 'Djenting on the Chug'],
}
TAGS = re.compile(r'\[[^\]]*\]|\([^)]*\)')
NAME = re.compile(r'^(v?\d{1,4}(?:\s*[-.]\s*|_|\s+))(.*)$', re.I)


def norm(s):
    return re.sub(r'[^0-9a-z]', '', TAGS.sub('', s).lower())


def all_demo(artist, album):
    return (artist, album) == ('lllll', 'loops') or (artist == 'XROSZ' and album.lower().startswith('panda'))


def rename(artist, album, title):
    bare = TAGS.sub(' ', title).strip()
    if bare.startswith('_'):
        return None
    if artist == 'lllll' and album != 'loops' and re.match(r'l05\b', bare):
        return re.sub(r'^((?:\s*(?:\[[^\]]*\]|\([^)]*\)))*\s*)l05[\s\-–_.:]*', r'\1', title)
    if artist == 'lllll' and re.match(r'l\d\d', bare):
        return '_' + title
    if all_demo(artist, album) or norm(title) in {norm(n) for n in LISTS.get((artist, album), [])}:
        return '_' + title
    return None


paths = subprocess.run(['demos', 'ls'], capture_output=True, text=True, check=True).stdout.splitlines()
moves, found, albums = [], set(), {}
for path in paths:
    parts = path.split('/')
    if len(parts) != 3 or not path.lower().endswith('.wav'):
        continue
    artist, album, file = parts
    albums.setdefault((artist, album), None)
    stem = file[:-4]
    m = NAME.match(stem)
    prefix, title = (m.group(1), m.group(2)) if m else ('', stem)
    found.add((artist, album, norm(title)))
    new = rename(artist, album, title)
    if new is not None and new != title:
        moves.append((path, f'{artist}/{album}/{prefix}{new}{file[-4:]}'))

for (artist, album), names in LISTS.items():
    for n in names:
        if (artist, album, norm(n)) not in found:
            print(f'  ! not on the site: {artist}/{album}: {n}')

panda = [al for (ar, al) in albums if ar == 'XROSZ' and al.lower().startswith('panda')]
TOMLS = {
    'XROSZ/Revenged Ten Times': dict(title='_Revenged Ten Times', release_order=2, year=2027,
                                     tracklist=['_Revenged Ten Times', '_BlackLiquor', 'Old Habits', 'Downfall']),
    'XROSZ/Shklarp': dict(title='_Shklarp', release_order=3, year=2027,
                          tracklist=['_Shklarp', '_Panal Canama', 'Always', 'Death Comes']),
    'XROSZ/Album 01': dict(title='_Debut', release_order=4, year=2028),
    'XROSZ/Album 03': dict(title='Deliverance', release_order=5, year=2028),
    'XROSZ/Album 02': dict(title='_B-Sides', release_order=6, year=2028),
    'lllll/loops': dict(title='_loops', year=2028),
    **{f'XROSZ/{p}': dict(title='_' + p) for p in panda},
}

for a, b in moves:
    print(f'  {a}\n    -> {b}')
print(f'{len(moves)} renames')
for d, t in TOMLS.items():
    print(f'  {d}/.album.toml: ' + ', '.join(f'{k} = {json.dumps(v, ensure_ascii=False)}' for k, v in t.items()))

if not APPLY:
    print('dry run; rerun with --apply')
    sys.exit()

if moves:
    subprocess.run(['demos', 'mv', *[p for m in moves for p in m]], check=True)
for a, b in moves:
    if os.path.exists(os.path.join(ROOT, a)):
        os.rename(os.path.join(ROOT, a), os.path.join(ROOT, b))
        print(f'  outbox: {b}')
for d, t in TOMLS.items():
    os.makedirs(os.path.join(ROOT, d), exist_ok=True)
    with open(os.path.join(ROOT, d, '.album.toml'), 'w') as f:
        f.write(''.join(f'{k} = {json.dumps(v, ensure_ascii=False)}\n' for k, v in t.items()))
os.chdir(ROOT)
subprocess.run(['demos'], check=True)
