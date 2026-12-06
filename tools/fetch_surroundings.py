#!/usr/bin/env python3
"""Fetch the building plot, nearby parcels and neighbour buildings from the national cadastre (GUGiK ULDK,
the data behind mapy.geoportal.gov.pl) into data/surroundings.json. Coordinates: EPSG:2180 [easting, northing].
Run only to refresh the data; `npm run data` reads the committed file."""
import json, os, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UNIT = '040306_2.0010.'                      # Osielsko, cadastral district 0010
PLOT = '86/32'
ROADS = ['86/26', '86/35', '87/29', '100/18', '101/10']
WOODS = ['100/13', '100/14', '100/15', '100/17']      # overgrown plots on the orthophoto
PARCELS = ['86/25', '86/30', '86/31', '86/33', '86/34', '86/36', '87/7', '87/9', '87/10', '87/11', '87/25',
           '100/9', '100/11', '100/12', '100/16', '100/19', '100/20', '101/2', '101/11', '101/12', '103/2', '1259']
# one point inside each registered neighbour building
BUILDINGS = [(438582.5, 592235), (438545, 592215), (438612.5, 592223), (438601, 592206), (438598, 592200),
             (438592, 592183), (438562, 592152), (438610, 592134), (438642.5, 592092), (438606, 592077),
             (438599, 592056), (438633, 592060), (438735, 592147.5), (438733, 592123), (438731, 592099)]
# not in the register: traced by hand from the orthophoto
TRACED = [[[438542.5, 592110.4], [438550.4, 592105.4], [438546.2, 592098.1], [438539.4, 592102.5]]]


def uldk(**q):
    url = 'https://uldk.gugik.gov.pl/?' + urllib.parse.urlencode({**q, 'srid': 2180})
    lines = urllib.request.urlopen(url, timeout=60).read().decode().split('\n')
    if lines[0] != '0' or len(lines) < 2 or not lines[1]:
        raise SystemExit(f'ULDK: no result for {q}: {lines[:2]}')
    wkt = lines[1].split('POLYGON((')[1].split(')')[0]      # outer ring only
    return [[round(float(v), 2) for v in p.split()] for p in wkt.split(',')][:-1]


def parcel(n):
    return uldk(request='GetParcelById', id=UNIT + n, result='geom_wkt')


def main():
    buildings = []
    for e, n in BUILDINGS:
        b = uldk(request='GetBuildingByXY', xy=f'{e},{n},2180', result='geom_wkt')
        if b not in buildings:
            buildings.append(b)
    data = {'_source': 'GUGiK ULDK (uldk.gugik.gov.pl), EPSG:2180', 'plotId': PLOT, 'plot': parcel(PLOT),
            'parcels': [parcel(n) for n in PARCELS + WOODS], 'parcelIds': PARCELS + WOODS, 'roads': [parcel(n) for n in ROADS],
            'woods': [parcel(n) for n in WOODS], 'buildings': buildings + TRACED}
    with open(os.path.join(ROOT, 'data', 'surroundings.json'), 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    print(f"plot {PLOT}: {len(data['plot'])} corners, {len(data['parcels'])} parcels, {len(data['buildings'])} buildings")


if __name__ == '__main__':
    main()
