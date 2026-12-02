"""AC-63: verify every QR artwork.

Run `node tests/e2e/qr-raster.cjs` first (rasterises the SVGs with Chromium), then:
    .venv/bin/python tests/qr-verify.py [expected_url]

Checks: every version decodes to the expected URL (PNG, rasterised SVGs, transparent
artwork on ivory/sage/white at two sizes); the 1200 px PNGs use an integer number of
pixels per module; the 4-module quiet zone is clear; any caption sits outside it.
"""
import glob
import os
import sys

import cv2
import numpy as np
import segno
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = sys.argv[1] if len(sys.argv) > 1 else 'https://ttds5h65zh-maker.github.io/DEXTER/'
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))


def decode(path, bg=None):
    im = Image.open(path)
    if im.mode == 'RGBA':
        base = Image.new('RGBA', im.size, bg or '#FFFFFF')
        base.alpha_composite(im)
        im = base
    arr = cv2.cvtColor(np.asarray(im.convert('RGB')), cv2.COLOR_RGB2BGR)
    found = set()
    for scale in (1.0, 0.75, 0.5):
        a = arr if scale == 1 else cv2.resize(arr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        for det in (cv2.QRCodeDetector(), cv2.QRCodeDetectorAruco()):
            text = det.detectAndDecode(a)[0]
            if text:
                found.add(text)
    return found


def geometry(path, bg):
    """Module pitch, quiet zone and caption position of a generated PNG."""
    im = Image.open(path)
    if im.mode == 'RGBA':
        base = Image.new('RGBA', im.size, bg)
        base.alpha_composite(im)
        im = base
    g = np.asarray(im.convert('L')).astype(int)
    modules = segno.make(URL, error='h', boost_error=False).symbol_size(scale=1, border=0)[0]
    dark = g < 110                                    # deep green modules (#2E4A3B ≈ 64 luma)
    # The code is the tallest band of dark rows (headline text above it is a separate,
    # much shorter band, at least the quiet zone away). Its exact edges come from the pixels.
    dark_rows = np.nonzero(dark.any(axis=1))[0]
    bands, start = [], dark_rows[0]
    for a, b in zip(dark_rows, dark_rows[1:]):
        if b - a > 40:                               # a blank gap wider than ~1.5 modules
            bands.append((start, a)); start = b
    bands.append((start, dark_rows[-1]))
    top, bottom = max(bands, key=lambda t: t[1] - t[0])
    cols = np.nonzero(dark[top:bottom + 1].any(axis=0))[0]
    left, right = cols.min(), cols.max()
    width = right - left + 1
    pitch = width / modules
    quiet = int(round(4 * pitch))
    clear = g[max(0, top - quiet):top, left:right + 1]
    below = g[bottom + 1:min(g.shape[0], bottom + 1 + quiet), left:right + 1]
    side_l = g[top:bottom + 1, max(0, left - quiet):left]
    side_r = g[top:bottom + 1, right + 1:right + 1 + quiet]
    zones = [z for z in (clear, below, side_l, side_r) if z.size]
    zone_clear = all((z > 200).mean() > 0.995 for z in zones)
    return {'modules': modules, 'pitch': pitch, 'integer': abs(pitch - round(pitch)) < 1e-6, 'zone_clear': zone_clear,
            'top': int(top), 'bottom': int(bottom), 'quiet_px': quiet}


# 1. Plain QR (ivory, URL caption below)
p = os.path.join(ROOT, 'qr', 'qr.png')
check('qr.png decodes to the canonical URL', URL in decode(p), str(decode(p)))
geo = geometry(p, '#F6F3EA')
check('qr.png integer pixels per module', geo['integer'], f"{geo['pitch']:.3f} px × {geo['modules']} modules")
check('qr.png 4-module quiet zone clear; caption outside it', geo['zone_clear'], f"quiet zone {geo['quiet_px']} px")

# 2. Slide QR (transparent; headline above, no link)
p = os.path.join(ROOT, 'qr', 'qr-slide.png')
for bg in ('#F6F3EA', '#DDE3D3', '#FFFFFF'):
    check(f'qr-slide.png decodes on {bg}', URL in decode(p, bg), str(decode(p, bg)))
geo = geometry(p, '#F6F3EA')
check('qr-slide.png integer pixels per module', geo['integer'], f"{geo['pitch']:.3f} px × {geo['modules']} modules")
check('qr-slide.png 4-module quiet zone clear; headline outside it', geo['zone_clear'], f"quiet zone {geo['quiet_px']} px")

# 3. Rasterised SVGs and the transparent PNG as a slide would show them
raster = sorted(glob.glob(os.path.join(ROOT, 'tests', 'output', 'qr-*.png')))
check('rasterised images present (run tests/e2e/qr-raster.cjs first)', len(raster) >= 14, f'{len(raster)} files')
for f in raster:
    got = decode(f)
    check(f'{os.path.basename(f)} decodes', URL in got, str(got))

failed = [r for r in results if not r[1]]
for name, ok, detail in results:
    print(f"{'PASS' if ok else 'FAIL'}  {name}{'  — ' + detail if detail else ''}")
print(f"{len(failed)} failed" if failed else 'all passed')
sys.exit(1 if failed else 0)
