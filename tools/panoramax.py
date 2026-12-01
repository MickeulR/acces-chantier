# Récupère les positions des photos Panoramax dans une zone, par petites tuiles (bbox publique de la ligne)
import json, sys, urllib.request
w, s, e, n = map(float, sys.argv[1].split(','))
pts, seen, full = [], set(), 0
step = 0.01
y = s
while y < n:
    x = w
    while x < e:
        url = f'https://api.panoramax.xyz/api/search?bbox={x:.3f},{y:.3f},{x+step:.3f},{y+step:.3f}&limit=1000'
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'acces-chantier-test'}), timeout=60) as r: d = json.load(r)
        except Exception as ex: print('erreur', ex); d = {}
        fs = d.get('features', [])
        if len(fs) >= 1000: full += 1
        for f in fs:
            if f['id'] in seen: continue
            seen.add(f['id']); c = f['geometry']['coordinates']; pts.append([round(c[1], 6), round(c[0], 6), (f.get('properties', {}).get('datetime') or '')[:10]])
        x += step
    y += step
print('photos', len(pts), 'tuiles pleines', full)
json.dump(pts, open('panoramax.json', 'w'))
