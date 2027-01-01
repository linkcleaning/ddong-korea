import { DICT, LANG_LABELS, HTML_LANG } from "./i18n.js";
import { icon, mascotSvg, PIN_HTML, PIN_HTML_CLEAN } from "./icons.js";
import { SOS, PHRASES } from "./sos.js";

// ---------- 실행 환경 ----------
// 아이폰 App Store 앱(PWAShell)인지 확인. 애플 심사(지침 1.1) 때문에 아이폰 앱에서는
// 똥 캐릭터·소리·표현을 모두 빼고 화장실 그림으로 보여 줍니다. (구글 앱·웹은 그대로)
const IS_IOS_APP = /PWAShell/.test(navigator.userAgent) || /(?:^|;\s*)app-platform=iOS/.test(document.cookie);
const IS_IOS = IS_IOS_APP || /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const CLEAN = IS_IOS_APP;
const PIN = CLEAN ? PIN_HTML_CLEAN : PIN_HTML;
const APP_NAME = "장실"; // 앱 이름은 구글·아이폰·웹 모두 '장실' (똥글이 캐릭터·소리는 아이폰 앱에서만 숨김)
const iosName = () => (state.lang === "ko" ? "장실" : "Jangsil"); // 앱 이름 (한국어 외에는 영문)
if (CLEAN) document.documentElement.classList.add("ios-app");

// ---------- 상태 ----------
const SEOUL_CITY_HALL = { lat: 37.5663, lng: 126.9779 };
const LS = { lang: "ddong-korea-language", reviews: "ddong-korea-community-reviews", ratings: "ddong-korea-ratings" };
const DATA_DIR = "public/data/";
const PAGE = 10;

const store = {
  get(k, fb) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const state = {
  lang: (() => { const s = store.get(LS.lang, null); return DICT[s] ? s : "ko"; })(),
  view: "list",
  query: "",
  filter: "all",
  region: "all",       // 시·군·구 칩
  sido: "near",        // "near"(내 주변) 또는 시·도 이름(seoul, busan ...)
  sidoOpen: false,     // 시·도 칩 펼침
  index: null,         // public/data/index.json
  nearSlugs: [],       // 내 위치 둘레의 시·도들
  loading: false,
  toilets: [],
  meta: null,
  loadError: null,
  selectedId: null,
  user: { ...SEOUL_CITY_HALL },
  locStatus: "locating",
  shown: PAGE,
  reviews: store.get(LS.reviews, {}),
  ratings: store.get(LS.ratings, {}),
};

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function t(path) {
  const v = path.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), DICT[state.lang]);
  if (typeof v === "string") return v;
  const ko = path.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), DICT.ko);
  return typeof ko === "string" ? ko : path;
}

// ---------- 계산 ----------
function distanceKm(a, b) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(a.lat * r) * Math.cos(b.lat * r);
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
function travel(to) {
  const m = Math.max(10, Math.round(distanceKm(state.user, to) * 1000));
  const route = m * 1.18;
  const walk = Math.max(1, Math.ceil(route / 75));
  const drive = Math.max(1, Math.ceil(route / 430));
  const mode = route <= 1300 ? "walk" : "drive";
  const dist = m < 1000 ? `${Math.round(m / 10) * 10}${t("common.meters")}` : `${(m / 1000).toFixed(1)}${t("common.km")}`;
  return { dist, mode, walk: `${walk}${t("detail.minutes")} ${t("detail.walk")}`, drive: `${drive}${t("detail.minutes")} ${t("detail.drive")}` };
}
function seoulMinutes() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  return Number(parts.find((p) => p.type === "hour")?.value ?? 0) * 60 + Number(parts.find((p) => p.type === "minute")?.value ?? 0);
}
function isOpenNow(x) {
  if (x.status === "maintenance" || x.status === "closed") return false;
  if (x.open24h) return true;
  const ms = [...String(x.hours || "").matchAll(/(\d{1,2})\s*[:시]?\s*(\d{2})?\s*분?\s*[~\-–]\s*(\d{1,2})\s*[:시]?\s*(\d{2})?/g)];
  if (!ms.length) return null;
  const now = seoulMinutes();
  return ms.some((m) => {
    const s = Number(m[1]) * 60 + Number(m[2] || 0), e = Number(m[3]) * 60 + Number(m[4] || 0);
    if (s > 24 * 60 || e > 24 * 60) return false;
    return e >= s ? now >= s && now <= e : now >= s || now <= e;
  });
}
function statusOf(x) {
  const open = isOpenNow(x);
  if (x.status === "maintenance") return { label: t("detail.maintenance"), cls: "b-closed", txt: "t-closed", open };
  if (x.open24h) return { label: t("facilities.open24h"), cls: "b-open", txt: "t-open", open };
  if (open === true) return { label: t("detail.open"), cls: "b-open", txt: "t-open", open };
  if (open === false) return { label: t("detail.closed"), cls: "b-closed", txt: "t-closed", open };
  return { label: t("detail.limited"), cls: "b-limited", txt: "t-limited", open };
}
const flagCls = (v) => (v === true ? "yes" : v === false ? "no" : "unk");

function filtered() {
  const q = state.query.trim().toLowerCase();
  return state.toilets
    .filter((x) => {
      if (q && ![x.name, x.address, x.lotAddress, x.type, x.org, x.provider].some((v) => String(v || "").toLowerCase().includes(q))) return false;
      if (state.region !== "all" && x.provider !== state.region) return false;
      switch (state.filter) {
        case "openNow": return isOpenNow(x) === true;
        case "open24h": return x.open24h;
        case "wheelchair": return x.wheelchair === true;
        case "diaper": return x.diaper === true;
        case "emergency": return x.bell === true;
        default: return true;
      }
    })
    .map((x) => ({ x, d: distanceKm(state.user, x) }))
    .sort((a, b) => a.d - b.d)
    .map((o) => o.x);
}

const dirUrls = (x) => {
  const name = encodeURIComponent(x.name);
  return {
    apple: `https://maps.apple.com/?daddr=${x.lat},${x.lng}&q=${name}&dirflg=w`,
    kakao: `https://map.kakao.com/link/to/${name},${x.lat},${x.lng}`,
    naver: `https://map.naver.com/p/directions/-/${x.lng},${x.lat},${name},,PLACE_POI/-/walk`,
    google: `https://www.google.com/maps/dir/?api=1&destination=${x.lat},${x.lng}&travelmode=walking`,
  };
};

// ---------- 길안내: 휴대폰에서는 지도 앱을 바로 열기 ----------
// 웹 링크를 새 창으로 열면 그 창이 앱으로 넘어간 뒤 하얀 빈 화면으로 남음.
// 그래서 휴대폰에서는 카카오맵·네이버지도 앱 주소(kakaomap://, nmap://)로 바로 열고,
// 앱이 없을 때만 1.6초 뒤 웹 지도로 이동 (같은 창이라 뒤로 가기로 돌아올 수 있음).
const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function appUrl(kind, x) {
  const name = encodeURIComponent(x.name);
  const from = state.locStatus === "found" ? `sp=${state.user.lat},${state.user.lng}&` : "";
  // 애플 기본 지도 앱 (아이폰 앱 안에서는 maps:// 로 바로, 사파리에서는 maps.apple.com 링크가 지도 앱을 엶)
  if (kind === "apple") return IS_IOS_APP ? `maps://?${state.locStatus === "found" ? `saddr=${state.user.lat},${state.user.lng}&` : ""}daddr=${x.lat},${x.lng}&q=${name}&dirflg=w` : null;
  if (kind === "kakao") return `kakaomap://route?${from}ep=${x.lat},${x.lng}&by=FOOT`;
  if (kind === "naver") return `nmap://route/walk?${state.locStatus === "found" ? `slat=${state.user.lat}&slng=${state.user.lng}&sname=${encodeURIComponent("내 위치")}&` : ""}dlat=${x.lat}&dlng=${x.lng}&dname=${name}&appname=${encodeURIComponent(location.hostname || "ddong.korea")}`;
  return null;
}
function openNav(kind, x, webUrl) {
  const app = appUrl(kind, x);
  if (!app) { location.href = webUrl; return; }
  let left = false;
  const onHide = () => { if (document.visibilityState === "hidden") { left = true; review.navAway = true; } };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", onHide);
  location.href = app;
  setTimeout(() => {
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", onHide);
    if (!left && document.visibilityState === "visible") location.href = webUrl; // 앱이 없으면 웹 지도로
  }, 1600);
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-nav]");
  if (!a || !IS_MOBILE) return;
  const x = state.toilets.find((o) => o.id === a.dataset.id);
  if (!x) return;
  e.preventDefault();
  e.stopPropagation();
  if (a.closest("#phrase-modal")) $("#phrase-modal").hidden = true;
  openNav(a.dataset.nav, x, a.href);
}, true);

// ---------- 별점·리뷰 요청 ----------
// 길안내로 지도 앱에 다녀온 게 3번째일 때 한 번만 별점을 부탁합니다.
// 아이폰 앱: 애플 기본 별점 창(SKStoreReviewController)만 사용 (애플 지침 5.6.1: 직접 만든 별점 팝업 금지)
// 구글 앱(TWA): 작은 안내 카드 → 플레이 스토어 별점 화면. 웹(사파리·크롬)에서는 묻지 않음.
const IS_ANDROID_APP = (() => {
  try {
    if (document.referrer.startsWith("android-app://com.linkdole.ddong")) sessionStorage.setItem("bb-twa", "1");
    return sessionStorage.getItem("bb-twa") === "1";
  } catch { return false; }
})();
const STORE_REVIEW = {
  ios: "itms-apps://itunes.apple.com/app/id6822303047?action=write-review",
  android: "market://details?id=com.linkdole.ddong",
};
const RV = {
  ko: { title: "장실이 도움이 되셨나요?", body: "별점 하나가 다른 분들이 장실을 찾는 데 큰 힘이 돼요.", go: "별점 남기기", later: "다음에", rateTitle: "별점으로 응원하기", rateBody: "장실이 쓸 만했다면 스토어에 별점과 한 줄 후기를 남겨 주세요." },
  en: { title: "Has Jangsil helped you?", body: "A quick rating helps other people find Jangsil.", go: "Rate the app", later: "Not now", rateTitle: "Rate Jangsil", rateBody: "If Jangsil was useful, please leave a rating and a short review in the store." },
  zh: { title: "Jangsil 对您有帮助吗？", body: "您的评分能帮助更多人找到 Jangsil。", go: "去评分", later: "以后再说", rateTitle: "为 Jangsil 评分", rateBody: "如果觉得好用，请在商店留下评分和简短评价。" },
  ja: { title: "Jangsil はお役に立ちましたか？", body: "評価をいただくと、ほかの方が Jangsil を見つけやすくなります。", go: "評価する", later: "あとで", rateTitle: "Jangsil を評価", rateBody: "便利だと感じたら、ストアで評価と短いレビューをお願いします。" },
};
const rv = (k) => (RV[state.lang] || RV.ko)[k];
const review = {
  navAway: false,
  canRate: () => IS_IOS_APP || IS_ANDROID_APP,
  hasNative: () => { try { return Boolean(window.webkit?.messageHandlers?.review); } catch { return false; } },
  openStore() { location.href = IS_IOS_APP ? STORE_REVIEW.ios : STORE_REVIEW.android; },
  maybeAsk() {
    if (!review.canRate()) return;
    const n = (store.get("bb-nav-count", 0) || 0) + 1;
    store.set("bb-nav-count", n);
    if (n < 3 || store.get("bb-review-asked", 0)) return;
    if (IS_IOS_APP) {
      if (!review.hasNative()) return; // 예전 아이폰 앱 버전: 묻지 않음
      store.set("bb-review-asked", Date.now());
      try { window.webkit.messageHandlers.review.postMessage("request"); } catch {}
      return;
    }
    store.set("bb-review-asked", Date.now());
    const m = $("#phrase-modal");
    m.innerHTML = `<div class="pm-card nav-sheet rv-card" role="document">
      <div class="rv-stars" aria-hidden="true">★★★★★</div>
      <p class="ns-title">${esc(rv("title"))}</p><p class="ns-sub">${esc(rv("body"))}</p>
      <div class="ns-list"><button type="button" class="rv-go press" data-act="rv-go">${esc(rv("go"))}</button></div>
      <button type="button" class="ns-close press" data-act="closephrase">${esc(rv("later"))}</button></div>`;
    m.hidden = false;
  },
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !review.navAway) return;
  review.navAway = false;
  setTimeout(review.maybeAsk, 900); // 지도 앱에서 돌아오고 화면이 자리 잡은 뒤
});
document.addEventListener("click", (e) => {
  const b = e.target.closest('[data-act="rv-go"], [data-act="rv-store"]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  $("#phrase-modal").hidden = true;
  review.openStore();
}, true);
function rateCard() {
  if (!review.canRate()) return "";
  return `<article class="g-card g-rate"><div class="top"><div class="g-ico c-a">${icon("star")}</div><span class="g-num">06</span></div>
    <h3>${esc(rv("rateTitle"))}</h3><p>${esc(rv("rateBody"))}</p>
    <div class="contact-list"><a class="contact-btn press rv-btn" href="#" data-act="rv-store">★ ${esc(rv("go"))}</a></div></article>`;
}

// 아이폰에서는 "길안내"를 누르면 Apple 지도·카카오맵·네이버지도 중에서 고르게 함
function openNavSheet(id) {
  const x = state.toilets.find((o) => o.id === id);
  if (!x) return;
  const u = dirUrls(x), m = $("#phrase-modal");
  m.innerHTML = `<div class="pm-card nav-sheet" role="document"><p class="ns-title">${icon("nav")}${esc(t("detail.chooseApp"))}</p><p class="ns-sub">${esc(x.name)}</p>
    <div class="ns-list">
      <a class="ns-apple press" href="${u.apple}" target="_blank" rel="noreferrer" data-nav="apple" data-id="${esc(x.id)}">${icon("map")}${esc(t("detail.apple"))}</a>
      <a class="ns-kakao press" href="${u.kakao}" target="_blank" rel="noreferrer" data-nav="kakao" data-id="${esc(x.id)}">${icon("map")}${esc(t("detail.kakao"))}</a>
      <a class="ns-naver press" href="${u.naver}" target="_blank" rel="noreferrer" data-nav="naver" data-id="${esc(x.id)}">${icon("map")}${esc(t("detail.naver"))}</a>
    </div>
    <button type="button" class="ns-close press" data-act="closephrase">${esc(t("common.close"))}</button></div>`;
  m.hidden = false;
}

// ---------- 소리 (똥글이) ----------
// 직접 녹음한 "똥!" (ddong.mp3). 아이폰·안드로이드는 앱을 나갔다 오면 소리 장치를 멈추므로
// 1) 한 번 풀어 둔 소리(버퍼)는 버리지 않고 계속 쓰고, 2) 누를 때마다 소리 장치를 깨우고,
// 3) 그래도 0.25초 안에 안 깨어나면 미리 준비해 둔 <audio>로 바로 재생합니다.
const DDONG_URL = "ddong.mp3?v=3";
let actx = null, ddongBuf = null, ddongAB = null, ddongEl = null, ddongBlobUrl = null, decoding = null;
if (!CLEAN) fetch(DDONG_URL).then((r) => r.arrayBuffer()).then((ab) => {
  ddongAB = ab;
  try { ddongBlobUrl = URL.createObjectURL(new Blob([ab], { type: "audio/mpeg" })); } catch {}
  prepareEl();
}).catch(() => {});
function prepareEl() {
  try {
    ddongEl = new Audio(ddongBlobUrl || DDONG_URL); // 파일을 메모리에 들고 있어서 인터넷이 없어도 바로 재생
    ddongEl.preload = "auto"; ddongEl.setAttribute("playsinline", "");
    ddongEl.load();
  } catch { ddongEl = null; }
}
function getCtx() {
  if (actx && actx.state !== "closed") return actx;
  try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { actx = null; }
  return actx;
}
function decodeBuf() {
  if (ddongBuf || decoding || !ddongAB || !actx) return;
  decoding = new Promise((ok) => actx.decodeAudioData(ddongAB.slice(0), (buf) => { ddongBuf = buf; ok(); }, () => ok()))
    .finally(() => { decoding = null; });
}
// 화면을 만질 때마다 소리 장치를 깨워 둠 (아이폰은 무음 소리를 한 번 내야 풀림)
function wakeAudio() {
  const c = getCtx();
  if (!c) return;
  if (c.state !== "running") {
    c.resume().catch(() => {});
    try { const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, 22050); s.connect(c.destination); s.start(0); } catch {}
  }
  decodeBuf();
}
function startBuf() { const s = actx.createBufferSource(); s.buffer = ddongBuf; s.connect(actx.destination); s.start(0); }
function playEl() {
  if (!ddongEl) prepareEl();
  try {
    ddongEl.pause(); ddongEl.currentTime = 0;
    const p = ddongEl.play();
    if (p && p.catch) p.catch(() => prepareEl()); // 다음 번엔 새로 준비한 것으로
  } catch { prepareEl(); }
}
function playDdong() {
  wakeAudio();
  const c = actx;
  if (c && ddongBuf) {
    if (c.state === "running") { try { startBuf(); return; } catch {} }
    let done = false;
    c.resume().then(() => { if (!done && c.state === "running") { done = true; try { startBuf(); } catch { playEl(); } } }).catch(() => {});
    setTimeout(() => {
      if (done) return;
      done = true;
      try { c.close(); } catch {}
      if (actx === c) actx = null; // 다음 터치 때 새 소리 장치 (풀어 둔 소리는 그대로 씀)
      playEl();
    }, 250);
    return;
  }
  playEl();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { try { actx && actx.suspend(); } catch {} }
  else if (ddongEl) { try { ddongEl.load(); } catch {} }
});
window.addEventListener("pageshow", (e) => { if (e.persisted) { try { actx && actx.close(); } catch {} actx = null; prepareEl(); } });

function playMascot(el) {
  playDdong();
  $("#live").textContent = t("mascot.sound");
  document.querySelectorAll(".mascot-btn, .mascot-round").forEach((b) => b.classList.add("speaking"));
  document.querySelectorAll(".bubble strong").forEach((s) => (s.textContent = t("mascot.sound")));
  setTimeout(() => {
    document.querySelectorAll(".speaking").forEach((b) => b.classList.remove("speaking"));
    document.querySelectorAll(".bubble strong").forEach((s) => (s.textContent = t("mascot.name")));
    $("#live").textContent = "";
  }, 560);
}

// 화장실 종류 이름 (외국어 화면에서는 번역)
const TYPE_NAMES = {
  en: { "공중화장실": "Public toilet", "개방화장실": "Open-access toilet", "간이화장실": "Portable toilet", "이동화장실": "Mobile toilet" },
  ja: { "공중화장실": "公衆トイレ", "개방화장실": "開放トイレ", "간이화장실": "簡易トイレ", "이동화장실": "移動トイレ" },
  zh: { "공중화장실": "公共厕所", "개방화장실": "开放厕所", "간이화장실": "简易厕所", "이동화장실": "移动厕所" },
};
const typeName = (v) => (v && TYPE_NAMES[state.lang]?.[v]) || v || "";

// ---------- 토스트 ----------
let toastTimer;
function toast(msg, err = false) {
  const el = $("#toast");
  el.textContent = msg; el.className = `toast${err ? " err" : ""}`; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.hidden = true), err ? 7000 : 2600);
}

// ---------- 위치 ----------
function locate(onDone) {
  if (!navigator.geolocation) { state.locStatus = "fallback"; render(); onDone?.(false); return; }
  state.locStatus = "locating"; renderList();
  navigator.geolocation.getCurrentPosition(
    (p) => { state.user = { lat: p.coords.latitude, lng: p.coords.longitude }; state.locStatus = "found"; state.shown = PAGE; updateNear(); render(); onDone?.(true); },
    () => { state.locStatus = "fallback"; updateNear(); render(); onDone?.(false); },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
  );
}

// ---------- 정적 UI ----------
function applyStaticText() {
  document.documentElement.lang = HTML_LANG[state.lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  { const an = $(".app-name"); if (an) an.textContent = iosName(); document.title = `${iosName()} · ${t("app.title")}`; }
  $("#search").placeholder = t("search.placeholder");
  $("#search").setAttribute("aria-label", t("search.label"));
  $("#search-clear").setAttribute("aria-label", t("search.clear"));
  $("#filters").setAttribute("aria-label", t("filters.label"));
  $("#lang-select").setAttribute("aria-label", t("header.language"));
  $("#map-locate").setAttribute("aria-label", t("map.locate"));
  $("#view-map").setAttribute("aria-label", t("map.label"));
  $("#bottom-nav").setAttribute("aria-label", t("app.title"));
}
function fillIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => { el.outerHTML = icon(el.dataset.icon); });
}

const FILTERS = [["openNow", "clock"], ["open24h", "clock"], ["wheelchair", "wheelchair"], ["diaper", "baby"], ["emergency", "bell"]];
const sidoName = (slug) => t(`sido.${slug}`) !== `sido.${slug}` ? t(`sido.${slug}`) : (state.index?.regions.find((r) => r.slug === slug)?.name || slug);
// 구·시·군 칩 (수집할 때 지자체 코드로 정해 둔 이름)
function districtList() {
  const best = new Map();
  for (const x of state.toilets) {
    if (!x.provider) continue;
    const d = distanceKm(state.user, x);
    if (!best.has(x.provider) || d < best.get(x.provider)) best.set(x.provider, d);
  }
  // 내 주변: 가까운 구·시·군부터 / 시·도를 고르면: 가나다순
  if (state.sido !== "near") return [...best.keys()].sort((a, b) => a.localeCompare(b, "ko"));
  return [...best.entries()].sort((a, b) => a[1] - b[1]).slice(0, 8).map(([n]) => n); // 내 주변은 가까운 8곳만
}
function renderFilters() {
  const regions = state.index?.regions || [];
  const districts = districtList();
  const allOn = state.filter === "all" && state.region === "all";
  // 시·도: 평소엔 [내 주변] [고른 시·도] [지역 고르기 ▾] 한 줄, 누르면 전체 시·도가 아래로 펼쳐짐
  const picked = state.sido !== "near" ? `<button type="button" class="chip chip-sido" data-sido="${esc(state.sido)}" aria-pressed="true">${esc(sidoName(state.sido))}</button>` : "";
  const toggle = `<button type="button" class="chip chip-toggle" data-act="sidoToggle" aria-expanded="${state.sidoOpen}">${esc(t(state.sidoOpen ? "filters.fold" : "filters.pickRegion"))} ${state.sidoOpen ? "▴" : "▾"}</button>`;
  $("#filters").innerHTML = `<div class="chip-row chip-wrap" id="sido-row"><button type="button" class="chip chip-sido" data-sido="near" aria-pressed="${state.sido === "near"}">${icon("locate")}${esc(t("filters.near"))}</button>`
    + (state.sidoOpen
      ? regions.map((r) => `<button type="button" class="chip chip-sido" data-sido="${esc(r.slug)}" aria-pressed="${state.sido === r.slug}">${esc(sidoName(r.slug))}</button>`).join("") + toggle
      : picked + toggle)
    + `</div><div class="chip-row chip-wrap"><button type="button" class="chip" data-filter="all" aria-pressed="${allOn}">${icon("sparkles")}${esc(t("filters.all"))}</button>`
    + districts.map((v) => `<button type="button" class="chip chip-region" data-region="${esc(v)}" aria-pressed="${state.region === v}">${esc(v)}</button>`).join("")
    + `</div><div class="chip-row no-scrollbar">`
    + FILTERS.map(([k, ic]) => `<button type="button" class="chip chip-sm" data-filter="${k}" aria-pressed="${state.filter === k}">${icon(ic)}${esc(t(`filters.${k}`))}</button>`).join("")
    + `</div>`;
}
function renderNav() {
  const items = [["list", "house"], ["map", "map"], ["sos", "siren"], ["guide", "info"]];
  $("#bottom-nav").innerHTML = `<div class="nav-grid">${items.map(([k, ic]) => `<button type="button" class="nav-btn" data-view="${k}" ${state.view === k ? 'aria-current="page"' : ""}>${icon(ic)}${esc(k === "sos" ? "SOS" : t(`nav.${k}`))}</button>`).join("")}</div>`;
}

// ---------- 목록 ----------
function nearestCard(x) {
  if (!x) return "";
  const tr = travel(x), st = statusOf(x), u = dirUrls(x);
  const locLabel = state.locStatus === "found" ? t("list.locationReady") : state.locStatus === "locating" ? t("list.locating") : t("list.locationFallback");
  const statusLabel = x.open24h ? t("facilities.open24h") : st.open === true ? t("detail.open") : st.open === false ? t("detail.closed") : t("detail.unknownStatus");
  return `<section class="nearest" aria-labelledby="nearest-title">
    <div class="glow1"></div><div class="glow2"></div>
    <div class="n-top">
      <div class="pills"><button type="button" class="pill pill-loc press" data-act="locate" aria-label="${esc(t("list.refreshLocation"))}">${icon("refresh")}${esc(t("list.currentLocation"))}</button><span class="pill loc-st ${state.locStatus}"><span class="dot ${state.locStatus}"></span>${esc(state.locStatus === "found" ? t("list.locOk") : state.locStatus === "locating" ? t("list.locWait") : t("list.locFail"))}</span><span class="pill pill-orange">${esc(t("list.firstChoice"))}</span></div>
    </div>
    <p class="eyebrow">${esc(t("list.nearestEyebrow"))}</p>
    <h2 id="nearest-title">${esc(t("list.nearestNow"))}</h2>
    <button type="button" class="n-card press" data-open="${esc(x.id)}">
      <div class="n-head"><div class="n-ico">${icon("route")}</div><div><h3>${esc(x.name)}</h3><p>${esc(x.address)}</p></div></div>
      <div class="n-route">
        <div class="n-rail" aria-hidden="true"><span class="a"></span><span class="l"></span><span class="b"></span></div>
        <p class="n-from">${esc(t("list.fromMyLocation"))}</p>
        <p class="n-time">${esc(tr.mode === "walk" ? tr.walk : tr.drive)} <span>· ${esc(tr.dist)}</span></p>
        <p class="n-meta"><span>${icon("clock")}${esc(statusLabel)}</span>${x.wheelchair ? `<span>${icon("wheelchair")}${esc(t("filters.wheelchair"))}</span>` : ""}</p>
      </div>
    </button>
    ${state.locStatus === "fallback" ? `<button type="button" class="n-retry press" data-act="locate">${icon("refresh")}${esc(t("list.retryLocation"))}</button>` : ""}
    <div class="n-actions">
      ${IS_IOS
        ? `<button type="button" class="n-go press" data-act="navsheet" data-id="${esc(x.id)}">${icon("nav")}${esc(t("list.startNavigation"))}</button>`
        : `<a class="n-go press" href="${u.kakao}" target="_blank" rel="noreferrer" data-nav="kakao" data-id="${esc(x.id)}">${icon("nav")}${esc(t("list.startNavigation"))}</a>`}
      <button type="button" class="n-map press" data-showmap="${esc(x.id)}" aria-label="${esc(t("list.viewOnMap"))}" title="${esc(t("list.viewOnMap"))}">${icon("map")}</button>
    </div>
  </section>`;
}

function avgFor(id) {
  const rs = state.reviews[id] || [];
  return rs.length ? rs.reduce((s, r) => s + r.rating, 0) / rs.length : null;
}

function cardHtml(x, i) {
  const tr = travel(x), st = statusOf(x), avg = avgFor(x.id);
  const timeLabel = x.open24h ? "24H" : st.open === true ? t("detail.open") : st.open === false ? t("detail.closed") : t("detail.unknownStatus");
  const fac = [["wheelchair", x.wheelchair, "facilities.wheelchair"], ["baby", x.diaper, "facilities.diaper"], ["bell", x.bell, "facilities.emergency"]]
    .filter(([, v]) => v === true).map(([ic, , k]) => `<span class="fi-s" title="${esc(t(k))}">${icon(ic)}</span>`).join("");
  return `<button type="button" class="card" data-open="${esc(x.id)}" aria-label="${esc(x.name)} — ${esc(t("list.openDetails"))}">
    <span class="rank ${i === 0 ? "first" : ""}">${i + 1}</span>
    <span class="c-body">
      <span class="c-name">${esc(x.name)}</span>
      <span class="c-meta">
        <span class="t-green">${esc(tr.mode === "walk" ? tr.walk : tr.drive)} · ${esc(tr.dist)}</span>
        <span class="${st.txt}">${esc(timeLabel)}</span>
        ${avg ? `<span class="t-star">★${avg.toFixed(1)}</span>` : ""}
      </span>
    </span>
    <span class="c-fac">${fac}</span>
    ${icon("chevron", "ic c-chev")}
  </button>`;
}

function renderList() {
  const el = $("#view-list");
  if (state.loadError) {
    el.innerHTML = `<div class="wrap status-msg">${icon("database", "ic")}<div>${esc(t("data.error"))}</div><p>${esc(state.loadError)}</p></div>`;
    return;
  }
  if (!state.toilets.length) { el.innerHTML = `<div class="wrap status-msg">${esc(state.index && !state.loading && state.locStatus !== "locating" ? t("data.missing") : t("data.loading"))}</div>`; return; }
  const list = filtered();
  const nearest = list.find((x) => isOpenNow(x) === true) ?? list[0] ?? null;
  const shown = list.slice(0, state.shown);
  el.innerHTML = `<div class="wrap">
    ${nearestCard(nearest)}
    <div class="list-head">
      <h2 id="list-title">${esc(t("list.title"))}</h2>
      <span class="count-pill">${list.length.toLocaleString()} ${esc(t("search.results"))}</span>
    </div>
    ${list.length === 0 ? `<div class="empty">${icon("pin")}<p>${esc(t("search.noResults"))}</p></div>`
      : `<div class="cards">${shown.map(cardHtml).join("")}</div>${list.length > shown.length ? `<button type="button" class="more-btn press" data-act="more">${esc(t("common.more"))} (${(list.length - shown.length).toLocaleString()})</button>` : ""}`}
  </div>`;
}

// ---------- 지도 ----------
let heading = null, headingOn = false, headingRaf = 0;
let map = null, cluster = null, userMarker = null, markerById = new Map(), tileErrors = 0, tilesOk = false;
const hasLeaflet = () => typeof window.L !== "undefined" && typeof window.L.markerClusterGroup === "function";

function initMap() {
  if (map || !hasLeaflet()) return;
  map = L.map("map", { zoomControl: true, attributionControl: true, preferCanvas: false }).setView([state.user.lat, state.user.lng], 13);
  const tiles = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, subdomains: "abc", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  tiles.on("tileload", () => { tilesOk = true; $("#map-fallback").hidden = true; });
  tiles.on("tileerror", () => { if (!tilesOk && ++tileErrors > 6) renderFallback(); });
  cluster = L.markerClusterGroup({
    showCoverageOnHover: false, maxClusterRadius: 56, spiderfyOnMaxZoom: true, chunkedLoading: true, disableClusteringAtZoom: 18,
    iconCreateFunction: (c) => {
      const n = c.getChildCount(), s = n < 10 ? 40 : n < 50 ? 46 : 54;
      return L.divIcon({ html: `<div class="cluster" style="width:${s}px;height:${s}px">${n}</div>`, className: "marker-cluster", iconSize: [s, s] });
    },
  });
  map.addLayer(cluster);
  setTimeout(() => { if (!tilesOk) renderFallback(); }, 9000);
}

function pinIcon(sel) {
  return L.divIcon({ html: PIN, className: `pin-icon${sel ? " sel" : ""}`, iconSize: [42, 46], iconAnchor: [14, 44] });
}

function renderMap() {
  const list = filtered();
  $("#map-count").textContent = `${list.length.toLocaleString()} ${t("map.officialCount")}`;
  if (!hasLeaflet()) { renderFallback(); return; }
  initMap();
  map.invalidateSize();
  cluster.clearLayers(); markerById.clear();
  const markers = list.map((x) => {
    const m = L.marker([x.lat, x.lng], { icon: pinIcon(x.id === state.selectedId), title: x.name, alt: `${x.name} — ${t("map.toiletMarker")}`, keyboard: true });
    m.on("click", () => select(x.id, false));
    markerById.set(x.id, m);
    return m;
  });
  cluster.addLayers(markers);
  if (userMarker) userMarker.remove();
  userMarker = L.marker([state.user.lat, state.user.lng], { icon: L.divIcon({ html: '<div class="user-pos"><div class="user-cone"></div><div class="user-dot"></div></div>', className: "", iconSize: [64, 64], iconAnchor: [32, 32] }), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
  applyHeading();
  startHeading(false);
  if (!$("#map-fallback").hidden) renderFallback();
}

function focusOnMap(x) {
  if (!map) return;
  const m = markerById.get(x.id);
  if (m && cluster) cluster.zoomToShowLayer(m, () => map.panTo([x.lat, x.lng]));
  else map.setView([x.lat, x.lng], Math.max(map.getZoom(), 16));
}

function renderFallback() {
  const fb = $("#map-fallback");
  const list = filtered();
  const cells = new Map();
  // 가까운 화장실 300곳의 범위로 간단 지도를 그려요
  const near = list.slice(0, 300);
  const lats = near.map((x) => x.lat), lngs = near.map((x) => x.lng);
  const minLat = Math.min(...lats, state.user.lat), maxLat = Math.max(...lats, state.user.lat) + 1e-6;
  const minLng = Math.min(...lngs, state.user.lng), maxLng = Math.max(...lngs, state.user.lng) + 1e-6;
  near.forEach((x) => { const k = `${Math.floor(((x.lng - minLng) / (maxLng - minLng)) * 6)}:${Math.floor(((x.lat - minLat) / (maxLat - minLat)) * 5)}`; if (!cells.has(k)) cells.set(k, x); });
  const picks = [...cells.values()].slice(0, 24);
  const pinSvg = PIN.match(/<svg[\s\S]*?<\/svg>/)[0];
  fb.innerHTML = `${picks.map((x) => {
    const left = 8 + ((x.lng - minLng) / (maxLng - minLng)) * 84;
    const top = 24 + ((maxLat - x.lat) / (maxLat - minLat)) * 52;
    return `<button type="button" class="fb-pin press" data-open="${esc(x.id)}" style="left:${Math.min(92, Math.max(8, left))}%;top:${Math.min(76, Math.max(24, top))}%" aria-label="${esc(x.name)} — ${esc(t("map.toiletMarker"))}">${pinSvg}</button>`;
  }).join("")}<div class="fb-note">${esc(t("map.offline"))}</div>`;
  fb.hidden = false;
}

let mapToastTimer;
function mapToast(msg) {
  const el = $("#map-toast");
  el.innerHTML = `${icon("nav")}${esc(msg)}`; el.hidden = false;
  clearTimeout(mapToastTimer); mapToastTimer = setTimeout(() => (el.hidden = true), 3500);
}

// ---------- 상세 ----------
function flag(ic, label, v) {
  const st = v === true ? t("common.available") : v === false ? t("common.unavailable") : t("common.unknown");
  return `<div class="flag ${flagCls(v)}">${icon(ic)}<span class="n">${esc(label)}</span><span class="st">${esc(st)}</span></div>`;
}

function renderDrawer() {
  const el = $("#drawer");
  const x = state.toilets.find((o) => o.id === state.selectedId);
  if (!x) { el.hidden = true; el.innerHTML = ""; return; }
  const tr = travel(x), st = statusOf(x), u = dirUrls(x);
  const reviews = state.reviews[x.id] || [];
  const avg = avgFor(x.id);
  const myRating = state.ratings[x.id] || 0;
  const tip = t("detail.tipTemplate").replace("{type}", typeName(x.type) || (state.lang === "ko" ? "공공" : "public"));
  const separated = x.unisex === null || x.unisex === undefined ? null : !x.unisex;
  el.innerHTML = `
    <div class="grabber" aria-hidden="true"></div>
    <div class="d-top">
      <div>
        <div class="d-badges">
          <span class="badge-s ${st.cls}"><span class="dot"></span>${esc(st.label)}</span>
          <span class="badge-s b-official">${esc(t("common.official"))}</span>
          ${x.type ? `<span class="badge-s b-olle">${esc(typeName(x.type))}</span>` : ""}
        </div>
        <h2 id="drawer-title">${esc(x.name)}</h2>
        <p class="d-addr">${esc(x.address)}${x.lotAddress ? `<br><small>${esc(x.lotAddress)}</small>` : ""}</p>
      </div>
      <button type="button" class="d-close press" data-act="close" aria-label="${esc(t("common.close"))}">${icon("x")}</button>
    </div>
    <div class="d-grid2">
      <div class="d-box box-green">${icon("pin")}<p class="lb">${esc(state.locStatus === "found" ? t("detail.distance") : t("detail.distanceFallback"))}</p><p class="v">${esc(tr.mode === "walk" ? tr.walk : tr.drive)} · ${esc(tr.dist)}</p><p class="s">${esc(tr.mode === "walk" ? tr.drive : tr.walk)} ${esc(t("detail.estimate"))}</p></div>
      <div class="d-box box-warm">${icon("clock")}<p class="lb">${esc(t("detail.hours"))}</p><p class="v">${esc(x.hours || t("common.unknown"))}</p></div>
    </div>
    ${photoSection(x)}
    <div class="tip">${icon("info")}<div><b>${esc(t("detail.microTip"))}</b><p>${esc(tip)}</p></div></div>
    <div class="sec"><h3>${icon("wheelchair")}${esc(t("detail.facilities"))}</h3><div class="flags">
      ${flag("wheelchair", t("facilities.wheelchair"), x.wheelchair)}
      ${flag("users", t("facilities.genderSeparated"), separated)}
      ${flag("baby", t("facilities.diaper"), x.diaper)}
      ${flag("baby", t("facilities.toddlerSeat"), x.child)}
      ${flag("sparkles", t("facilities.toiletPaper"), null)}
      ${flag("sparkles", t("facilities.bidet"), null)}
    </div></div>
    <div class="sec"><h3>${icon("shield")}${esc(t("detail.safety"))}</h3><div class="flags">
      ${flag("bell", t("facilities.emergency"), x.bell)}
      ${flag("camera", t("facilities.cctv"), x.cctv)}
      ${flag("shieldCheck", t("facilities.emergencyLinked"), null)}
      ${flag("shieldCheck", t("facilities.illegalCamera"), null)}
      ${flag("shield", t("facilities.safetyMirror"), null)}
    </div>
    <div class="sos"><a href="tel:112">${icon("phone")}112</a><a href="tel:119">${icon("phone")}119</a></div></div>
    ${countSection(x)}
    <div class="rating">
      <div class="r-row">
        <div><p class="lb">${esc(t("detail.cleanliness"))}</p>
          ${avg ? `<p class="r-avg">${icon("star", "ic star-fill")}${avg.toFixed(1)} <small>(${reviews.length} ${esc(t("detail.reviews"))})</small></p>` : `<p class="r-none">${esc(t("detail.noReviews"))}</p>`}
        </div>
        <div style="text-align:right"><p class="lb" style="margin-bottom:4px">${esc(t("detail.yourRating"))}</p>
          <div class="stars" role="group" aria-label="${esc(t("detail.yourRating"))}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-rate="${n}" class="${n <= myRating ? "on" : ""}" aria-label="${n} ${esc(t("detail.rate"))}">${icon("star")}</button>`).join("")}</div>
        </div>
      </div>
      <form class="r-form" id="review-form"><input id="review-text" maxlength="90" placeholder="${esc(t("detail.reviewPlaceholder"))}" aria-label="${esc(t("detail.cleanliness"))}" /><button type="submit" class="press" aria-label="${esc(t("detail.submitReview"))}">${icon("send")}</button></form>
      <p class="r-note">${esc(t("detail.reviewLocal"))}</p>
      ${reviews.length ? `<div class="r-list">${reviews.slice(0, 3).map((r) => `<div>${icon("message")}<p><b>★ ${r.rating}</b>${esc(r.text)}</p></div>`).join("")}</div>` : ""}
    </div>
    <div class="sec"><h3>${icon("nav")}${esc(t("detail.directions"))}</h3><div class="dirs${IS_IOS ? " with-apple" : ""}">
      ${IS_IOS ? `<a class="dir-apple press" href="${u.apple}" target="_blank" rel="noreferrer" data-nav="apple" data-id="${esc(x.id)}">${icon("map")}${esc(t("detail.apple"))}</a>` : ""}
      <a class="dir-kakao press" href="${u.kakao}" target="_blank" rel="noreferrer" data-nav="kakao" data-id="${esc(x.id)}">${esc(t("detail.kakao"))}${icon("external")}</a>
      <a class="dir-naver press" href="${u.naver}" target="_blank" rel="noreferrer" data-nav="naver" data-id="${esc(x.id)}">${esc(t("detail.naver"))}${icon("external")}</a>
      <a class="dir-google press" href="${u.google}" target="_blank" rel="noreferrer">${esc(t("detail.google"))}${icon("external")}</a>
    </div></div>
    <div class="mgmt">${icon("building")}<span>${esc(x.org || t("common.unknown"))}</span>${x.tel ? `<a href="tel:${esc(x.tel.replace(/[^\d+]/g, ""))}">${esc(x.tel)}</a>` : ""}</div>
    ${x.geocoded ? `<p class="geo-note">${icon("info")}${esc(t("detail.geocoded"))}</p>` : ""}
    <div class="d-foot"><span>${icon("calendar")}${esc(t("detail.updated"))} ${esc(x.ref || state.meta?.referenceDate || "-")}</span><button type="button" data-act="report">${esc(t("detail.report"))}</button></div>`;
  el.hidden = false;
  el.scrollTop = 0;
  loadPhotos(x);
}

// 칸 수 (남 대변기 · 남 소변기 · 여 대변기 · 장애인용)
function countSection(x) {
  const c = x.toilets;
  if (!c || !c.some((n) => n > 0)) return "";
  const acc = x.disabledFixtures ? x.disabledFixtures[0] + x.disabledFixtures[2] : 0;
  const cell = (label, n) => `<div class="flag ${n > 0 ? "yes" : "unk"}">${icon("users")}<span class="n">${esc(label)}</span><span class="st">${n}${esc(t("count.unit"))}</span></div>`;
  return `<div class="sec"><h3>${icon("users")}${esc(t("count.title"))}</h3><div class="flags">
    ${cell(t("count.maleToilet"), c[0])}${cell(t("count.maleUrinal"), c[1])}${cell(t("count.femaleToilet"), c[2])}${acc ? cell(t("count.accessible"), acc) : ""}
  </div></div>`;
}

function select(id, scrollMap = true) {
  state.selectedId = id;
  renderDrawer();
  if (state.view === "map" && map) {
    markerById.forEach((m, mid) => m.setIcon(pinIcon(mid === id)));
    const x = state.toilets.find((o) => o.id === id);
    if (x && scrollMap) focusOnMap(x);
    else if (x) map.panTo([x.lat, x.lng]);
  }
}

// ---------- 문의하기 (문의·광고·정보 수정) ----------
// 연락처는 여기 한 곳만 바꾸면 됩니다. 비워 둔 항목은 화면에 나오지 않습니다.
const CONTACT = {
  email: "linkdole@naver.com",
  kakao: "https://open.kakao.com/o/sQvbNPRi", // 카카오톡 오픈채팅 (Ddong 공중화장실 앱 문의방)
  phone: "",      // 예: "010-0000-0000"
};
const hasContact = () => Boolean(CONTACT.email || CONTACT.kakao || CONTACT.phone);
function contactCard(subject = "") {
  if (!hasContact()) return "";
  const subj = encodeURIComponent(`[${APP_NAME}] ${subject || t("guide.contactTitle")}`);
  return `<article class="g-card g-contact" id="contact"><div class="top"><div class="g-ico c-e">${icon("message")}</div><span class="g-num">05</span></div>
    <h3>${esc(t("guide.contactTitle"))}</h3><p>${esc(t("guide.contactBody"))}</p>
    <div class="contact-list">
      ${CONTACT.kakao ? `<a class="contact-btn kakao press" href="${esc(CONTACT.kakao)}" target="_blank" rel="noreferrer">${icon("message")}${esc(t("guide.contactKakao"))}</a>` : ""}
      ${CONTACT.email ? `<a class="contact-btn press" href="mailto:${esc(CONTACT.email)}?subject=${subj}">${icon("send")}${esc(t("guide.contactEmail"))}</a>` : ""}
      ${CONTACT.phone ? `<a class="contact-btn press" href="tel:${esc(CONTACT.phone.replace(/[^\d+]/g, ""))}">${icon("phone")}${esc(CONTACT.phone)}</a>` : ""}
    </div></article>`;
}

// ---------- 화장실 사진 (누구나 올리기 → 관리자 확인 → 모두에게 공개) ----------
// Supabase: 공개용(publishable) 키만 사용. 승인된 사진만 보이고, 새 사진은 '확인 대기'로만 저장됩니다.
const PHOTO = { url: "https://hitnkcmcrztkeqohnuso.supabase.co", key: "sb_publishable_yV6XGpNN-PIyO9WrSxfLJw_nxC5H8Mh", app: "korea", bucket: "toilet-photos" };
const PHOTO_KINDS = ["building", "entrance", "route"];
const photoCache = new Map();
const supaHeaders = (extra = {}) => ({ apikey: PHOTO.key, ...(PHOTO.key.startsWith("sb_") ? {} : { Authorization: `Bearer ${PHOTO.key}` }), ...extra });
const photoUrl = (path) => `${PHOTO.url}/storage/v1/object/public/${PHOTO.bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;

async function fetchPhotos(id, force = false) {
  if (!force && photoCache.has(id)) return photoCache.get(id);
  const q = `select=id,kind,path,created_at&app=eq.${PHOTO.app}&toilet_id=eq.${encodeURIComponent(id)}&status=eq.approved&order=created_at.desc&limit=30`;
  try {
    const r = await fetch(`${PHOTO.url}/rest/v1/photos?${q}`, { headers: supaHeaders() });
    const rows = r.ok ? await r.json() : [];
    // 종류마다 가장 최근 사진 한 장 (새 사진이 승인되면 그 사진으로 바뀜)
    const latest = PHOTO_KINDS.map((k) => rows.find((x) => x.kind === k)).filter(Boolean);
    photoCache.set(id, latest);
    return latest;
  } catch { return []; }
}
function photoSection(x) {
  return `<div class="sec photos" id="photo-box" data-id="${esc(x.id)}"><h3>${icon("camera")}${esc(t("photo.title"))}</h3>
    <div class="ph-grid" id="ph-grid"><p class="ph-empty">${esc(t("photo.loading"))}</p></div>
    <button type="button" class="ph-add press" data-ph="add">${icon("camera")}${esc(t("photo.add"))}</button></div>`;
}
async function loadPhotos(x, force = false) {
  const list = await fetchPhotos(x.id, force);
  const grid = document.getElementById("ph-grid");
  if (!grid || document.getElementById("photo-box")?.dataset.id !== x.id) return;
  grid.innerHTML = list.length
    ? list.map((ph) => `<button type="button" class="ph-item press" data-ph="view" data-pid="${esc(ph.id)}" data-src="${esc(photoUrl(ph.path))}" data-kind="${esc(ph.kind)}"><img src="${esc(photoUrl(ph.path))}" alt="${esc(t(`photo.kind_${ph.kind}`))}" loading="lazy"><span>${esc(t(`photo.kind_${ph.kind}`))}</span></button>`).join("")
    : `<p class="ph-empty">${esc(t("photo.none"))}</p>`;
}

// 사진 줄이기: 긴 쪽 1280px, JPEG — 다시 그리면서 위치정보(GPS) 등 사진 정보가 모두 지워짐
async function shrinkPhoto(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch {
    bmp = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); });
  }
  const w0 = bmp.width, h0 = bmp.height, k = Math.min(1, 1280 / Math.max(w0, h0));
  const c = document.createElement("canvas"); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
}

let phKind = "entrance", phFile = null;
function openPhotoForm() {
  const m = $("#phrase-modal");
  phFile = null;
  m.innerHTML = `<div class="pm-card ph-form" role="dialog" aria-modal="true">
    <h3>${esc(t("photo.add"))}</h3>
    <div class="ph-kinds">${PHOTO_KINDS.map((k) => `<button type="button" class="chip chip-sm" data-ph="kind" data-kind="${k}" aria-pressed="${k === phKind}">${esc(t(`photo.kind_${k}`))}</button>`).join("")}</div>
    <div class="ph-rules">${icon("shieldCheck")}<p>${esc(t("photo.rules"))}</p></div>
    <label class="ph-pick press">${icon("camera")}<span id="ph-pick-label">${esc(t("photo.pick"))}</span><input id="ph-file" type="file" accept="image/*" hidden></label>
    <img id="ph-preview" class="ph-preview" alt="" hidden>
    <label class="ph-agree"><input id="ph-agree" type="checkbox"> <span>${esc(t("photo.agree"))}</span></label>
    <div class="pm-actions"><button type="button" class="press ph-send" data-ph="send" disabled>${esc(t("photo.send"))}</button><button type="button" class="press" data-ph="close">${esc(t("common.close"))}</button></div>
  </div>`;
  m.hidden = false;
  const update = () => { const btn = m.querySelector(".ph-send"); if (btn) btn.disabled = !(phFile && $("#ph-agree").checked); };
  $("#ph-file").addEventListener("change", (e) => {
    phFile = e.target.files?.[0] || null;
    const pv = $("#ph-preview");
    if (phFile) { pv.src = URL.createObjectURL(phFile); pv.hidden = false; $("#ph-pick-label").textContent = t("photo.repick"); }
    update();
  });
  $("#ph-agree").addEventListener("change", update);
}
async function sendPhoto() {
  const id = state.selectedId;
  if (!phFile || !id) return;
  const btn = document.querySelector(".ph-send");
  btn.disabled = true; btn.textContent = t("photo.sending");
  try {
    const blob = await shrinkPhoto(phFile);
    const rand = (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const path = `${PHOTO.app}/${id.replace(/[^\w.-]/g, "_")}/${phKind}-${rand}.jpg`;
    const up = await fetch(`${PHOTO.url}/storage/v1/object/${PHOTO.bucket}/${path}`, { method: "POST", headers: supaHeaders({ "Content-Type": "image/jpeg", "x-upsert": "false" }), body: blob });
    if (!up.ok) throw new Error(`사진 ${up.status} ${(await up.text()).slice(0, 80)}`);
    const ins = await fetch(`${PHOTO.url}/rest/v1/photos`, { method: "POST", headers: supaHeaders({ "Content-Type": "application/json", Prefer: "return=minimal" }), body: JSON.stringify({ app: PHOTO.app, toilet_id: id, kind: phKind, path }) });
    if (!ins.ok) throw new Error(`저장 ${ins.status} ${(await ins.text()).slice(0, 80)}`);
    $("#phrase-modal").hidden = true;
    toast(t("photo.thanks"));
  } catch (e) {
    btn.disabled = false; btn.textContent = t("photo.send");
    toast(`${t("photo.fail")} (${String(e.message || e).replace(/\s+/g, " ")})`, true);
  }
}
function viewPhoto(b) {
  const m = $("#phrase-modal");
  m.innerHTML = `<div class="pm-card ph-view"><img src="${esc(b.dataset.src)}" alt="${esc(t(`photo.kind_${b.dataset.kind}`))}"><p class="ph-cap">${esc(t(`photo.kind_${b.dataset.kind}`))}</p>
    <div class="pm-actions"><button type="button" class="press" data-ph="report" data-pid="${esc(b.dataset.pid)}">${icon("shield")}${esc(t("photo.report"))}</button><button type="button" class="press" data-ph="close">${esc(t("common.close"))}</button></div></div>`;
  m.hidden = false;
}
async function reportPhoto(pid) {
  try {
    await fetch(`${PHOTO.url}/rest/v1/rpc/report_photo`, { method: "POST", headers: supaHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ photo_id: pid }) });
    toast(t("photo.reported"));
  } catch { toast(t("photo.fail"), true); }
  $("#phrase-modal").hidden = true;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ph]");
  if (!b) return;
  const a = b.dataset.ph;
  if (a === "add") openPhotoForm();
  else if (a === "kind") { phKind = b.dataset.kind; document.querySelectorAll('[data-ph="kind"]').forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.kind === phKind))); }
  else if (a === "send") sendPhoto();
  else if (a === "view") viewPhoto(b);
  else if (a === "report") reportPhoto(b.dataset.pid);
  else if (a === "close") $("#phrase-modal").hidden = true;
});

// ---------- 안내 ----------
function renderGuide() {
  const m = state.meta;
  const cards = [
    ["accessibility", "wheelchair", "01", "c-a"],
    ["hours", "clock", "02", "c-b"],
    ["emergency", "phone", "03", "c-c"],
    ["data", "database", "04", "c-d"],
  ];
  $("#view-guide").innerHTML = `<div class="wrap" style="max-width:896px">
    <div class="g-hero"><div class="c1"></div><div class="c2"></div>
      <p class="k">ACCESSIBLE KOREA</p><h2 id="guide-title">${esc(t("guide.title"))}</h2><p>${esc(t("guide.intro"))}</p>${CLEAN ? "" : mascotSvg()}</div>
    <div class="g-cards">
      ${cards.map(([k, ic, n, c]) => `<article class="g-card"><div class="top"><div class="g-ico ${c}">${icon(ic)}</div><span class="g-num">${n}</span></div>
        <h3>${esc(t(`guide.${k}Title`))}</h3><p>${esc(t(`guide.${k}Body`))}</p>
        ${k === "emergency" ? `<div class="sos" style="margin-top:16px"><a href="tel:112">${icon("phone")}Police 112</a><a href="tel:119">${icon("phone")}Emergency 119</a></div>` : ""}
        ${k === "data" && m ? `<p class="meta">${m.count.toLocaleString()} · ${esc(t("detail.updated"))} ${esc(m.referenceDate || "-")}<br><a href="${esc(m.sourcePages?.[0] || "https://www.data.go.kr")}" target="_blank" rel="noreferrer">data.go.kr</a></p>` : ""}
      </article>`).join("")}
      ${contactCard()}
      ${rateCard()}
    </div>
    <p class="legal-link"><a href="${window.__TOSS ? "https://linkcleaning.github.io/ddong-korea/privacy.html" : "privacy.html"}">${esc(t("guide.privacy"))}</a></p>
    <p class="app-ver">v7</p>
    ${window.__TOSS ? "" : `<p class="admin-link"><a href="admin.html">${icon("shield")}${esc(t("guide.admin"))}</a></p>`}</div>`;
}

// ---------- SOS ----------
const S = (k) => (SOS[state.lang] || SOS.ko)[k];
function nearestAny() {
  let best = null, bd = Infinity;
  for (const x of state.toilets) { const d = distanceKm(state.user, x); if (d < bd) { bd = d; best = x; } }
  return best;
}
function locationText() {
  if (state.locStatus !== "found") return null;
  const n = nearestAny();
  const coord = `${state.user.lat.toFixed(5)}, ${state.user.lng.toFixed(5)}`;
  const map = `https://map.kakao.com/link/map/${state.user.lat},${state.user.lng}`;
  return { coord, near: n ? `${n.name} (${n.address})` : "", map };
}
function smsHref() {
  const loc = locationText();
  const body = `${S("textMsg")}${loc ? `\n위치/Location: ${loc.coord}${loc.near ? `\n근처/Near: ${loc.near}` : ""}\n${loc.map}` : ""}`;
  const sep = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) ? "&" : "?";
  return `sms:112${sep}body=${encodeURIComponent(body)}`;
}
function phraseKo(p) { return (p.koByLang && p.koByLang[state.lang]) || p.ko; }
function phraseRom(p) { return (p.romByLang && p.romByLang[state.lang]) || p.rom; }
function renderSos() {
  const loc = locationText();
  const sec = (title, list, cls) => `<section class="sos-card"><h3>${esc(title)}</h3><div class="sit">${list.map(([h, b]) => `<div class="sit-row ${cls}"><b>${esc(h)}</b><p>${esc(b)}</p></div>`).join("")}</div></section>`;
  $("#view-sos").innerHTML = `<div class="wrap" style="max-width:720px">
    <div class="sos-hero">
      <p class="k">SOS · EMERGENCY</p><h2>${esc(S("title"))}</h2><p>${esc(S("intro"))}</p>
      <div class="sos-calls">
        <a class="call c112 press" href="tel:112"><span class="num">112</span><span class="lb">${esc(S("police"))}</span><span class="sub">${esc(S("policeSub"))}</span></a>
        <a class="call c119 press" href="tel:119"><span class="num">119</span><span class="lb">${esc(S("fire"))}</span><span class="sub">${esc(S("fireSub"))}</span></a>
        <a class="call c1330 press" href="tel:1330"><span class="num">1330</span><span class="lb">${esc(S("travel"))}</span><span class="sub">${esc(S("travelSub"))}</span></a>
      </div>
      <p class="lang-note">${icon("languages")}${esc(S("langNote"))}</p>
    </div>
    <section class="sos-card">
      <h3>${icon("message")}${esc(S("textTitle"))}</h3><p class="d">${esc(S("textBody"))}</p>
      <a class="sms-btn press" href="${esc(smsHref())}">${icon("send")}${esc(S("textBtn"))}</a>
    </section>
    <section class="sos-card">
      <h3>${icon("pin")}${esc(S("locTitle"))}</h3><p class="d">${esc(S("locBody"))}</p>
      ${loc ? `<div class="loc-box"><div class="coord">${esc(loc.coord)}</div>${loc.near ? `<div class="near"><span>${esc(S("locNear"))}</span>${esc(loc.near)}</div>` : ""}</div>
        <div class="loc-actions"><button type="button" class="press" data-act="copyloc">${icon("download")}${esc(S("locCopy"))}</button><button type="button" class="press" data-act="locate">${icon("refresh")}${esc(t("list.currentLocation"))}</button></div>`
        : `<p class="loc-none">${esc(S("locUnknown"))}</p><div class="loc-actions"><button type="button" class="press" data-act="locate">${icon("refresh")}${esc(t("list.currentLocation"))}</button></div>`}
    </section>
    ${sec(S("toiletTitle"), S("toilet"), "t")}
    ${sec(S("streetTitle"), S("street"), "s")}
    <section class="sos-card">
      <h3>${icon("languages")}${esc(S("phrasesTitle"))}</h3><p class="d">${esc(S("phrasesBody"))}</p>
      <div class="phrases">${PHRASES.map((p, i) => `<button type="button" class="phrase press" data-phrase="${i}"><span class="pk">${esc(phraseKo(p))}</span><span class="pr">${esc(phraseRom(p))}</span>${state.lang !== "ko" ? `<span class="pt">${esc(p[state.lang])}</span>` : ""}</button>`).join("")}</div>
    </section>
    <section class="sos-card">
      <h3>${icon("phone")}${esc(S("otherTitle"))}</h3>
      <div class="others">${S("other").map(([n, d]) => `<a class="other press" href="tel:${n.replace(/-/g, "")}"><b>${esc(n)}</b><span>${esc(d)}</span></a>`).join("")}</div>
      <p class="note">${esc(S("note"))}</p>
    </section>
  </div>`;
}
function speakKo(text) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = "ko-KR"; u.rate = 0.9;
  const v = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith("ko")); if (v) u.voice = v;
  speechSynthesis.speak(u);
}
function openPhrase(i) {
  const p = PHRASES[i], m = $("#phrase-modal");
  m.innerHTML = `<div class="pm-card"><p class="pm-ko">${esc(phraseKo(p))}</p><p class="pm-rom">${esc(phraseRom(p))}</p>${state.lang !== "ko" ? `<p class="pm-tr">${esc(p[state.lang])}</p>` : ""}
    <div class="pm-actions"><button type="button" class="press" data-act="speakphrase" data-i="${i}">${icon("volume")}${esc(S("speak"))}</button><button type="button" class="press" data-act="closephrase">${esc(t("common.close"))}</button></div></div>`;
  m.hidden = false;
}

// ---------- 화면 전환 ----------
function renderMascotFloat() {
  const el = $("#mascot-float");
  el.hidden = false; // 모든 화면에서 오른쪽 가운데에 항상 표시
  const homeBtn = state.view !== "list"
    ? `<button type="button" class="home-fab press" data-view="list" aria-label="${esc(t("nav.list"))}">${icon("house")}<span>${esc(t("nav.list"))}</span></button>` : "";
  if (CLEAN) { el.hidden = !homeBtn; el.innerHTML = homeBtn ? `<div class="fab-col">${homeBtn}</div>` : ""; return; }
  el.innerHTML = `<button type="button" class="bubble" data-act="mascot" aria-label="${esc(t("mascot.aria"))}"><strong>${esc(t("mascot.name"))}</strong><span>${esc(t("mascot.prompt"))}</span></button>
    <div class="fab-col"><button type="button" class="mascot-round press" data-act="mascot" aria-label="${esc(t("mascot.aria"))}">${mascotSvg()}<span class="badge">${icon("volume")}</span></button>${homeBtn}</div>`;
}

function render() {
  document.body.dataset.view = state.view;
  $("#view-list").hidden = state.view !== "list";
  $("#view-map").hidden = state.view !== "map";
  $("#view-guide").hidden = state.view !== "guide";
  $("#view-sos").hidden = state.view !== "sos";
  $("#search-bar").hidden = state.view === "guide" || state.view === "sos";
  renderNav();
  renderFilters();
  renderMascotFloat();
  if (state.view === "list") renderList();
  if (state.view === "map") renderMap();
  if (state.view === "guide") renderGuide();
  if (state.view === "sos") renderSos();
  renderDrawer();
}

function setView(v, keepSelection = false) {
  const wasMap = state.view === "map";
  state.view = v;
  if (!keepSelection) state.selectedId = null;
  render();
  if (v === "map" && !wasMap) setTimeout(fitMapToData, 60);
}

// ---------- 이벤트 ----------
["touchstart", "touchend", "pointerdown", "click"].forEach((ev) => document.addEventListener(ev, wakeAudio, { passive: true }));
document.addEventListener("click", (e) => {
  if (e.target.id === "phrase-modal") { e.target.hidden = true; return; }
  const b = e.target.closest("[data-open],[data-showmap],[data-act],[data-filter],[data-region],[data-sido],[data-view],[data-rate],[data-phrase]");
  if (!b) return;
  if (b.dataset.sido) { chooseSido(b.dataset.sido); return; }
  if (b.dataset.phrase) { openPhrase(+b.dataset.phrase); return; }
  if (b.dataset.open) { select(b.dataset.open); return; }
  if (b.dataset.showmap) {
    const id = b.dataset.showmap; state.view = "map"; state.selectedId = id; render();
    const x = state.toilets.find((o) => o.id === id);
    if (x && map) setTimeout(() => focusOnMap(x), 60);
    return;
  }
  if (b.dataset.region) { state.region = state.region === b.dataset.region ? "all" : b.dataset.region; state.shown = PAGE; if (state.selectedId && !filtered().some((x) => x.id === state.selectedId)) state.selectedId = null; render(); return; }
  if (b.dataset.filter) { if (b.dataset.filter === "all") state.region = "all"; state.filter = (b.dataset.filter !== "all" && state.filter === b.dataset.filter) ? "all" : b.dataset.filter; state.shown = PAGE; if (state.selectedId && !filtered().some((x) => x.id === state.selectedId)) state.selectedId = null; render(); return; }
  if (b.dataset.view) { setView(b.dataset.view); return; }
  if (b.dataset.rate) {
    state.ratings[state.selectedId] = Number(b.dataset.rate); store.set(LS.ratings, state.ratings);
    const keep = $("#review-text")?.value || "";
    renderDrawer(); if ($("#review-text")) $("#review-text").value = keep;
    toast(t("detail.ratingSaved")); return;
  }
  switch (b.dataset.act) {
    case "mascot": if (!CLEAN) playMascot(b); break;
    case "navsheet": openNavSheet(b.dataset.id); break;
    case "sidoToggle": state.sidoOpen = !state.sidoOpen; renderFilters(); break;
    case "locate": locate(); break;
    case "more": state.shown += 20; renderList(); break;
    case "close": state.selectedId = null; renderDrawer(); if (map) markerById.forEach((m) => m.setIcon(pinIcon(false))); break;
    case "report": if (hasContact()) { setView("guide"); setTimeout(() => document.getElementById("contact")?.scrollIntoView({ behavior: "smooth", block: "center" }), 80); } else toast(t("detail.reportMessage")); break;
    case "copyloc": { const l = locationText(); if (l) { const txt = `${l.coord}${l.near ? ` / ${l.near}` : ""}\n${l.map}`; (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => toast(S("locCopied"))).catch(() => toast(txt)); } break; }
    case "speakphrase": speakKo(phraseKo(PHRASES[+b.dataset.i])); break;
    case "closephrase": $("#phrase-modal").hidden = true; break;
  }
});

document.addEventListener("submit", (e) => {
  if (e.target.id !== "review-form") return;
  e.preventDefault();
  const id = state.selectedId, text = $("#review-text").value.trim().slice(0, 90), rating = state.ratings[id] || 0;
  if (!rating || !text) { toast(t("detail.reviewRequired"), true); return; }
  const r = { id: crypto.randomUUID?.() || String(Date.now()), rating, text, createdAt: new Date().toISOString(), language: state.lang };
  state.reviews[id] = [r, ...(state.reviews[id] || [])].slice(0, 5);
  store.set(LS.reviews, state.reviews);
  renderDrawer(); toast(t("detail.reviewSaved"));
  if (state.view === "list") renderList();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.selectedId) { state.selectedId = null; renderDrawer(); }
});

let searchTimer;
$("#search").addEventListener("input", (e) => {
  state.query = e.target.value;
  $("#search-clear").hidden = !state.query;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.shown = PAGE; if (state.view === "list") renderList(); else if (state.view === "map") renderMap(); }, 140);
});
$("#search-clear").addEventListener("click", () => {
  state.query = ""; $("#search").value = ""; $("#search-clear").hidden = true; $("#search").focus();
  state.shown = PAGE; render();
});
// ---------- 내가 보는 방향 (내 위치 점의 부채꼴) ----------
function applyHeading() {
  const cone = document.querySelector(".user-cone");
  if (!cone) return;
  cone.classList.toggle("on", heading != null);
  if (heading != null) cone.style.transform = `rotate(${heading}deg)`;
}
function onOrient(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === "number") h = e.webkitCompassHeading;           // 아이폰: 북쪽 기준 나침반 값
  else if (e.absolute && typeof e.alpha === "number") h = 360 - e.alpha;                 // 안드로이드: 절대 방향
  if (h == null || isNaN(h)) return;
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;  // 화면을 가로로 돌렸을 때 보정
  heading = (h + so + 360) % 360;
  if (!headingRaf) headingRaf = requestAnimationFrame(() => { headingRaf = 0; applyHeading(); });
}
// fromTap: 버튼을 눌렀을 때만 아이폰에 '동작 및 방향' 허용을 물어봄 (아이폰은 누를 때만 물을 수 있음)
function startHeading(fromTap) {
  if (headingOn) return;
  const D = window.DeviceOrientationEvent;
  if (!D) return;
  const go = () => {
    headingOn = true;
    if ("ondeviceorientationabsolute" in window) window.addEventListener("deviceorientationabsolute", onOrient);
    else window.addEventListener("deviceorientation", onOrient);
  };
  if (typeof D.requestPermission === "function") {
    if (!fromTap) return;
    D.requestPermission().then((r) => { if (r === "granted") go(); }).catch(() => {});
  } else go();
}

$("#map-locate").addEventListener("click", () => {
  startHeading(true);
  locate((ok) => {
    mapToast(ok ? t("map.locationFound") : t("map.locationFallback"));
    if (ok && map) map.setView([state.user.lat, state.user.lng], 15);
  });
});
$("#map-toast").addEventListener("click", (e) => (e.currentTarget.hidden = true));

const sel = $("#lang-select");
sel.innerHTML = Object.entries(LANG_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
sel.value = state.lang;
sel.addEventListener("change", () => {
  state.lang = sel.value; store.set(LS.lang, state.lang);
  applyStaticText(); render();
});

// ---------- 화면 전체 확대 방지 (iOS는 user-scalable=no를 무시하므로 직접 막음) ----------
["gesturestart", "gesturechange", "gestureend"].forEach((ev) => document.addEventListener(ev, (e) => { if (!e.target.closest || !e.target.closest("#map")) e.preventDefault(); }, { passive: false }));
// 두 번 탭 확대는 CSS touch-action: manipulation 으로 막음 (버튼 연속 탭은 그대로 동작)

// ---------- 시작 ----------
fillIcons();
applyStaticText();
render();

// ---------- 전국 데이터: 시·도별 파일을 필요할 때만 받아요 ----------
const regionCache = new Map(); // slug → Promise<toilets[]>
function loadRegion(slug) {
  if (!regionCache.has(slug)) {
    const r = state.index.regions.find((o) => o.slug === slug);
    const p = fetch(`${DATA_DIR}${r.file}`, { cache: "no-cache" })
      .then((res) => { if (!res.ok) throw new Error(t("data.missing")); return res.json(); })
      .then((d) => d.toilets || [])
      .catch((e) => { regionCache.delete(slug); throw e; });
    regionCache.set(slug, p);
  }
  return regionCache.get(slug);
}
// 내 위치 둘레(약 5km 여유)에 걸치는 시·도를 모두 골라요. 하나도 없으면 가장 가까운 시·도.
function regionsAround(pt) {
  const regs = state.index?.regions || [];
  const pad = 0.05;
  const hit = regs.filter((r) => pt.lat >= r.bbox[0] - pad && pt.lat <= r.bbox[2] + pad && pt.lng >= r.bbox[1] - pad && pt.lng <= r.bbox[3] + pad);
  if (hit.length) return hit.map((r) => r.slug);
  const near = regs.map((r) => [r.slug, distanceKm(pt, { lat: r.center[0], lng: r.center[1] })]).sort((a, b) => a[1] - b[1])[0];
  return near ? [near[0]] : [];
}
let loadSeq = 0;
async function showRegions(slugs) {
  const my = ++loadSeq;
  state.loading = true; state.loadError = null; render();
  try {
    const parts = await Promise.all(slugs.map(loadRegion));
    if (my !== loadSeq) return; // 그새 다른 지역을 눌렀으면 무시
    const seen = new Set();
    state.toilets = parts.flat().filter((x) => (seen.has(x.id) ? false : seen.add(x.id)));
    if (state.selectedId && !state.toilets.some((x) => x.id === state.selectedId)) state.selectedId = null;
    if (!state.toilets.length) throw new Error(t("data.missing"));
  } catch (e) {
    if (my === loadSeq) state.loadError = e.message || String(e);
  } finally {
    if (my === loadSeq) { state.loading = false; render(); fitMapToData(); }
  }
}
function updateNear() {
  if (!state.index) return;
  state.nearSlugs = regionsAround(state.user);
  if (state.sido === "near") showRegions(state.nearSlugs);
}
function chooseSido(slug) {
  state.sido = slug; state.sidoOpen = false; state.region = "all"; state.shown = PAGE; state.selectedId = null;
  showRegions(slug === "near" ? state.nearSlugs : [slug]);
}
// 다른 시·도를 보면 그 지역으로, 내 주변이면 내 위치로 지도를 옮겨요
function fitMapToData() {
  if (!map || state.view !== "map") return;
  if (state.sido === "near") { map.setView([state.user.lat, state.user.lng], 14); return; }
  const r = state.index?.regions.find((o) => o.slug === state.sido);
  if (r) map.fitBounds([[r.bbox[0], r.bbox[1]], [r.bbox[2], r.bbox[3]]], { padding: [20, 20] });
}

fetch(`${DATA_DIR}index.json`, { cache: "no-cache" })
  .then((r) => { if (!r.ok) throw new Error(t("data.missing")); return r.json(); })
  .then((d) => { state.index = d; state.meta = d; if (!d.regions?.length) throw new Error(t("data.missing")); if (state.locStatus !== "locating") updateNear(); render(); })
  .catch((err) => { state.loadError = err.message || String(err); render(); });

locate();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
