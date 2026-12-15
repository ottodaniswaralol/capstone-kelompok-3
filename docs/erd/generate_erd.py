#!/usr/bin/env python3
"""
Membuat ERD ngeWARteg langsung dari database/schema.sql (T-01).

Isi tabel (kolom, tipe, PK/FK/UK, boleh NULL) dan relasi dibaca otomatis dari
schema.sql, sehingga diagram tidak bisa berbeda lagi dari kode. Hanya posisi
kotak dan jalur garis yang diatur di LAYOUT dan ROUTES di bawah.

    python3 docs/erd/generate_erd.py           # menulis docs/erd/erd.svg (+ erd.png bila Playwright tersedia)
    python3 docs/erd/generate_erd.py --check   # memeriksa ERD masih sesuai schema.sql (untuk CI)

Bila schema.sql mendapat tabel/relasi baru, --check gagal sampai LAYOUT/ROUTES dilengkapi.
"""
import html
import os
import re
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SCHEMA = os.path.join(ROOT, 'database', 'schema.sql')
OUT = os.path.dirname(os.path.abspath(__file__))

# ---------- tampilan ----------
W, HEAD, ROW = 420, 30, 22          # lebar kotak, tinggi header, tinggi baris
KEY_W, NAME_W = 52, 150             # kolom kunci, kolom nama (sisanya tipe)
FONT = "'Liberation Serif','TeX Gyre Termes','Times New Roman',serif"
COLORS = {
    'users': '#a9c8ec', 'merchants': '#a8d5a2', 'listings': '#f5e28f', 'listing_images': '#f9efc2',
    'reservations': '#f4a9a3', 'vouchers': '#fbc99a', 'transactions': '#cdb8e6', 'ratings': '#f2b6c9',
    'activity_logs': '#d3d6da', 'scheduler_logs': '#a9dfe0', 'app_meta': '#d3d6da',
}
C1, C2, C3, C4 = 40, 560, 1080, 1600
LAYOUT = {
    'users': (C1, 160), 'merchants': (C2, 160), 'listings': (C3, 160), 'listing_images': (C4, 160),
    'activity_logs': (C1, 470), 'scheduler_logs': (C1, 690), 'app_meta': (C1, 960),
    'reservations': (C3, 600), 'vouchers': (C4, 600), 'transactions': (C4, 800), 'ratings': (C4, 960),
}
LEGEND = (C2, 760)
CANVAS = (2110, 1180)

# Relasi logis tanpa FOREIGN KEY di database (digambar putus-putus)
LOGICAL_FK = {('activity_logs', 'actor_id'): 'users'}
VERBS = {
    ('merchants', 'user_id'): 'memiliki usaha', ('listings', 'merchant_id'): 'menjual',
    ('listing_images', 'listing_id'): 'memiliki foto', ('reservations', 'user_id'): 'membuat',
    ('reservations', 'listing_id'): 'dipesan', ('vouchers', 'reservation_id'): 'menghasilkan',
    ('transactions', 'voucher_id'): 'dicatat sebagai', ('ratings', 'transaction_id'): 'dinilai',
    ('ratings', 'user_id'): 'memberikan', ('ratings', 'merchant_id'): 'menerima',
    ('activity_logs', 'actor_id'): 'melakukan',
}
# Jalur garis: titik-titik (x, y). 'P:tabel.kolom:sisi' = tepi kotak pada baris kolom (sisi L/R),
# 'T:tabel:x' / 'B:tabel:x' = tepi atas/bawah kotak pada posisi x. Titik pertama di induk, terakhir di anak.
# Nilai kedua = indeks segmen tempat label diletakkan, atau (x, y) untuk posisi label tetap.
ROUTES = {
    ('merchants', 'user_id'): (['P:users.id:R', (525, 'y0'), (525, 'y1'), 'P:merchants.user_id:L'], (510, 147)),
    ('reservations', 'user_id'): (['P:users.id:R', (495, 'y0'), (495, 'y1'), 'P:reservations.user_id:L'], 2),
    ('listings', 'merchant_id'): (['P:merchants.id:R', (1030, 'y0'), (1030, 'y1'), 'P:listings.merchant_id:L'], (1030, 147)),
    ('listing_images', 'listing_id'): (['P:listings.id:R', 'P:listing_images.listing_id:L'], (1550, 147)),
    ('reservations', 'listing_id'): (['B:listings:1290', 'T:reservations:1290'], 0),
    ('vouchers', 'reservation_id'): (['P:reservations.id:R', (1550, 'y0'), (1550, 'y1'), 'P:vouchers.reservation_id:L'], (1550, 587)),
    ('transactions', 'voucher_id'): (['B:vouchers:1810', 'T:transactions:1810'], 0),
    ('ratings', 'transaction_id'): (['B:transactions:1810', 'T:ratings:1810'], 0),
    ('ratings', 'user_id'): (['T:users:250', (250, 126), (2065, 126), (2065, 'y1'), 'P:ratings.user_id:R'], 1),
    ('ratings', 'merchant_id'): (['B:merchants:960', (960, 1125), (1560, 1125), (1560, 'y1'), 'P:ratings.merchant_id:L'], 1),
    ('activity_logs', 'actor_id'): (['B:users:150', 'T:activity_logs:150'], 0),
}
KEYWORDS = ('PRIMARY', 'KEY', 'UNIQUE', 'CONSTRAINT', 'INDEX', 'FOREIGN', 'CHECK')


def parse(sql):
    sql = re.sub(r'--[^\n]*', '', sql)
    tables = {}
    for m in re.finditer(r'CREATE TABLE IF NOT EXISTS (\w+) \((.*?)\n\)', sql, re.S):
        name, body = m.group(1), m.group(2)
        cols, pk, fks, uniq = [], [], {}, set()
        for raw in body.split('\n'):
            line = raw.strip().rstrip(',')
            if not line:
                continue
            if line.split()[0] in KEYWORDS:
                p = re.match(r'PRIMARY KEY \(([^)]*)\)', line)
                if p:
                    pk = [c.strip() for c in p.group(1).split(',')]
                u = re.match(r'UNIQUE KEY \w+ \(([^)]*)\)', line)
                if u and ',' not in u.group(1):
                    uniq.add(u.group(1).strip())
                f = re.search(r'FOREIGN KEY \((\w+)\) REFERENCES (\w+)\((\w+)\)', line)
                if f:
                    fks[f.group(1)] = f.group(2)
                continue
            col, rest = re.match(r'(\w+)\s+(.+)$', line).groups()
            typ = re.split(r'\s+(?:NOT NULL|NULL|DEFAULT|AUTO_INCREMENT|ON UPDATE)\b', rest)[0].strip().replace(' UNSIGNED', '')
            nullable = 'NOT NULL' not in rest and re.search(r'\bNULL\b', rest) is not None
            cols.append({'name': col, 'type': typ, 'null': nullable})
        tables[name] = {'cols': cols, 'pk': pk, 'fks': fks, 'uniq': uniq, 'logical': set()}
    for (t, c), ref in LOGICAL_FK.items():
        if t in tables and c not in tables[t]['fks']:
            tables[t]['fks'][c] = ref
            tables[t]['logical'].add(c)
    return tables


def relations(tables):
    rel = []
    for child, t in tables.items():
        for col, parent in t['fks'].items():
            ccol = next(c for c in t['cols'] if c['name'] == col)
            rel.append({'child': child, 'col': col, 'parent': parent,
                        'child_one': col in t['uniq'] or t['pk'] == [col],
                        'parent_optional': ccol['null'], 'logical': col in t['logical']})
    return rel


def check_coverage(tables, rels):
    errs = [f'Tabel {t} belum punya posisi di LAYOUT' for t in tables if t not in LAYOUT]
    errs += [f'Relasi {r["child"]}.{r["col"]} -> {r["parent"]} belum punya jalur di ROUTES'
             for r in rels if (r['child'], r['col']) not in ROUTES]
    errs += [f'ROUTES {k[0]}.{k[1]} tidak ada lagi di schema.sql' for k in ROUTES
             if not any((r['child'], r['col']) == k for r in rels)]
    errs += [f'LAYOUT {t} tidak ada lagi di schema.sql' for t in LAYOUT if t not in tables]
    return errs


def box_h(t):
    return HEAD + ROW * len(t['cols'])


def row_y(tables, table, col):
    _, y = LAYOUT[table]
    i = [c['name'] for c in tables[table]['cols']].index(col)
    return y + HEAD + ROW * i + ROW / 2


def resolve(tables, pts):
    """Ubah titik simbolik menjadi koordinat."""
    out = []
    for p in pts:
        if isinstance(p, str):
            kind, rest = p.split(':', 1)
            if kind == 'P':
                tc, side = rest.rsplit(':', 1)
                table, col = tc.split('.')
                x, _ = LAYOUT[table]
                out.append([x + (W if side == 'R' else 0), row_y(tables, table, col)])
            else:
                table, xs = rest.split(':')
                x, y = LAYOUT[table]
                out.append([float(xs), y if kind == 'T' else y + box_h(tables[table])])
        else:
            out.append(list(p))
    for p in out:  # 'y0' = y titik pertama, 'y1' = y titik terakhir
        if p[1] == 'y0':
            p[1] = out[0][1]
        elif p[1] == 'y1':
            p[1] = out[-1][1]
    return out


def marker(end, toward, kind):
    """Simbol kardinalitas (crow's foot) di ujung garis. toward = vektor satuan dari garis ke kotak."""
    ex, ey = end
    dx, dy = toward
    nx, ny = -dy, dx
    at = lambda d, s=0: (ex - dx * d + nx * s, ey - dy * d + ny * s)
    parts = []
    bar = lambda d: parts.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f"/>' % (*at(d, -7), *at(d, 7)))
    circle = lambda d: parts.append('<circle cx="%.1f" cy="%.1f" r="5" fill="white"/>' % at(d))
    if kind == 'one':            # tepat satu: ||
        bar(8); bar(14)
    elif kind == 'zero_one':     # nol atau satu: o|
        bar(9); circle(20)
    elif kind == 'zero_many':    # nol atau banyak: o<
        for s in (-8, 0, 8):
            parts.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f"/>' % (*at(16), *at(0, s)))
        circle(22)
    return ''.join(parts)


def unit(a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = (dx * dx + dy * dy) ** .5 or 1
    return dx / n, dy / n


def svg_table(name, t):
    x, y = LAYOUT[name]
    h = box_h(t)
    s = [f'<g><rect x="{x}" y="{y}" width="{W}" height="{h}" fill="white" stroke="#555" stroke-width="1.2"/>',
         f'<rect x="{x}" y="{y}" width="{W}" height="{HEAD}" fill="{COLORS.get(name, "#ddd")}" stroke="#555" stroke-width="1.2"/>',
         f'<text x="{x + 8}" y="{y + 21}" class="th">{name}</text>']
    for i, c in enumerate(t['cols']):
        ry = y + HEAD + ROW * i
        keys = (['PK'] if c['name'] in t['pk'] else []) + \
               (['FK*' if c['name'] in t['logical'] else 'FK'] if c['name'] in t['fks'] else []) + \
               (['UK'] if c['name'] in t['uniq'] and c['name'] not in t['pk'] else [])
        typ = c['type'].replace("','", "', '") + (' NULL' if c['null'] else '')
        if len(typ) > 36:
            typ = typ[:33] + '...'
        bold = ' font-weight="bold"' if c['name'] in t['pk'] else ''
        if i:
            s.append(f'<line x1="{x}" y1="{ry}" x2="{x + W}" y2="{ry}" stroke="#aaa" stroke-width=".7"/>')
        s.append(f'<text x="{x + 6}" y="{ry + 15.5}" class="k">{", ".join(keys)}</text>')
        s.append(f'<text x="{x + KEY_W + 6}" y="{ry + 15.5}" class="n"{bold}>{html.escape(c["name"])}</text>')
        s.append(f'<text x="{x + KEY_W + NAME_W + 6}" y="{ry + 15.5}" class="t">{html.escape(typ)}</text>')
    s.append(f'<line x1="{x + KEY_W}" y1="{y + HEAD}" x2="{x + KEY_W}" y2="{y + h}" stroke="#aaa" stroke-width=".7"/>')
    s.append(f'<line x1="{x + KEY_W + NAME_W}" y1="{y + HEAD}" x2="{x + KEY_W + NAME_W}" y2="{y + h}" stroke="#aaa" stroke-width=".7"/>')
    s.append('</g>')
    return ''.join(s)


def svg_relation(tables, r):
    pts_spec, label_seg = ROUTES[(r['child'], r['col'])]
    pts = resolve(tables, pts_spec)
    d = 'M' + ' L'.join('%.1f %.1f' % tuple(p) for p in pts)
    dash = ' stroke-dasharray="7 5"' if r['logical'] else ''
    s = [f'<path d="{d}" fill="none"{dash}/>',
         '<g class="mk">' + marker(pts[0], unit(pts[1], pts[0]), 'zero_one' if r['parent_optional'] else 'one') + '</g>',
         '<g class="mk">' + marker(pts[-1], unit(pts[-2], pts[-1]), 'zero_one' if r['child_one'] else 'zero_many') + '</g>']
    return ''.join(s), (pts, label_seg, r)


def svg_label(pts, label_seg, r):
    verb = VERBS.get((r['child'], r['col']), '')
    card = ('0..1' if r['parent_optional'] else '1') + ' : ' + ('0..1' if r['child_one'] else 'N')
    txt = f'{verb} ({card})'
    tw = len(txt) * 6.3 + 10
    if isinstance(label_seg, tuple):  # posisi tetap
        cx, cy = label_seg
    elif pts[label_seg][1] == pts[label_seg + 1][1]:   # segmen mendatar: label di atas garis
        a, b = pts[label_seg], pts[label_seg + 1]
        cx, cy = (a[0] + b[0]) / 2, a[1] - 10
    else:              # segmen tegak: label di samping kanan
        a, b = pts[label_seg], pts[label_seg + 1]
        cx, cy = a[0] + tw / 2 + 8, (a[1] + b[1]) / 2
    return (f'<rect x="{cx - tw / 2:.1f}" y="{cy - 11:.1f}" width="{tw:.1f}" height="16" fill="white"/>'
            f'<text x="{cx:.1f}" y="{cy + 1.5:.1f}" class="lbl" text-anchor="middle">{html.escape(txt)}</text>')


def svg_legend():
    x, y = LEGEND
    rows = [('PK', 'Primary Key'), ('FK', 'Foreign Key'), ('FK*', 'Referensi logis tanpa constraint (garis putus-putus)'),
            ('UK', 'Unique Key'), ('NULL', 'Kolom boleh kosong')]
    h = 30 + 20 * len(rows) + 3 * 26 + 50
    s = [f'<rect x="{x}" y="{y}" width="380" height="{h}" fill="white" stroke="#555"/>',
         f'<text x="{x + 12}" y="{y + 22}" class="th">Keterangan</text>']
    for i, (k, v) in enumerate(rows):
        s.append(f'<text x="{x + 12}" y="{y + 46 + 20 * i}" class="k">{k}</text>'
                 f'<text x="{x + 70}" y="{y + 46 + 20 * i}" class="n">: {v}</text>')
    yy = y + 46 + 20 * len(rows)
    for i, (kind, v) in enumerate([('one', 'Tepat satu'), ('zero_one', 'Nol atau satu'), ('zero_many', 'Nol atau banyak')]):
        ly = yy + 4 + 26 * i
        s.append(f'<line x1="{x + 12}" y1="{ly}" x2="{x + 58}" y2="{ly}" stroke="#333" stroke-width="1.4"/>')
        s.append('<g class="mk">' + marker((x + 58, ly), (1, 0), kind) + '</g>')
        s.append(f'<text x="{x + 70}" y="{ly + 5}" class="n">: {v}</text>')
    s.append(f'<text x="{x + 12}" y="{yy + 4 + 26 * 3 + 6}" class="n">Sumber: database/schema.sql (dibuat otomatis).</text>')
    return ''.join(s)


def build_svg(tables, rels):
    w, h = CANVAS
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" font-family="{FONT}">',
           '<style>.th{font-size:17px;font-weight:bold}.k{font-size:12px;font-weight:bold}.n{font-size:13px}'
           '.t{font-size:12px;fill:#333}.lbl{font-size:12.5px;fill:#222}.mk line,.mk circle{stroke:#333;stroke-width:1.4}'
           'path{stroke:#333;stroke-width:1.4}</style>',
           f'<rect width="{w}" height="{h}" fill="white"/>',
           '<text x="40" y="52" font-size="34" font-weight="bold">Entity Relationship Diagram (ERD)</text>',
           '<text x="40" y="84" font-size="20">Platform Voucher Diskon Makanan Sisa Warteg dan UMKM Makanan Rumahan (ngeWARteg)</text>']
    sx, sy = LAYOUT['scheduler_logs']
    ay = LAYOUT['app_meta'][1] + box_h(tables['app_meta'])
    out.append(f'<rect x="{sx - 14}" y="{sy - 34}" width="{W + 28}" height="{ay - sy + 48}" fill="none" stroke="#999" stroke-dasharray="6 5"/>'
               f'<text x="{sx - 4}" y="{sy - 12}" font-size="13" fill="#555">Tabel sistem (scheduler), tanpa relasi</text>')
    labels = []
    for r in rels:
        path, lab = svg_relation(tables, r)
        out.append(path)
        labels.append(lab)
    for name, t in tables.items():
        out.append(svg_table(name, t))
    out.extend(svg_label(*lab) for lab in labels)
    out.append(svg_legend())
    out.append('</svg>')
    return '\n'.join(out) + '\n'


def render_png(svg_path, png_path):
    js = r"""
const { chromium } = require('playwright');
(async () => {
  const [svg, png, w, h] = process.argv.slice(1);
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2 });
  await p.goto('file://' + svg); await p.screenshot({ path: png, clip: { x: 0, y: 0, width: +w, height: +h } }); await b.close();
})();"""
    try:
        env = dict(os.environ)
        npm_root = subprocess.run(['npm', 'root', '-g'], capture_output=True, text=True).stdout.strip()
        env['NODE_PATH'] = npm_root + os.pathsep + env.get('NODE_PATH', '')
        subprocess.run(['node', '-e', js, svg_path, png_path, str(CANVAS[0]), str(CANVAS[1])], check=True, env=env)
        return True
    except Exception as e:  # PNG opsional; SVG tetap jadi
        print('PNG tidak dibuat (butuh Node + Playwright):', e)
        return False


def main():
    tables = parse(open(SCHEMA, encoding='utf-8').read())
    rels = relations(tables)
    errs = check_coverage(tables, rels)
    svg = '' if errs else build_svg(tables, rels)
    svg_path = os.path.join(OUT, 'erd.svg')
    if '--check' in sys.argv:
        old = open(svg_path, encoding='utf-8').read() if os.path.exists(svg_path) else ''
        if errs or old != svg:
            print('\n'.join(errs) or 'ERD belum sesuai schema.sql. Jalankan: python3 docs/erd/generate_erd.py')
            sys.exit(1)
        print(f'ERD sesuai schema.sql ({len(tables)} tabel, {len(rels)} relasi).')
        return
    if errs:
        print('\n'.join(errs))
        sys.exit(1)
    open(svg_path, 'w', encoding='utf-8').write(svg)
    png = render_png(svg_path, os.path.join(OUT, 'erd.png'))
    print(f'ERD dibuat dari schema.sql: {len(tables)} tabel, {len(rels)} relasi -> docs/erd/erd.svg' + (' + erd.png' if png else ''))


if __name__ == '__main__':
    main()
