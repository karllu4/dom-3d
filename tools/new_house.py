"""Start a new house: houses/<id>/ with a config to fill in and its own copy of the cost calculators.

Run:  npm run new-house -- <id> "Name"        (id: lowercase letters, digits, "-")

The calculators are copied from the source house. Each copy saves its entries under its own browser key, so two houses
never overwrite each other, and shows a warning until its figures have been replaced.
"""
import html, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOUSES = os.path.join(ROOT, 'houses')
SOURCE = 'korlandy'
SOURCE_KEY = "KEY='facadeCalc.v1'"
CALCULATORS = {   # file -> warning text
    'house-calculator.html': 'NOT YET THIS HOUSE: quantities, rooms, offers and the site location below were copied from "{src}". Replace them, then delete this warning.',
    'kalkulator-domu.html': 'TO JESZCZE NIE TEN DOM: ilości, pomieszczenia, oferty i lokalizacja poniżej pochodzą z projektu „{src}”. Zastąp je i usuń to ostrzeżenie.',
}


def main():
    if len(sys.argv) != 3 or not re.fullmatch(r'[a-z0-9][a-z0-9-]*', sys.argv[1]):
        sys.exit(__doc__)
    hid, name = sys.argv[1], sys.argv[2]
    dest = os.path.join(HOUSES, hid)
    if os.path.exists(dest):
        sys.exit(f'{dest} already exists')

    # prepare everything before writing, so a failure leaves no half-made house
    pages = {}
    for file, warning in CALCULATORS.items():
        with open(os.path.join(HOUSES, SOURCE, 'docs', file), encoding='utf-8') as f:
            page = f.read()
        if page.count(SOURCE_KEY) != 1 or page.count('<body>') != 1 or page.count('</title>') != 1:
            sys.exit(f'{file}: storage key, <body> or <title> not found exactly once; not copying')
        banner = ('<body><div style="background:#b00020;color:#fff;padding:12px 16px;font-weight:700">'
                  + html.escape(warning.format(src=SOURCE), quote=False) + '</div>')
        pages[file] = (page.replace(SOURCE_KEY, f"KEY='houseCalc.{hid}.v1'")
                           .replace('<body>', banner)
                           .replace('</title>', f' · {html.escape(name)}</title>'))

    os.makedirs(os.path.join(dest, 'docs'))
    shutil.copy(os.path.join(HOUSES, '_template', 'config.json'), os.path.join(dest, 'config.json'))
    path = os.path.join(dest, 'config.json')
    with open(path, encoding='utf-8') as f:
        text = f.read()
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text.replace('"name": "New house"', f'"name": {json.dumps(name, ensure_ascii=False)}'))
    for file, page in pages.items():
        with open(os.path.join(dest, 'docs', file), 'w', encoding='utf-8') as f:
            f.write(page)
    print(f'created houses/{hid}/  (config.json to fill in, docs/ with its own cost calculators)')
    print(f'when config.json is ready: remove "draft", then  npm run data -- {hid}')


if __name__ == '__main__':
    main()
