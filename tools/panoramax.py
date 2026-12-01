# Récupère les positions des photos Panoramax dans une zone (bbox publique de la ligne)
import json, sys, urllib.request
bbox = sys.argv[1]
url = f'https://api.panoramax.xyz/api/search?bbox={bbox}&limit=1000'
pts = []
for page in range(80):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'acces-chantier-test'}), timeout=60) as r:
        d = json.load(r)
    for f in d.get('features', []):
        c = f['geometry']['coordinates']; pts.append([round(c[1], 6), round(c[0], 6), f.get('properties', {}).get('datetime', '')[:10]])
    nxt = [l['href'] for l in d.get('links', []) if l.get('rel') == 'next']
    if not nxt or not d.get('features'): break
    url = nxt[0]
print('photos', len(pts), 'pages', page + 1)
json.dump(pts, open('panoramax.json', 'w'))
