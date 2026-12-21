#!/usr/bin/env python3
# FILE #1201 · Builds the self-hosted Indian PIN code directory (assets/data/pin/) · see docs/FILE-MAP.md
"""
Builds the PIN code lookup files used by address forms (js/address.js).

Source: India Post "All India Pincode Directory" (data.gov.in, Government Open Data
License – India), as packaged in the MIT-licensed `indiapins` Python package
(pins.json.bz2: one JSON object per post office, updated 21 February 2026).

    pip download --no-deps indiapins==1.1.0 && unzip indiapins-*.whl
    python3 tools/build_pins.py indiapins/pins.json.bz2

Writes
  assets/data/pin/NNN.json      post offices by the PIN's first three digits:
                                {"d": [districts], "s": [states],
                                 "p": {"560001": [[locality, type, district#, state#, lat, lng], ...]}}
                                type: H head office, S sub office, B branch office; lat/lng null when unknown
  assets/data/pin/geo/LA_LO.json  PINs by 1-degree square (for "nearest PIN code" from a map pin):
                                [[pin, lat, lng], ...]
  assets/data/pin/about.json    source, licence, date, counts
Coordinates outside India, or missing, are left out of the map files. A PIN code covers an area,
not a street address: the forms say so and let people correct every field.
"""
import bz2
import collections
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'assets' / 'data' / 'pin'
UPDATED = '2026-02-21'

SMALL = {'and', 'of', 'the'}
def title(s):
    s = re.sub(r'\s+', ' ', str(s or '').strip())
    if not s:
        return ''
    words = s.lower().split(' ')
    return ' '.join(w if (i and w in SMALL) else (w[:1].upper() + w[1:]) for i, w in enumerate(words))

SUFFIX = re.compile(r'\s*\b(B\.?\s?O|S\.?\s?O|H\.?\s?O|G\.?P\.?O)\.?\s*$', re.I)
def locality(name):
    n = re.sub(r'\s+', ' ', str(name or '').strip())
    base = SUFFIX.sub('', n).strip(' .-') or n
    return base if base != base.upper() else title(base)

def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None

def in_india(lat, lng):
    return lat is not None and lng is not None and 6.0 <= lat <= 37.6 and 68.0 <= lng <= 97.6

def main(src):
    rows = [json.loads(l) for l in bz2.open(src).read().decode('utf-8').splitlines() if l.strip()]
    # Fill a missing state/district from other offices with the same PIN, then from the postal circle.
    by_pin = collections.defaultdict(list)
    for r in rows:
        by_pin[str(r['Pincode'])].append(r)
    for pin, offices in by_pin.items():
        st = collections.Counter(o['State'] for o in offices if o.get('State'))
        di = collections.Counter(o['District'] for o in offices if o.get('District'))
        for o in offices:
            if not o.get('State'):
                o['State'] = st.most_common(1)[0][0] if st else re.sub(r'\s*Circle$', '', str(o.get('Circle') or ''), flags=re.I)
            if not o.get('District') and di:
                o['District'] = di.most_common(1)[0][0]

    shards = collections.defaultdict(lambda: {'d': [], 's': [], 'p': collections.defaultdict(list)})
    geo = collections.defaultdict(dict)
    kept = located = 0
    for pin, offices in sorted(by_pin.items()):
        if not re.fullmatch(r'[1-9]\d{5}', pin):
            continue
        sh = shards[pin[:3]]
        pts = []
        for o in sorted(offices, key=lambda o: ({'HO': 0, 'PO': 1, 'BO': 2}.get(o.get('BranchType'), 3), str(o.get('Name')))):
            d, s = title(o.get('District')), re.sub(r'^The ', '', title(o.get('State')))
            s = {'Chattisgarh': 'Chhattisgarh', 'Tamilnadu': 'Tamil Nadu', 'North Eastern': ''}.get(s, s)   # postal circle names
            if d not in sh['d']: sh['d'].append(d)
            if s not in sh['s']: sh['s'].append(s)
            lat, lng = num(o.get('Latitude')), num(o.get('Longitude'))
            ok = in_india(lat, lng)
            if ok:
                pts.append((lat, lng)); located += 1
            sh['p'][pin].append([locality(o.get('Name')), {'HO': 'H', 'PO': 'S', 'BO': 'B'}.get(o.get('BranchType'), 'B'),
                                 sh['d'].index(d), sh['s'].index(s), round(lat, 4) if ok else None, round(lng, 4) if ok else None])
            kept += 1
        for lat, lng in pts:   # every located office of the PIN marks it on the map
            cell = f'{int(lat // 1)}_{int(lng // 1)}'
            geo[cell].setdefault(pin, []).append([round(lat, 4), round(lng, 4)])

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'geo').mkdir(exist_ok=True)
    for old in list(OUT.glob('*.json')) + list((OUT / 'geo').glob('*.json')):
        old.unlink()
    for k, sh in shards.items():
        (OUT / f'{k}.json').write_text(json.dumps({'d': sh['d'], 's': sh['s'], 'p': sh['p']}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    for cell, pins in geo.items():
        out = [[int(p)] + pt for p, ps in sorted(pins.items()) for pt in ps]
        (OUT / 'geo' / f'{cell}.json').write_text(json.dumps(out, separators=(',', ':')), encoding='utf-8')
    about = {
        'source': 'India Post, All India Pincode Directory (data.gov.in)', 'licence': 'Government Open Data License – India',
        'via': 'indiapins 1.1.0 (MIT)', 'updated': UPDATED, 'pins': len([p for p in by_pin if re.fullmatch(r'[1-9]\d{5}', p)]),
        'offices': kept, 'located': located, 'shards': len(shards), 'cells': len(geo),
    }
    (OUT / 'about.json').write_text(json.dumps(about, ensure_ascii=False, indent=1), encoding='utf-8')
    print(json.dumps(about, ensure_ascii=False))

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'pins.json.bz2')
