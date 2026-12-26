"""Runs the shop against a made-up Telegram inside headless Edge."""
import pathlib, re, subprocess, tempfile, html
R = pathlib.Path(__file__).parent; js = lambda f: re.sub(r'(?m)^import .*$', '', re.sub(r'(?m)^export ', '', (R.parent/f).read_text('utf8')))
page = f"<!doctype html><meta charset=utf8><body><script>{js('src/gifts.js')}{js('src/shop.js')}{(R/'cases.js').read_text('utf8')}</script>"
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
    f = pathlib.Path(d)/'t.html'; f.write_text(page, 'utf8')
    out = subprocess.run([r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', '--headless=new', '--disable-gpu', '--no-first-run', f'--user-data-dir={d}/p', '--virtual-time-budget=8000', '--dump-dom', f.as_uri()], capture_output=True, timeout=60).stdout.decode('utf8', 'replace')
m = re.search(r'(?s)<pre>(.*?)</pre>', out); print(html.unescape(m[1]) if m else 'NO RESULT\n' + out[-1500:])
