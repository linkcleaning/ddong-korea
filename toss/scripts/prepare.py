#!/usr/bin/env python3
"""장실 웹앱(ddong-korea)을 앱인토스 미니앱용으로 복사하고 고친다.
원본은 건드리지 않고 src/ 에 복사본을 만든다. 사용: python3 scripts/prepare.py <ddong-korea 폴더>
"""
import re, shutil, sys
from pathlib import Path

SRC = Path(sys.argv[1]).resolve()
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src"
DATA_URL = "https://linkcleaning.github.io/ddong-korea/public/data/"

if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir()
for name in ["css", "js", "fonts", "icons"]:
    shutil.copytree(SRC / name, OUT / name)
shutil.copy(SRC / "index.html", OUT / "index.html")


def sub(text, old, new, count=1):
    if old not in text:
        raise SystemExit(f"찾지 못함: {old[:60]!r}")
    return text.replace(old, new, count)


# ---------- index.html ----------
h = (OUT / "index.html").read_text(encoding="utf-8")
# 외부 CDN 스크립트·스타일 제거 (토스는 외부 코드 실행 금지) → toss-entry.js 에서 함께 묶음
h = re.sub(r'\s*<link rel="stylesheet" href="https://cdnjs[^>]*>', "", h)
h = re.sub(r'\s*<script src="https://cdnjs[^>]*></script>', "", h)
h = sub(h, '<script type="module" src="js/app.js"></script>', '<script type="module" src="js/toss-entry.js"></script>')
# 서비스워커·홈 화면 설치 안내 없음
h = re.sub(r'\s*<script>\s*// 서비스워커.*?</script>', "", h, flags=re.S)
h = re.sub(r'\s*<link rel="manifest"[^>]*>', "", h)
h = sub(h, "<html", '<html data-toss="1"')
(OUT / "index.html").write_text(h, encoding="utf-8")

# ---------- js/app.js ----------
a = (OUT / "js/app.js").read_text(encoding="utf-8")
a = sub(a, "const CLEAN = IS_IOS_APP;", "const IS_TOSS = Boolean(window.__TOSS);\nconst CLEAN = IS_IOS_APP || IS_TOSS; // 토스 미니앱도 화장실 그림·소리 없음")
a = sub(a, 'const DATA_DIR = "public/data/";', f'const DATA_DIR = window.__TOSS ? "{DATA_URL}" : "public/data/";')
# 위치: 토스 SDK로 (권한은 사용자가 누를 때만 묻기)
a = sub(a, "function locate(onDone) {\n", """function locate(onDone, ask = true) {
  if (IS_TOSS) {
    state.locStatus = "locating"; renderList();
    window.__TOSS.locate(ask).then((c) => {
      if (c) { state.user = c; state.locStatus = "found"; state.shown = PAGE; }
      else state.locStatus = "fallback";
      updateNear(); render(); onDone?.(Boolean(c));
    });
    return;
  }
""")
a = sub(a, "\nlocate();\n", "\nlocate(undefined, !IS_TOSS); // 토스: 처음에는 권한을 이미 허락한 경우에만 위치를 씀\n")
# 길안내·바깥 링크는 토스 SDK openURL 로 연다
a = sub(a, "function openNav(kind, x, webUrl) {\n", "function openNav(kind, x, webUrl) {\n  if (IS_TOSS) { window.__TOSS.open(webUrl); return; }\n")
a = sub(a, "document.addEventListener(\"click\", (e) => {\n  const a = e.target.closest(\"a[data-nav]\");",
        """document.addEventListener("click", (e) => {
  if (IS_TOSS) {
    const ext = e.target.closest('a[href^="http"], a[href^="mailto:"], a[href^="tel:"]');
    if (ext && !ext.dataset.nav) { e.preventDefault(); e.stopPropagation(); window.__TOSS.open(ext.href); return; }
  }
  const a = e.target.closest("a[data-nav]");""")
# 문의는 이메일만 (다른 회사 서비스로 보내는 링크 금지)
a = sub(a, 'kakao: "https://open.kakao.com/o/sQvbNPRi",', 'kakao: window.__TOSS ? "" : "https://open.kakao.com/o/sQvbNPRi",')
# 서비스워커 없음
a = sub(a, 'if ("serviceWorker" in navigator && location.protocol === "https:") {', 'if (!IS_TOSS && "serviceWorker" in navigator && location.protocol === "https:") {')
(OUT / "js/app.js").write_text(a, encoding="utf-8")

shutil.copy(ROOT / "scripts/toss-entry.js", OUT / "js/toss-entry.js")
print("src 준비 끝:", OUT)
