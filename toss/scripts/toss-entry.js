// 앱인토스 미니앱 시작 파일: 지도(Leaflet)를 함께 묶고, 토스 SDK 기능을 앱에 넘겨준 뒤 장실 앱을 연다.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import { Device, Accuracy } from "@apps-in-toss/web-framework";

window.L = L;

const toCoords = (loc) => (loc && loc.coords ? { lat: loc.coords.latitude, lng: loc.coords.longitude } : null);

window.__TOSS = {
  // 바깥 주소(카카오맵·네이버지도·메일)는 토스가 기기 기본 앱으로 열어 줌
  open(url) {
    Device.openURL(url).catch(() => {});
  },
  // ask=false: 이미 허락했을 때만 위치를 가져옴 (처음 들어올 때 권한 창을 띄우지 않기)
  async locate(ask) {
    try {
      const get = Device.getLocation;
      let st = "notDetermined";
      try { st = await get.getPermission(); } catch { /* 토스 밖(브라우저 미리보기) */ }
      if (st !== "allowed") {
        if (!ask) return null;
        if (st === "denied" || st === "notDetermined") {
          try { st = await get.openPermissionDialog(); } catch { st = "denied"; }
        }
        if (st !== "allowed") return null;
      }
      return toCoords(await get({ accuracy: Accuracy.Balanced }));
    } catch {
      return null;
    }
  },
};

// markercluster 는 window.L 이 있어야 붙으므로 그 뒤에 불러온다
import("leaflet.markercluster").then(() => import("./app.js"));
