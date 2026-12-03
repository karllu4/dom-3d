"""Pack one house into a single HTML file that opens by double click (no server, no internet): for sending by e-mail.

Run:  npm run data -- <id>   then   python3 -I tools/pack_house.py <id> <out.html>
Only the named house goes into the file.
"""
import base64, glob, json, os, re, shutil, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB, DIST = os.path.join(ROOT, 'public'), os.path.join(ROOT, 'dist-pack')


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def data_uri(path, mime):
    with open(path, 'rb') as f:
        return f'data:{mime};base64,' + base64.b64encode(f.read()).decode()


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    hid, out = sys.argv[1], sys.argv[2]
    house = json.loads(read(os.path.join(PUB, 'houses', hid, 'house.json')))
    subprocess.run(['npx', 'vite', 'build', '-c', 'tools/vite.pack.config.mjs'], cwd=ROOT, check=True)
    html = read(os.path.join(DIST, 'index.html'))
    js, = glob.glob(os.path.join(DIST, 'assets', '*.js'))
    css, = glob.glob(os.path.join(DIST, 'assets', '*.css'))

    images = {os.path.relpath(p, PUB): data_uri(p, 'image/jpeg') for p in glob.glob(os.path.join(PUB, 'textures', '*.jpg'))}
    for p in glob.glob(os.path.join(PUB, 'houses', hid, 'plans', '*.png')):
        images[os.path.relpath(p, PUB)] = data_uri(p, 'image/png')
    files = {'houses/index.json': {'default': hid, 'houses': [{'id': hid, 'name': house['name']}]},
             f'houses/{hid}/house.json': house}
    # serve the page's own requests from memory: fetch() for the JSON, <img src> for textures and plans
    shim = ('const F=' + json.dumps(files, ensure_ascii=False) + ',I=' + json.dumps(images) + ';'
            'const f0=window.fetch;window.fetch=(u,o)=>F[u]?Promise.resolve(new Response(JSON.stringify(F[u]))):f0(u,o);'
            "const d=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');"
            "Object.defineProperty(HTMLImageElement.prototype,'src',{...d,set(v){d.set.call(this,I[v]??v)}});")
    safe = lambda s: s.replace('</script', '<\\/script')

    html, n_js = re.subn(r'<script type="module"[^>]*src="[^"]*"></script>', '', html)
    html, n_css = re.subn(r'<link rel="stylesheet"[^>]*>', lambda _: '<style>' + read(css) + '</style>', html)
    if (n_js, n_css) != (1, 1):
        sys.exit('unexpected index.html from the build; not packing')
    tail = '<script>' + safe(shim) + '</script>\n<script type="module">' + safe(read(js)) + '</script>\n</body>'
    head, sep, rest = html.rpartition('</body>')
    with open(out, 'w', encoding='utf-8') as f:
        f.write(head + tail + rest)
    shutil.rmtree(DIST)
    print(f'wrote {out} ({os.path.getsize(out) / 1e6:.1f} MB)')


if __name__ == '__main__':
    main()
