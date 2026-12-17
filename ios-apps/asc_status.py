#!/usr/bin/env python3
"""App Store 상태 보기 (읽기 전용 — 아무것도 바꾸지 않아요)"""
import os, time, jwt, requests
API = 'https://api.appstoreconnect.apple.com/v1'
APP = os.environ.get('APP_ID', '6822303047')
now = int(time.time())
tok = jwt.encode({'iss': os.environ['ASC_ISSUER_ID'], 'iat': now, 'exp': now + 1100, 'aud': 'appstoreconnect-v1'},
                 os.environ['ASC_KEY_P8'].strip(), algorithm='ES256', headers={'kid': os.environ['ASC_KEY_ID'], 'typ': 'JWT'})
S = requests.Session(); S.headers['Authorization'] = f'Bearer {tok}'
def get(p, **params):
    r = S.get(API + p, params=params, timeout=60); r.raise_for_status(); return r.json()
out = []
for v in get(f'/apps/{APP}/appStoreVersions', limit=10)['data']:
    a = v['attributes']
    b = get(f"/appStoreVersions/{v['id']}/build").get('data') or {}
    out.append(f"버전 {a['versionString']} | {a['appStoreState']} | 빌드 {(b.get('attributes') or {}).get('version', '-')} | {a.get('createdDate','')[:10]}")
for i in get(f'/apps/{APP}/appInfos')['data']:
    st = i['attributes'].get('appStoreState') or i['attributes'].get('state')
    names = [f"{l['attributes']['locale']}={l['attributes'].get('name')}" for l in get(f"/appInfos/{i['id']}/appInfoLocalizations")['data']]
    out.append(f"앱 정보 {st}: " + ', '.join(names))
for r in get(f'/apps/{APP}/customerReviews', sort='-createdDate', limit=10).get('data', []):
    a = r['attributes']; out.append(f"리뷰 {a['rating']}점 {a['createdDate'][:10]} {a.get('title','')} / {a.get('body','')[:150]}")
print('\n'.join(out)); open(os.environ.get('OUT', 'status.log'), 'w').write('\n'.join(out) + '\n')
