#!/usr/bin/env python3
"""One-off: download merchant favicons once and turn them into public/img/merchants/<key>.png.

The app never fetches logos at run time (vault data is encrypted in the browser; no outside requests),
so this runs on a developer machine only. Run with an isolated interpreter:

    python3 -I scripts/fetch-merchant-logos.py <raw-dir> [--only key,key] [--skip key,key]

<raw-dir> keeps the downloaded bytes (untrusted data: nothing is executed from there).
Then `node scripts/build-merchant-logos.js` regenerates public/js/lib/merchant-logos.js.
"""
import hashlib
import io
import json
import re
import urllib.parse
import os
import subprocess
import sys
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'img', 'merchants')
UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
FAVICON = ('https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON'
           '&fallback_opts=TYPE,SIZE,URL&url=https://{d}&size=128')
SIZE = 64
MIN_SIDE = 32

# Looked at by eye on the contact sheet (05.12). Keys with no logo: the site serves its new owner's
# mark (Rogers for Shaw, Canadian Tire for Hudson's Bay, Staples for Toys R Us), or every source gave
# an icon nobody would recognise (Simplii dots, Simons leaf, Kroger cart, Starlink rings).
REJECT = {'shaw', 'hudsonsbay', 'toysrus', 'simplii', 'simons', 'kroger', 'starlink'}
# Pictures (sha256 prefix) that are not the merchant's brand mark: a sub-brand (PC Express on the
# Loblaw sites), a rewards programme (Journie on Pioneer/Ultramar), a placeholder, another company
# on a look-alike domain, or an icon nobody would recognise as the brand.
REJECT_SHA = {
    '415cbd191796', '2aa43ec059b5', '9b3312ca1063', '35f9cec923e3', 'dca5464cf1ad', '2b7ba7301a5b',
    '299dbb5ad88d', '31dd885b288e', 'e49fc5c563ad', '4562598b5658', '567f38312ae6', '2e74b7863ebd',
    'a42b2b63f59a', '575059cfa708', '52eb91ac1531', 'a43edd31d004', 'fe62d5c479bf', 'dc862f96aeb3',
}

# Sites that give Google only a 16 px favicon (or none) and block plain requests: their official app's
# icon from the Apple App Store search API instead — (store country, search term, seller name fragment).
# Only an app published by the merchant itself counts.
APPSTORE = {
    'timhortons': ('ca', 'Tim Hortons', 'Tim Hortons'),
    'shoppers': ('ca', 'Shoppers Drug Mart', 'Loblaw'),
    'subway': ('us', 'Subway', 'Doctors Associates'),
    'verizon': ('us', 'My Verizon', 'Verizon'),
    'vodafone': ('gb', 'My Vodafone', 'Vodafone Ltd'),
    'sobeys': ('ca', 'Sobeys', 'Sobeys'),
    'telus': ('ca', 'My TELUS', 'TELUS'),
    'gap': ('us', 'Gap', 'Gap Inc'),
    'petsmart': ('ca', 'PetSmart', 'PetSmart'),
    'sainsburys': ('gb', "Sainsbury's", 'Sainsburys'),
    'rossmann': ('de', 'Rossmann', 'Rossmann'),
    'viarail': ('ca', 'VIA Rail', 'VIA Rail'),
    'hydroottawa': ('ca', 'Hydro Ottawa', 'Hydro Ottawa'),
    'torontohydro': ('ca', 'Toronto Hydro', 'TORONTO HYDRO'),
    'enbridge': ('ca', 'Enbridge Gas', 'Enbridge'),
    'cogeco': ('ca', 'Cogeco', 'Cogeco Connexion'),
    'eastlink': ('ca', 'Eastlink', 'Bragg'),
    'kroger': ('us', 'Kroger', 'Kroger'),
    'indigo': ('ca', 'Indigo', 'Indigo Books'),
    'simons': ('ca', 'Simons', 'Maison Simons'),
    'freshco': ('ca', 'FreshCo', 'Sobeys'),
    'starlink': ('us', 'Starlink', 'Space Exploration'),
    'luckymobile': ('ca', 'Lucky Mobile', 'Bell Mobility'),
    'foodbasics': ('ca', 'Food Basics', 'Metro Richelieu'),
    'wholefoods': ('us', 'Whole Foods Market', 'Whole Foods'),
    'hydroone': ('ca', 'Hydro One', 'Hydro One'),
    'intact': ('ca', 'Intact Insurance', 'Intact Insurance'),
    'simplii': ('ca', 'Simplii Financial', 'Canadian Imperial'),
    'secondcup': ('ca', 'Second Cup', 'Foodtastic'),
    'marriott': ('ca', 'Marriott Bonvoy', 'Marriott'),
    'rexall': ('ca', 'Rexall Be Well', 'Rexall'),
}

# Merchants whose favicon service answer is missing or too small: also read the icon links of their home page.
PAGE_LOOKUP = set()
# The same picture on several domains that is still the right mark for this merchant.
SHARED_OK = {'rogers', 'canadiantire', 'staples'}

# Second tries when the main domain gives nothing usable.
ALT = {
    'amazon': ['amazon.com'], 'walmart': ['walmart.com'], 'costco': ['costco.com'],
    'homedepot': ['homedepot.com'], 'bestbuy': ['bestbuy.com'], 'staples': ['staples.com'],
    'lowes': ['lowes.ca'], 'hudsonsbay': ['hbc.com'], 'husky': ['huskyenergy.com', 'cenovus.com'],
    'pioneer': ['pioneerpetroleums.com'], 'enbridge': ['enbridge.com'], 'audible': ['audible.com'],
    'expedia': ['expedia.com'], 'ticketmaster': ['ticketmaster.com'], 'instacart': ['instacart.com'],
    'aldi': ['aldi.ca', 'aldi-sued.de'], 'lidl': ['lidl.de'], 'kfc': ['kfc.com'], 'dominos': ['dominos.com'],
    'pizzahut': ['pizzahut.com'], 'toysrus': ['toysrus.com'], 'decathlon': ['decathlon.com'],
    'oldnavy': ['oldnavy.com'], 'wayfair': ['wayfair.com'], 'petsmart': ['petsmart.com'],
    'cra': ['canada.ca/en/revenue-agency.html'], 'serviceontario': ['ontario.ca/page/serviceontario'],
    'td': ['td.com/ca'], 'visa': ['visa.com'], 'mastercard': ['mastercard.com'],
    'dunkin': ['dunkin.com'], 'freshco': ['freshco.ca'], 'canadapost': ['canadapost.ca'],
    'mediamarkt': ['mediamarkt.com'], 'carrefour': ['carrefour.com'], 'dm': ['dm.com'],
    'deutschebahn': ['db.de', 'deutschebahn.com'], 'sainsburys': ['sainsburys.com'],
    'tesco': ['tesco.co.uk'], 'vodafone': ['vodafone.co.uk'],
}


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'image/*,*/*;q=0.8'})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            if r.status != 200:
                return None
            return r.read(2_000_000)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        return None


def probe(data):
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
        return im
    except Exception:
        return None


def candidates(m):
    doms = [m['domain']] + ALT.get(m['key'], [])
    urls = [FAVICON.format(d=d) for d in doms]
    host = m['domain'].split('/')[0]
    hosts = [host] if host.startswith('www.') or host.count('.') > 1 else [host, 'www.' + host]
    urls += [FAVICON.format(d=h) for h in hosts[1:]]
    for h in hosts:
        urls += ['https://%s/%s' % (h, f) for f in ('apple-touch-icon.png', 'apple-touch-icon-precomposed.png', 'favicon.ico')]
    return urls


LINK_RE = re.compile(r'<link\b[^>]*>', re.I)
ATTR_RE = re.compile(r'([a-z-]+)\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)', re.I)


def page_icons(m):
    """Icon links the merchant's home page declares (apple-touch-icon, icon with sizes), biggest first."""
    host = m['domain'].split('/')[0]
    found = []
    for base in ('https://www.%s/' % host, 'https://%s/' % host):
        html = fetch(base)
        if not html:
            continue
        text = html.decode('utf-8', 'replace')
        for tag in LINK_RE.findall(text):
            attrs = {k.lower(): v.strip('\'"') for k, v in ATTR_RE.findall(tag)}
            rel = attrs.get('rel', '').lower()
            href = attrs.get('href', '')
            if 'icon' not in rel or not href or href.startswith('data:') or href.lower().split('?')[0].endswith('.svg'):
                continue
            nums = [int(n) for n in re.findall(r'(\d+)x\d+', attrs.get('sizes', ''))]
            size = max(nums) if nums else (180 if 'apple' in rel else 0)
            found.append((size, urllib.parse.quote(urllib.parse.urljoin(base, href), safe=':/?&=%#+,;@')))
        if found:
            break
    found.sort(key=lambda t: -t[0])
    return [u for _, u in found[:4]]


def appstore_icon(key):
    country, term, seller = APPSTORE[key]
    url = 'https://itunes.apple.com/search?' + urllib.parse.urlencode(
        {'term': term, 'entity': 'software', 'country': country, 'limit': 5})
    data = fetch(url)
    if not data:
        return []
    for r in json.loads(data.decode('utf-8', 'replace')).get('results', []):
        if seller.lower() in (r.get('sellerName') or '').lower() and r.get('artworkUrl512'):
            return [r['artworkUrl512'].replace('512x512bb', '256x256bb')]
    return []


def download(m, raw):
    got = []
    urls = candidates(m)
    if m['key'] in PAGE_LOOKUP:
        urls += page_icons(m)
    if m['key'] in APPSTORE:
        urls += appstore_icon(m['key'])
    for i, url in enumerate(urls):
        data = fetch(url)
        if not data:
            continue
        im = probe(data)
        if im is None:
            continue
        path = os.path.join(raw, '%s.%d.bin' % (m['key'], i))
        with open(path, 'wb') as f:
            f.write(data)
        if im.format == 'ICO':
            im = Image.open(path)  # largest frame
            im.load()
        got.append({'path': path, 'sha': hashlib.sha256(data).hexdigest(), 'w': im.width, 'h': im.height})
    return m['key'], got


def to_png(path, dest):
    im = Image.open(path)
    im.load()
    if getattr(im, 'n_frames', 1) > 1:
        im.seek(0)
    im = im.convert('RGBA')
    bbox = im.getchannel('A').getbbox()
    if bbox:
        im = im.crop(bbox)
    im.thumbnail((SIZE, SIZE), Image.LANCZOS)
    canvas = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    canvas.paste(im, ((SIZE - im.width) // 2, (SIZE - im.height) // 2), im)
    # palette with alpha keeps files small; quality stays fine at 64 px
    pal = canvas.quantize(colors=256, method=Image.Quantize.FASTOCTREE)
    buf = io.BytesIO()
    pal.save(buf, 'PNG', optimize=True)
    rgba = io.BytesIO()
    canvas.save(rgba, 'PNG', optimize=True)
    data = buf.getvalue() if len(buf.getvalue()) < len(rgba.getvalue()) else rgba.getvalue()
    with open(dest, 'wb') as f:
        f.write(data)


def main():
    args = sys.argv[1:]
    if not args:
        sys.exit(__doc__)
    raw = os.path.abspath(args[0])
    only = skip = set()
    if '--only' in args:
        only = set(args[args.index('--only') + 1].split(','))
    if '--page' in args:
        PAGE_LOOKUP.update(args[args.index('--page') + 1].split(','))
    if '--skip' in args:
        skip = set(args[args.index('--skip') + 1].split(','))
    os.makedirs(raw, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    js = subprocess.run(['node', '-e', 'process.stdout.write(JSON.stringify(require(process.argv[1]).MERCHANTS))',
                         os.path.join(ROOT, 'lib', 'merchants.js')], capture_output=True, check=True, text=True).stdout
    merchants = [m for m in json.loads(js) if (not only or m['key'] in only)]

    with ThreadPoolExecutor(8) as ex:
        results = dict(ex.map(lambda m: download(m, raw), merchants))

    # a picture shared by several merchants is the generic globe / placeholder
    common = Counter(c['sha'] for got in results.values() for c in {g['sha']: g for g in got}.values())
    report = {}
    for m in merchants:
        key = m['key']
        good = [c for c in results.get(key, [])
                if (common[c['sha']] == 1 or key in SHARED_OK) and c['sha'][:12] not in REJECT_SHA
                and min(c['w'], c['h']) >= MIN_SIDE]
        dest = os.path.join(OUT, key + '.png')
        if key in skip or key in REJECT or not good:
            report[key] = 'none'
            if os.path.exists(dest):
                os.remove(dest)
            continue
        best = max(good, key=lambda c: min(c['w'], c['h']))
        to_png(best['path'], dest)
        report[key] = '%dx%d %s' % (best['w'], best['h'], os.path.basename(best['path']))
    with open(os.path.join(raw, 'report.json'), 'w') as f:
        json.dump(report, f, indent=1)
    print(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
