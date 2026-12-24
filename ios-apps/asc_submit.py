#!/usr/bin/env python3
"""앱스토어 심사 제출 — 대표님이 '제출하자'고 한 앱만 (12/24). DRY=1 이면 상태만 봐요."""
import os, time, jwt, requests, json
API = 'https://api.appstoreconnect.apple.com/v1'
now = int(time.time())
tok = jwt.encode({'iss': os.environ['ASC_ISSUER_ID'], 'iat': now, 'exp': now + 1100, 'aud': 'appstoreconnect-v1'},
                 os.environ['ASC_KEY_P8'].strip(), algorithm='ES256', headers={'kid': os.environ['ASC_KEY_ID'], 'typ': 'JWT'})
S = requests.Session(); S.headers['Authorization'] = f'Bearer {tok}'; S.headers['Content-Type'] = 'application/json'
DRY = os.environ.get('DRY', '1') == '1'
WANT = [w.strip() for w in os.environ.get('APPS', '').split(',') if w.strip()]
out = []
def say(s): print(s); out.append(s)
def req(m, p, **kw):
    r = S.request(m, p if p.startswith('http') else API + p, timeout=60, **kw)
    if r.status_code >= 400: raise RuntimeError(f'[{r.status_code}] {m} {p}\n{r.text[:800]}')
    return r.json() if r.text else {}
apps = req('GET', '/apps', params={'limit': 200})['data']
for a in apps:
    at = a['attributes']; label = f"{at['name']} ({at['bundleId']}, id {a['id']})"
    vers = req('GET', f"/apps/{a['id']}/appStoreVersions", params={'limit': 5})['data']
    top = vers[0] if vers else None
    st = top['attributes']['appStoreState'] if top else '-'
    hit = any(w in at['name'] or w == a['id'] or w == at['bundleId'] for w in WANT)
    say(f"{'▶' if hit else ' '} {label} | 최신 {top['attributes']['versionString'] if top else '-'} {st}")
    if not hit: continue
    v = next((x for x in vers if x['attributes']['appStoreState'] in ('PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED')), None)
    if not v: say(f"   → 제출할 버전 없음(이미 심사 중이거나 출시됨: {st})"); continue
    b = (req('GET', f"/appStoreVersions/{v['id']}/build").get('data') or {})
    if not b: say('   → 빌드가 연결 안 됨, 제출 안 함'); continue
    ba = b['attributes']; say(f"   빌드 {ba.get('version')} 처리상태 {ba.get('processingState')} 암호화 {ba.get('usesNonExemptEncryption')}")
    ai = req('GET', f"/apps/{a['id']}/appInfos")['data']
    for info in ai:
        ar = req('GET', f"/appInfos/{info['id']}/ageRatingDeclaration").get('data') or {}
        if ar: say(f"   연령 등급: 모의 도박 {ar['attributes'].get('gamblingSimulated')} · 실제 도박 {ar['attributes'].get('gambling')}")
    if DRY: continue
    # 12/24 애플 반려: '모의 도박 있음'으로 표시돼 개인 개발자 계정은 심사 불가 — 행운로또엔 모의 도박(가상 베팅·카지노)이 없어서 '없음'으로 바로잡음
    if os.environ.get('NO_SIMGAMBLE') and a['id'] in os.environ['NO_SIMGAMBLE'].split(','):
        for info in ai:
            if info['attributes'].get('appStoreState') in ('READY_FOR_SALE',): continue
            ar = req('GET', f"/appInfos/{info['id']}/ageRatingDeclaration").get('data') or {}
            if ar and ar['attributes'].get('gamblingSimulated') not in (None, 'NONE'):
                req('PATCH', f"/ageRatingDeclarations/{ar['id']}", data=json.dumps({'data': {'type': 'ageRatingDeclarations', 'id': ar['id'], 'attributes': {'gamblingSimulated': 'NONE'}}}))
                say('   연령 등급 수정: 모의 도박 → 없음')
    if ba.get('usesNonExemptEncryption') is None:
        req('PATCH', f"/builds/{b['id']}", data=json.dumps({'data': {'type': 'builds', 'id': b['id'], 'attributes': {'usesNonExemptEncryption': False}}}))
    try:
        rs = req('POST', '/reviewSubmissions', data=json.dumps({'data': {'type': 'reviewSubmissions', 'attributes': {'platform': 'IOS'}, 'relationships': {'app': {'data': {'type': 'apps', 'id': a['id']}}}}}))['data']
    except RuntimeError as e:
        ex = req('GET', '/reviewSubmissions', params={'filter[app]': a['id'], 'filter[state]': 'READY_FOR_REVIEW,UNRESOLVED_ISSUES'})['data']
        if not ex: raise
        rs = ex[0]
        say(f"   기존 제출 다시 사용({rs['attributes'].get('state')})")
    if rs['attributes'].get('state') != 'UNRESOLVED_ISSUES':
      try:
          req('POST', '/reviewSubmissionItems', data=json.dumps({'data': {'type': 'reviewSubmissionItems', 'relationships': {'reviewSubmission': {'data': {'type': 'reviewSubmissions', 'id': rs['id']}}, 'appStoreVersion': {'data': {'type': 'appStoreVersions', 'id': v['id']}}}}}))
      except RuntimeError as e:
          if 'already' not in str(e).lower() and 'duplicate' not in str(e).lower(): say('   항목 추가 오류: ' + str(e)[:400]); continue
    try:
        req('PATCH', f"/reviewSubmissions/{rs['id']}", data=json.dumps({'data': {'type': 'reviewSubmissions', 'id': rs['id'], 'attributes': {'submitted': True}}}))
        say(f"   ✅ 심사 제출 완료: {v['attributes']['versionString']}")
    except RuntimeError as e:
        say('   ❌ 제출 막힘: ' + str(e)[:900])
open(os.environ.get('OUT', 'submit.log'), 'w').write('\n'.join(out) + '\n')
