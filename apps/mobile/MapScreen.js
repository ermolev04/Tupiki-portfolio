import React, { useEffect, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

// Карта POGO-стиля: Leaflet + OpenStreetMap, свои маркеры (иконки видов с сервера),
// кнопка центрирования по игроку (север наверху — Leaflet без вращения).
export default function MapScreen({ position, encounters, pois, friendsLocations, onEncounter, onPoi, baseUrl, onMapClick }) {
  const webRef = useRef(null);
  const html = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<style>
html,body,#map{margin:0;height:100%;background:#dff0f8}
.enc{width:64px;height:64px;display:flex;align-items:center;justify-content:center}
.enc img{width:64px;height:64px;image-rendering:pixelated}
.me{width:26px;height:26px;border-radius:50%;background:#3b82f6;border:4px solid #fff;box-shadow:0 0 8px #0006}
.recenter{position:absolute;right:12px;bottom:90px;z-index:1000;width:48px;height:48px;border-radius:50%;background:#f8f8e8;border:2px solid #485038;font-size:24px;text-align:center;line-height:44px;box-shadow:0 1px 4px #0006}
.poi-marker{background:transparent;border:0}
.supply{width:64px;height:64px;border-radius:50%;background:#4b9fe1;border:5px solid #f4f1df;box-shadow:0 2px 6px #0007;display:flex;align-items:center;justify-content:center;overflow:hidden}
.supply.cooldown{border-color:#b5a5e0}
.supply img{width:100%;height:100%;border-radius:50%;object-fit:cover}
.supply span{width:18px;height:18px;border-radius:50%;background:#f4f1df}
.dungeon{width:44px;height:44px;border-radius:8px;background:#b94b48;border:5px solid #f4f1df;box-shadow:0 2px 6px #0007;transform:rotate(45deg)}
.friend{width:34px;height:34px;border-radius:50%;background:#f1cc8c;border:4px solid #fff;box-shadow:0 0 8px #0006}
</style>
</head><body><div id="map"></div><button class="recenter" onclick="window.recenter()">⌖</button>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const map = L.map('map', { zoomControl: false, attributionControl: false });
map.on('click', e => window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'map', lat: e.latlng.lat, lon: e.latlng.lng })));
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
let me = null, markers = [], lastPos = null;
window.recenter = () => { if (lastPos) { map.setView([lastPos.lat, lastPos.lon], 17); map.setBearing(0); } };
window.update = (p, encs, pois, friends) => {
  lastPos = p;
  if (me) me.setLatLng([p.lat, p.lon]); else { me = L.marker([p.lat, p.lon], { icon: L.divIcon({ className: 'me', iconSize: [26, 26] }) }).addTo(map); map.setView([p.lat, p.lon], 17); }
  markers.forEach(m => m.remove()); markers = [];
  for (const e of encs) {
    const m = L.marker([e.position.lat, e.position.lon], {
      icon: L.divIcon({ className: 'enc', html: '<img src="' + e.icon + '"/>', iconSize: [64, 64] })
    }).addTo(map).on('click', () => window.ReactNativeWebView.postMessage(e.id));
    markers.push(m);
  }
  for (const p of pois) {
    const supply = p.type === 'supply';
    const content = p.photo ? '<img src="' + p.photo + '"/>' : '<span></span>';
    const html = supply ? '<div class="supply' + (p.cooldown ? ' cooldown' : '') + '">' + content + '</div>' : '<div class="dungeon"></div>';
    const m = L.marker([p.lat, p.lon], { icon: L.divIcon({ className: 'poi-marker', html, iconSize: [64, 64] }) })
      .addTo(map).on('click', () => window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'poi', id: p.id })));
    markers.push(m);
  }
  for (const friend of friends) {
    const marker = L.marker([friend.lat, friend.lon], { icon: L.divIcon({ className: 'friend', iconSize: [34, 34] }), title: friend.name }).addTo(map);
    markers.push(marker);
  }
};
</script></body></html>`;
  useEffect(() => {
    if (position && webRef.current) {
      const encs = (encounters ?? []).map(e => ({
        id: e.id, position: e.position,
        icon: `${baseUrl}/icons/${String(e.monster.species).toLowerCase().replace(/^species_/, '')}.png`,
      }));
      const points = (pois ?? []).map(p => ({ id: p.id, type: p.type, lat: p.lat, lon: p.lon,
        photo: p.hasPhoto ? `${baseUrl}/poi-photo/${p.id}` : null,
        cooldown: p.type === 'supply' && p.nextLootAt > Date.now() }));
      webRef.current.injectJavaScript(`window.update(${JSON.stringify(position)}, ${JSON.stringify(encs)}, ${JSON.stringify(points)}, ${JSON.stringify(friendsLocations ?? [])}); true;`);
    }
  }, [position, encounters, pois, friendsLocations, baseUrl]);
  return h(View, { style: st.map },
    h(WebView, {
      ref: webRef, source: { html }, originWhitelist: ['*'], javaScriptEnabled: true, domStorageEnabled: true,
      onMessage: e => {
        if (e.nativeEvent.data.startsWith('{')) {
          const data = JSON.parse(e.nativeEvent.data);
          if (data.kind === 'poi') onPoi?.(data.id);
          else onMapClick?.({ lat: data.lat, lon: data.lon });
        } else onEncounter?.(e.nativeEvent.data);
      }, style: { flex: 1 },
    }));
}
const h = React.createElement;
const st = StyleSheet.create({ map: { flex: 1 } });
