#!/usr/bin/env python3
# FILE #933 · Builds logo SVGs · see docs/FILE-MAP.md
"""Generate CRDC logo SVGs from the CRDC Matra font outlines (no font needed to display)."""
import os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
font = TTFont(os.path.join(ROOT, 'assets/fonts/crdc-matra.ttf'))
gs, cmap, hmtx = font.getGlyphSet(), font.getBestCmap(), font['hmtx']

def text_path(text, x0=0, baseline=0, scale=1.0, tracking=0):
    pen = SVGPathPen(gs); x = x0
    for ch in text:
        name = cmap[ord(ch)]
        gs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, x, baseline)))
        x += (hmtx[name][0] + tracking) * scale
    return pen.getCommands(), x

def write(name, svg):
    with open(os.path.join(ROOT, 'assets/logo', name), 'w') as f: f.write(svg)

# The mark: matra (the line), a hanging wedge (the letter), bindu (the point).
MARK = ('<rect x="8" y="14" width="84" height="9"/>'
        '<path d="M38 23h24l-10 26h-4z"/>'
        '<path d="M50 58l9 12-9 12-9-12z"/>')

def mark_svg(fill):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="CRDC mark">'
            f'<g fill="{fill}">{MARK}</g></svg>')

word, w = text_path('CRDC', 0, 720)
W = int(w) + 10
def wordmark(fill):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -10 {W} 740" role="img" aria-label="CRDC">'
            f'<path fill="{fill}" d="{word}"/></svg>')

# Seal / lockup: framed wordmark with the bindu beneath — for documents, certificates and the opening screen
def seal(fill, bg='none'):
    s = 0.36; wpath, ww = text_path('CRDC', 0, 0, s)
    ox = (600 - ww) / 2
    wpath, _ = text_path('CRDC', ox, 330, s)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" role="img" aria-label="CRDC seal">'
            f'<rect width="600" height="600" fill="{bg}"/>'
            f'<g fill="none" stroke="{fill}"><rect x="30" y="30" width="540" height="540" stroke-width="6"/>'
            f'<rect x="52" y="52" width="496" height="496" stroke-width="2"/></g>'
            f'<g fill="{fill}"><path d="{wpath}"/><path d="M300 400l20 26-20 26-20-26z"/>'
            f'<rect x="200" y="132" width="200" height="8"/><path d="M290 140h20l-8 20h-4z"/></g></svg>')

for tone, c in (('gold', '#b89a5e'), ('ivory', '#efe8da'), ('midnight', '#101a36')):
    write(f'crdc-wordmark-{tone}.svg', wordmark(c))
    write(f'crdc-mark-{tone}.svg', mark_svg(c))
    write(f'crdc-seal-{tone}.svg', seal(c))
write('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="14" fill="#101a36"/><g fill="#c9ad74">' + MARK + '</g></svg>')
print('logo written, wordmark width', W)
