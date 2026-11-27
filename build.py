"""Build the standalone HTML; no third-party packages or network needed."""
from pathlib import Path

root = Path(__file__).resolve().parent
page = (root / 'template.html').read_text(encoding='utf-8')
for key, filename in [('STYLE','style.css'),('ARCHIVE','archive.js'),('HANDOFF','handoff.js'),('APP','app.js')]:
    value = (root / filename).read_text(encoding='utf-8')
    if '</script' in value.lower():
        raise ValueError(f'unescaped script closing tag in {filename}')
    marker = '/*{{' + key + '}}*/'
    assert page.count(marker) == 1
    page = page.replace(marker, value)
(root / 'index.html').write_bytes(page.encode('utf-8'))
