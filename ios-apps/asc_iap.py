#!/usr/bin/env python3
"""앱 안 상품 등록 (설정: ios-apps/iap.json). 여러 번 돌려도 같은 결과. 심사 제출은 하지 않아요."""
import hashlib, json, os, time, jwt, requests
A = 'https://api.appstoreconnect.apple.com'
C = json.load(open('ios-apps/iap.json')); out = []
def log(*a):
    s = ' '.join(map(str, a)); print(s, flush=True); out.append(s)
    open(os.environ.get('OUT', 'iap.log'), 'w').write('\n'.join(out) + '\n')
now = int(time.time())
tok = jwt.encode({'iss': os.environ['ASC_ISSUER_ID'], 'iat': now, 'exp': now + 1100, 'aud': 'appstoreconnect-v1'},
                 os.environ['ASC_KEY_P8'].strip(), algorithm='ES256', headers={'kid': os.environ['ASC_KEY_ID'], 'typ': 'JWT'})
S = requests.Session(); S.headers.update({'Authorization': f'Bearer {tok}', 'Content-Type': 'application/json'})
def call(m, p, body=None, miss=False, **params):
    r = S.request(m, p if p.startswith('http') else A + p, params=params or None, data=json.dumps(body) if body else None, timeout=120)
    if miss and r.status_code == 404: return None
    if r.status_code >= 300: raise RuntimeError(f'[{r.status_code}] {m} {p}\n{r.text[:1500]}')
    return r.json() if r.text else {}
def rel(t, i): return {'data': {'type': t, 'id': i}}
def step(name, f):
    try: f()
    except Exception as e: log('실패:', name, '|', e); bad.append(name)
bad = []
app = call('GET', f"/v1/apps/{C['app_id']}")['data']['attributes']
assert app['bundleId'] == C['bundle'], app['bundleId']
log('앱:', app['name'], app['bundleId'])
have = call('GET', f"/v1/apps/{C['app_id']}/inAppPurchasesV2", limit=50)['data']
x = next((i for i in have if i['attributes']['productId'] == C['product_id']), None)
if not x:
    x = call('POST', '/v2/inAppPurchases', {'data': {'type': 'inAppPurchases', 'attributes': {'name': C['ref_name'], 'productId': C['product_id'],
        'inAppPurchaseType': 'NON_CONSUMABLE', 'reviewNote': C['review_note']}, 'relationships': {'app': rel('apps', C['app_id'])}}})['data']; log('상품 만듦')
I = x['id']; me = rel('inAppPurchases', I)
def locs():
    old = {l['attributes']['locale']: l for l in call('GET', f'/v2/inAppPurchases/{I}/inAppPurchaseLocalizations')['data']}
    for k, (n, d) in C['loc'].items():
        if k in old:
            a = old[k]['attributes']
            if (a['name'], a['description']) != (n, d): call('PATCH', f"/v1/inAppPurchaseLocalizations/{old[k]['id']}", {'data': {'type': 'inAppPurchaseLocalizations', 'id': old[k]['id'], 'attributes': {'name': n, 'description': d}}})
        else: call('POST', '/v1/inAppPurchaseLocalizations', {'data': {'type': 'inAppPurchaseLocalizations', 'attributes': {'locale': k, 'name': n, 'description': d}, 'relationships': {'inAppPurchaseV2': me}}})
        log('이름·설명:', k, n, '/', d)
def price():
    ids = {}
    for t, want in C['prices'].items():
        j = call('GET', f'/v2/inAppPurchases/{I}/pricePoints', **{'filter[territory]': t, 'limit': 8000}); near = []
        while j:
            for p in j['data']:
                v = float(p['attributes']['customerPrice']); near.append(v)
                if v == want: ids[t] = p['id']
            nx = j.get('links', {}).get('next'); j = call('GET', nx) if nx and t not in ids else None
        if t not in ids: raise RuntimeError(f'{t} {want} 가격 없음, 가까운 값 {sorted(near, key=lambda v: abs(v - want))[:5]}')
    inc = [{'type': 'inAppPurchasePrices', 'id': '${p%d}' % n, 'attributes': {'startDate': None}, 'relationships': {'inAppPurchaseV2': me, 'inAppPurchasePricePoint': rel('inAppPurchasePricePoints', i)}} for n, i in enumerate(ids.values())]
    call('POST', '/v1/inAppPurchasePriceSchedules', {'data': {'type': 'inAppPurchasePriceSchedules', 'relationships': {'inAppPurchase': me, 'baseTerritory': rel('territories', C['base']),
        'manualPrices': {'data': [{'type': 'inAppPurchasePrices', 'id': i['id']} for i in inc]}}}, 'included': inc})
    j = call('GET', f'/v1/inAppPurchasePriceSchedules/{I}/manualPrices', include='inAppPurchasePricePoint,territory', limit=50)
    log('가격:', [(i['id'], ) if i['type'] == 'territories' else i['attributes'].get('customerPrice') for i in j.get('included', [])])
def avail():
    ts = [t['id'] for t in call('GET', '/v1/territories', limit=200)['data']]
    call('POST', '/v1/inAppPurchaseAvailabilities', {'data': {'type': 'inAppPurchaseAvailabilities', 'attributes': {'availableInNewTerritories': True},
        'relationships': {'inAppPurchase': me, 'availableTerritories': {'data': [{'type': 'territories', 'id': t} for t in ts]}}}}); log('판매 가능 지역:', len(ts), '곳 (앱이 나온 나라에서만 보임)')
def shot():
    s = call('GET', f'/v2/inAppPurchases/{I}/appStoreReviewScreenshot', miss=True); d = open(C['shot'], 'rb').read(); md = hashlib.md5(d).hexdigest()
    if s and s.get('data'):
        if s['data']['attributes'].get('sourceFileChecksum') == md: return log('심사용 사진: 그대로')
        call('DELETE', f"/v1/inAppPurchaseAppStoreReviewScreenshots/{s['data']['id']}")
    s = call('POST', '/v1/inAppPurchaseAppStoreReviewScreenshots', {'data': {'type': 'inAppPurchaseAppStoreReviewScreenshots', 'attributes': {'fileName': 'pay.png', 'fileSize': len(d)}, 'relationships': {'inAppPurchaseV2': me}}})['data']
    for o in s['attributes']['uploadOperations']:
        requests.request(o['method'], o['url'], headers={h['name']: h['value'] for h in o.get('requestHeaders', [])}, data=d[o['offset']:o['offset'] + o['length']], timeout=120).raise_for_status()
    call('PATCH', f"/v1/inAppPurchaseAppStoreReviewScreenshots/{s['id']}", {'data': {'type': 'inAppPurchaseAppStoreReviewScreenshots', 'id': s['id'], 'attributes': {'uploaded': True, 'sourceFileChecksum': md}}}); log('심사용 사진 올림')
for n, f in (('이름', locs), ('가격', price), ('지역', avail), ('사진', shot)): step(n, f)
time.sleep(20)
a = call('GET', f'/v2/inAppPurchases/{I}')['data']['attributes']; log('상태:', a['productId'], a['inAppPurchaseType'], a['state'])
raise SystemExit(1 if bad else 0)
