#!/usr/bin/env python3
# One-off (Dec 2026): marks demo names with a leading underscore and renames album folders
# to their titles, on the site (one `demos mv`) and in the outbox; then gives the outbox a
# folder for every album on the site and publishes.
# Dry run by default; --apply does it.
import json, os, re, shutil, subprocess, sys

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
# album folder -> new folder (the title shown on the site); .album.toml fields for the new folder
FOLDERS = {
    'XROSZ/Revenged Ten Times': ('_Revenged Ten Times', dict(release_order=2, year=2027,
                                 tracklist=['_Revenged Ten Times', '_BlackLiquor', 'Old Habits', 'Downfall'])),
    'XROSZ/Shklarp': ('_Shklarp', dict(release_order=3, year=2027,
                      tracklist=['_Shklarp', '_Panal Canama', 'Always', 'Death Comes'])),
    'XROSZ/Album 01': ('_Debut', dict(release_order=4, year=2028)),
    'XROSZ/Album 03': ('Deliverance', dict(release_order=5, year=2028)),
    'XROSZ/Album 02': ('_B-Sides', dict(release_order=6, year=2028)),
    'lllll/loops': ('_loops', dict(year=2028)),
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


def renamed(path):
    artist, album, file = path.split('/')
    m = NAME.match(file[:-4])
    prefix, title = (m.group(1), m.group(2)) if m else ('', file[:-4])
    new = rename(artist, album, title)
    return None if new is None or new == title else f'{artist}/{album}/{prefix}{new}{file[-4:]}', norm(title)


def ls():
    out = subprocess.run(['demos', 'ls'], capture_output=True, text=True, check=True).stdout.splitlines()
    return [p for p in out if p.count('/') == 2 and p.lower().endswith('.wav')]


site = ls()
moves, found = [], set()
for path in site:
    new, key = renamed(path)
    found.add((*path.split('/')[:2], key))
    if new:
        moves.append((path, new))
for (artist, album), names in LISTS.items():
    for n in names:
        if (artist, album, norm(n)) not in found:
            print(f'  ! not on the site (fine if it is a placeholder): {artist}/{album}: {n}')

# outbox files not on the site yet (new tracks) get the same rule, locally only
local_only = []
for dirpath, _, files in os.walk(ROOT):
    for f in files:
        rel = os.path.relpath(os.path.join(dirpath, f), ROOT)
        if f.lower().endswith('.wav') and rel.count('/') == 2 and rel not in site:
            new, _ = renamed(rel)
            if new:
                local_only.append((rel, new))

albums = sorted({p.rsplit('/', 1)[0] for p in site})
folders = dict(FOLDERS)
for a in albums:
    artist, album = a.split('/')
    if artist == 'XROSZ' and album.lower().startswith('panda') and not album.startswith('_'):
        folders[a] = ('_' + album, {})
folder_moves = [(a, f'{a.split("/")[0]}/{new}') for a, (new, _) in folders.items() if a in albums]

for a, b in moves:
    print(f'  {a}\n    -> {b}')
for a, b in local_only:
    print(f'  (outbox, new) {a}\n    -> {b}')
for a, b in folder_moves:
    print(f'  folder {a} -> {b}')
for a, (new, t) in folders.items():
    if t and a in albums:
        print(f'  {a.split("/")[0]}/{new}/.album.toml: ' + ', '.join(f'{k} = {json.dumps(v, ensure_ascii=False)}' for k, v in t.items()))
print(f'{len(moves)} track renames, {len(folder_moves)} folder renames')

if not APPLY:
    print('dry run; rerun with --apply')
    sys.exit()

if moves or folder_moves:
    subprocess.run(['demos', 'mv', *[p for m in moves + folder_moves for p in m]], check=True)
for a, b in moves + local_only:
    if os.path.exists(os.path.join(ROOT, a)):
        os.rename(os.path.join(ROOT, a), os.path.join(ROOT, b))
for a, b in folder_moves:
    src, dst = os.path.join(ROOT, a), os.path.join(ROOT, b)
    if not os.path.isdir(src):
        continue
    os.makedirs(dst, exist_ok=True)
    for f in os.listdir(src):
        if os.path.exists(os.path.join(dst, f)):
            sys.exit(f'both folders have {f}: {src} / {dst}')
        shutil.move(os.path.join(src, f), dst)
    os.rmdir(src)
for a, (new, t) in folders.items():
    if t and a in albums:
        d = os.path.join(ROOT, a.split('/')[0], new)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, '.album.toml'), 'w') as f:
            f.write(''.join(f'{k} = {json.dumps(v, ensure_ascii=False)}\n' for k, v in t.items()))
for a in sorted({p.rsplit('/', 1)[0] for p in ls()}):
    os.makedirs(os.path.join(ROOT, a), exist_ok=True)
os.chdir(ROOT)
subprocess.run(['demos'], check=True)
