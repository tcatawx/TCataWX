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

function renderStormDetail(item) {
  const detailEl = document.getElementById('storm-detail');
  if (!detailEl) return;

  if (!item || typeof item !== 'object') {
    detailEl.innerHTML = '<div class="storminfo-card">No storm data available.</div>';
    return;
  }

  const title = item.storm_name ?? item.atcf_id ?? item.long_atcf_id ?? 'STORM';
  const winds = item.winds ?? item.interp_winds;
  const windBg = getWindColor(winds);
  const windFg = getContrastTextColor(winds);

  const entries = Object.entries(item).filter(
    ([, value]) => value !== undefined && value !== null && String(value).trim() !== ''
  );

  detailEl.innerHTML = `
    <div class="storminfo-card">
      <div class="storminfo-header">
        <div>
          <h2>${title}</h2>
          ${item.long_atcf_id || item.atcf_id ? `<div class="storminfo-sub">${item.atcf_id ?? ''} ${item.long_atcf_id ? `(${item.long_atcf_id})` : ''}</div>` : ''}
        </div>
        ${winds !== undefined && winds !== null && winds !== ''
          ? `<div class="vmax-badge-lg" style="background-color:${windBg};color:${windFg};">Vmax: ${winds} kt</div>`
          : ''}
      </div>
      <div class="storminfo-grid">
        ${entries.map(([key, value]) => {
          const isWindField = key === 'winds' || key === 'interp_winds';
          const valueHtml = isWindField
            ? `<span class="vmax-pill" style="background-color:${getWindColor(value)};color:${getContrastTextColor(value)};">${value}</span>`
            : `<span>${String(value)}</span>`;
          return `
            <div class="storminfo-row">
              <span class="storminfo-key">${key}</span>
              <span class="storminfo-val">${valueHtml}</span>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

async function initStormInfoPage() {
  const params = new URLSearchParams(window.location.search);
  const requestedStorm = params.get('storm');

  let list = [];
  try {
    const res = await fetch(ATCF_API_URL);
    if (res.ok) {
      const data = await res.json();
      list = Array.isArray(data) ? data : (data.storms ?? data.data ?? []);
    }
  } catch (err) {
    console.error(err);
  }

  const selectorWrap = document.getElementById('storm-selector-wrap');
  if (selectorWrap && list.length > 0) {
    const select = document.createElement('select');
    select.className = 'storm-select';
    list.forEach((s, idx) => {
      const key = s.long_atcf_id ?? s.atcf_id ?? String(idx);
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = `${s.storm_name ?? 'ENTRY'} (${s.atcf_id ?? key})`;
      if (requestedStorm === key) opt.selected = true;
      select.appendChild(opt);
    });
    select.addEventListener('change', () => {
      const chosen = list.find(
        (s, idx) => (s.long_atcf_id ?? s.atcf_id ?? String(idx)) === select.value
      );
      if (chosen) {
        sessionStorage.setItem('tcatawx_selected_storm', JSON.stringify(chosen));
        renderStormDetail(chosen);
      }
    });
    selectorWrap.appendChild(select);
  }

  if (requestedStorm && list.length > 0) {
    const matched = list.find(
      (s, idx) => (s.long_atcf_id ?? s.atcf_id ?? String(idx)) === requestedStorm
    );
    if (matched) {
      sessionStorage.setItem('tcatawx_selected_storm', JSON.stringify(matched));
      renderStormDetail(matched);
      return;
    }
  }

  const saved = sessionStorage.getItem('tcatawx_selected_storm');
  if (saved) {
    try {
      renderStormDetail(JSON.parse(saved));
      return;
    } catch (e) {
      console.error(e);
    }
  }

  if (list.length > 0) {
    renderStormDetail(list[0]);
  } else {
    renderStormDetail(null);
  }
}

document.addEventListener('DOMContentLoaded', initStormInfoPage);