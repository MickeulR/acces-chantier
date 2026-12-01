# Découpe pks.csv (extras-opendata-sncf-reseau, ODbL) en un fichier par ligne : data/pk/<ligne>.json = [[pk, lat, lon], ...]
import csv, json, os, sys, collections
L = collections.defaultdict(list)
for r in csv.DictReader(open(sys.argv[1], encoding='utf-8')):
    try: L[r['code_ligne']].append((round(float(r['pk']), 3), round(float(r['lat']), 6), round(float(r['lon']), 6)))
    except (ValueError, TypeError): pass
os.makedirs('data/pk', exist_ok=True)
for k, v in L.items():
    v.sort(); json.dump(v, open(f'data/pk/{k}.json', 'w'), separators=(',', ':'))
print(len(L), 'lignes')
