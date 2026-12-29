#!/usr/bin/env python3
"""TestFlight 외부 그룹에 빌드 넣기. DRY=1 이면 상태만 본다. APP_ID·GROUP(그룹 이름)·BUILD(빌드 번호)·NOTES(바뀐 점)"""
import os, time, jwt, requests
API = 'https://api.appstoreconnect.apple.com/v1'; E = os.environ; out = []
def tok():
    n = int(time.time()); return jwt.encode({'iss': E['ASC_ISSUER_ID'], 'iat': n, 'exp': n + 1100, 'aud': 'appstoreconnect-v1'}, E['ASC_KEY_P8'].strip(), algorithm='ES256', headers={'kid': E['ASC_KEY_ID'], 'typ': 'JWT'})
def req(m, p, ok=(), **kw):
    r = requests.request(m, API + p, timeout=60, headers={'Authorization': f'Bearer {tok()}'}, **kw)
    if r.status_code >= 400 and r.status_code not in ok: raise RuntimeError(f'[{r.status_code}] {m} {p}\n{r.text[:700]}')
    return r.json() if r.text else {}
def say(s): print(s, flush=True); out.append(s)
app, name, num = E['APP_ID'], E['GROUP'], E['BUILD']
try:
    for _ in range(40):
        bs = req('GET', '/builds', params={'filter[app]': app, 'filter[version]': num, 'limit': 5})['data']
        if bs and bs[0]['attributes']['processingState'] != 'PROCESSING': break
        time.sleep(30)
    b = bs[0]; a = b['attributes']; say(f"빌드 {a['version']}: 처리 {a['processingState']}, 암호화 {a.get('usesNonExemptEncryption')}")
    groups = req('GET', f'/apps/{app}/betaGroups', params={'limit': 50})['data']
    for g in groups: ga = g['attributes']; say(f"그룹 {ga['name']}: 내부 {ga['isInternalGroup']}, 공개 링크 {ga.get('publicLink')}, 모든 빌드 {ga.get('hasAccessToAllBuilds')}")
    g = next(x for x in groups if x['attributes']['name'] == name and not x['attributes']['isInternalGroup'])
    if E.get('DRY', '1') != '1':
        assert a['processingState'] == 'VALID', '아직 처리 중이거나 문제가 있음'
        if a.get('usesNonExemptEncryption') is None: req('PATCH', f"/builds/{b['id']}", json={'data': {'type': 'builds', 'id': b['id'], 'attributes': {'usesNonExemptEncryption': False}}}); say('암호화: 해당 없음')
        locs = req('GET', f"/builds/{b['id']}/betaBuildLocalizations")['data']; ko = next((l for l in locs if l['attributes']['locale'] == 'ko'), None)
        if ko: req('PATCH', f"/betaBuildLocalizations/{ko['id']}", json={'data': {'type': 'betaBuildLocalizations', 'id': ko['id'], 'attributes': {'whatsNew': E['NOTES']}}})
        else: req('POST', '/betaBuildLocalizations', json={'data': {'type': 'betaBuildLocalizations', 'attributes': {'locale': 'ko', 'whatsNew': E['NOTES']}, 'relationships': {'build': {'data': {'type': 'builds', 'id': b['id']}}}}})
        req('POST', f"/betaGroups/{g['id']}/relationships/builds", json={'data': [{'type': 'builds', 'id': b['id']}]}); say(f'{name} 그룹에 넣음')
        if not req('GET', f"/builds/{b['id']}/betaAppReviewSubmission", ok=(404,)).get('data'):
            req('POST', '/betaAppReviewSubmissions', json={'data': {'type': 'betaAppReviewSubmissions', 'relationships': {'build': {'data': {'type': 'builds', 'id': b['id']}}}}}); say('시험판 확인을 요청함')
        time.sleep(20)
    d = req('GET', f"/builds/{b['id']}/buildBetaDetail")['data']['attributes']; say(f"상태: 내부 {d.get('internalBuildState')}, 외부 {d.get('externalBuildState')}")
except Exception as e:
    say(f'실패: {e!r}'); raise
finally:
    open(E.get('OUT', 'testflight.log'), 'w').write('\n'.join(out) + '\n')
