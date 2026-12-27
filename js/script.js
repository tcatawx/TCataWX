const ATCF_API_URL = 'https://api.knackwx.com/atcf/v2';

const WIND_COLOR_STOPS = [
  { kt: 15,  rgb: [255, 255, 255] },
  { kt: 30,  rgb: [0, 0, 255] },
  { kt: 45,  rgb: [0, 128, 0] },
  { kt: 64,  rgb: [255, 255, 0] },
  { kt: 83,  rgb: [255, 174, 0] },
  { kt: 96,  rgb: [255, 128, 0] },
  { kt: 113, rgb: [255, 69, 0] },
  { kt: 125, rgb: [255, 0, 0] },
  { kt: 137, rgb: [255, 105, 180] },
  { kt: 155, rgb: [128, 0, 128] },
  { kt: 170, rgb: [90, 44, 160] }
];

function getWindColor(kt) {
  const wind = Number(kt);
  if (!Number.isFinite(wind)) return '#2a5584';
  if (wind <= WIND_COLOR_STOPS[0].kt) {
    const [r, g, b] = WIND_COLOR_STOPS[0].rgb;
    return `rgb(${r}, ${g}, ${b})`;
  }
  for (let i = 0; i < WIND_COLOR_STOPS.length - 1; i++) {
    const a = WIND_COLOR_STOPS[i];
    const b = WIND_COLOR_STOPS[i + 1];
    if (wind <= b.kt) {
      const t = (wind - a.kt) / (b.kt - a.kt);
      const r = Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t);
      const g = Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t);
      const bl = Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t);
      return `rgb(${r}, ${g}, ${bl})`;
    }
  }
  const [r, g, b] = WIND_COLOR_STOPS[WIND_COLOR_STOPS.length - 1].rgb;
  return `rgb(${r}, ${g}, ${b})`;
}

function getContrastTextColor(kt) {
  const wind = Number(kt);
  if (!Number.isFinite(wind) || wind < 24 || (wind >= 55 && wind < 92) || (wind >= 132 && wind < 146)) {
    return '#111827';
  }
  return '#ffffff';
}

let tcMap = null;
let markersLayer = null;

function initTcMap() {
  const mapEl = document.querySelector('.tc-map');
  if (!mapEl || typeof L === 'undefined') return null;

  if (!tcMap) {
    tcMap = L.map(mapEl, {
      center: [0, 0],
      zoom: 2,
      worldCopyJump: true
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18
    }).addTo(tcMap);

    markersLayer = L.layerGroup().addTo(tcMap);
  }

  setTimeout(() => {
    tcMap.invalidateSize();
  }, 0);

  return tcMap;
}

function getValidCoords(item) {
  const rawLat = item.latitude ?? item.interp_latitude;
  const rawLon = item.longitude ?? item.interp_longitude;
  if (rawLat === undefined || rawLat === null || rawLat === '') return null;
  if (rawLon === undefined || rawLon === null || rawLon === '') return null;

  const lat = Number(rawLat);
  const lon = Number(rawLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  return { lat, lon };
}

function createPlaceholderIcon(item) {
  const label = String(item.atcf_id ?? 'TC').slice(0, 4);
  return L.divIcon({
    className: '',
    html: `<div class="cyclone-placeholder-icon" title="${label}">${label}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -15]
  });
}

function renderCycloneMarkers(items) {
  const mapInstance = initTcMap();
  if (!mapInstance || !markersLayer) return;

  markersLayer.clearLayers();
  if (!Array.isArray(items) || items.length === 0) return;

  const bounds = [];

  items.forEach((item) => {
    const coords = getValidCoords(item);
    if (!coords) return;

    const { lat, lon } = coords;
    const marker = L.marker([lat, lon], {
      icon: createPlaceholderIcon(item)
    });

    const popupLines = [
      `<strong>${item.storm_name ?? item.atcf_id ?? 'Entry'}</strong>`,
      item.atcf_id ? `ID: ${item.atcf_id}` : null,
      item.basin ? `Basin: ${item.basin}` : null,
      item.cyclone_nature ? `Nature: ${item.cyclone_nature}` : null,
      item.winds !== undefined && item.winds !== null ? `Winds: ${item.winds}` : null,
      item.pressure !== undefined && item.pressure !== null ? `Pressure: ${item.pressure}` : null,
      `Coords: ${lat}, ${lon}`,
      item.analysis_time ? `Time: ${item.analysis_time}` : null
    ].filter(Boolean);

    marker.bindPopup(popupLines.join('<br>'));
    marker.addTo(markersLayer);
    bounds.push([lat, lon]);
  });

  if (bounds.length === 1) {
    mapInstance.setView(bounds[0], 5);
  } else if (bounds.length > 1) {
    mapInstance.fitBounds(bounds, { padding: [40, 40], maxZoom: 6 });
  }
}

function openStormInfo(item, index) {
  const stormKey = item.long_atcf_id ?? item.atcf_id ?? String(index);
  sessionStorage.setItem('tcatawx_selected_storm', JSON.stringify(item));
  window.location.href = `storminfo.html?storm=${encodeURIComponent(stormKey)}`;
}

function renderStormCards(items) {
  const container = document.getElementById('storm-cards');
  if (!container) return;

  container.innerHTML = '';

  if (!Array.isArray(items) || items.length === 0) {
    container.innerHTML = '<div class="storm-card-empty">No entries found.</div>';
    renderCycloneMarkers([]);
    return;
  }

  items.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'storm-card';

    const title = item.storm_name ?? item.atcf_id ?? item.long_atcf_id ?? 'UNKNOWN';
    const idBadge = item.atcf_id ?? item.long_atcf_id ?? '';
    const nature = item.cyclone_nature ?? '';
    const basin = item.basin ?? '';
    const winds = item.winds ?? item.interp_winds;
    const pressure = item.pressure ?? item.interp_pressure;
    const lat = item.latitude ?? item.interp_latitude;
    const lon = item.longitude ?? item.interp_longitude;
    const movespeed = item.movespeed;
    const movedir = item.movedir;
    const analysisTime = item.analysis_time ?? item.last_updated;

    const windsHtml = (winds !== undefined && winds !== null && winds !== '')
      ? `<span class="vmax-pill" style="background-color:${getWindColor(winds)};color:${getContrastTextColor(winds)};">${winds} kt</span>`
      : null;

    const metaRows = [
      ['ID', idBadge],
      ['Basin', basin],
      ['Nature', nature],
      ['Vmax', windsHtml],
      ['Pressure', pressure !== undefined && pressure !== null ? `${pressure}` : null],
      ['Lat', lat !== undefined && lat !== null ? lat : null],
      ['Lon', lon !== undefined && lon !== null ? lon : null],
      ['Motion', (movespeed !== undefined && movespeed !== null) || (movedir !== undefined && movedir !== null)
        ? `${movespeed ?? ''} / ${movedir ?? ''}`
        : null],
      ['Time', analysisTime]
    ].filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== '');

    card.innerHTML = `
      <div class="storm-card-header">
        <span class="storm-card-title">${title}</span>
        ${idBadge ? `<span class="storm-card-tag">${idBadge}</span>` : ''}
      </div>
      <div class="storm-card-grid">
        ${metaRows.map(([label, val]) => `
          <div class="storm-card-field">
            <span class="field-label">${label}:</span>
            <span class="field-value">${val}</span>
          </div>
        `).join('')}
      </div>
    `;

    card.addEventListener('click', () => {
      openStormInfo(item, index);
    });

    container.appendChild(card);
  });

  renderCycloneMarkers(items);
}

async function loadKnackATCF() {
  const container = document.getElementById('storm-cards');
  initTcMap();

  if (container) {
    container.innerHTML = '<div class="storm-card-empty">Loading...</div>';
  }

  try {
    const res = await fetch(ATCF_API_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data) ? data : (data.storms ?? data.data ?? []);
    renderStormCards(list);
  } catch (err) {
    console.error(err);
    if (container) {
      container.innerHTML = '<div class="storm-card-empty">Failed to load data.</div>';
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initTcMap();
  loadKnackATCF();
});