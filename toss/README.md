# 장실 토스 미니앱(앱인토스) 빌드

원본 웹앱(이 저장소 루트)을 복사해 토스용으로 고친 뒤 `jangsil.ait` 를 만든다. 원본은 건드리지 않는다.

```
cd toss
npm install
python3 scripts/prepare.py ..   # src/ 에 토스용 복사본 생성
npx ait build                   # jangsil.ait 생성 → 앱인토스 콘솔 '앱 출시'에 올림
```

토스용으로 바뀌는 것 (scripts/prepare.py)
- 화장실 그림·소리 없는 모드(아이폰 앱과 같음), 서비스워커·설치 안내 없음
- Leaflet 지도는 CDN 대신 번들에 포함 (외부 코드 실행 금지)
- 화장실 데이터는 https://linkcleaning.github.io/ddong-korea/public/data/ 에서 읽음 (번들 작게, 매일 새 데이터)
- 위치: 토스 SDK Device.getLocation (처음엔 이미 허락한 경우만, '내 위치 다시 찾기'를 눌러야 권한 요청)
- 길안내·메일·전화 링크: 토스 SDK Device.openURL
- 문의는 이메일만 (카카오 오픈채팅 링크 숨김)
