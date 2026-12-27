(() => {
  const API_BASE = (window.SST_API_BASE || "").replace(/\/+$/, "");
  const NGROK_HEADERS = API_BASE.includes("ngrok")
    ? { "ngrok-skip-browser-warning": "true" }
    : {};

  // ==========================================================
  // PERSISTENT CLIENT CACHE (In-Memory + IndexedDB)
  // ==========================================================
  const DB_NAME = "TCataWX_SST_Cache_v3";
  const STORE_NAME = "responses";
  const MAX_MEM = 160;
  const memJson = new Map();
  const memBlobUrl = new Map();
  const activeCtrl = {};
  let dbPromise = null;
  let plotlyPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    dbPromise = new Promise((res) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE_NAME)) {
            req.result.createObjectStore(STORE_NAME, { keyPath: "key" });
          }
        };
        req.onsuccess = () => res(req.result);
        req.onerror = () => res(null);
      } catch {
        res(null);
      }
    });
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await openDB();
    if (!db) return null;
    return new Promise((r) => {
      try {
        const req = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(key);
        req.onsuccess = () => r(req.result || null);
        req.onerror = () => r(null);
      } catch {
        r(null);
      }
    });
  }

  async function idbSet(rec) {
    const db = await openDB();
    if (!db) return;
    return new Promise((r) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(rec);
        tx.oncomplete = tx.onerror = () => r();
      } catch {
        r();
      }
    });
  }

  async function clearDailyCache() {
    for (const [k, u] of memBlobUrl.entries()) {
      if (!k.includes("source=ersst_") && !k.startsWith("/api/sst/ersst_")) {
        URL.revokeObjectURL(u);
        memBlobUrl.delete(k);
      }
    }
    for (const k of Array.from(memJson.keys())) {
      if (!k.includes("source=ersst_") && !k.startsWith("/api/sst/ersst_")) {
        memJson.delete(k);
      }
    }
    const db = await openDB();
    if (!db) return;
    await new Promise((r) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const curReq = tx.objectStore(STORE_NAME).openCursor();
        curReq.onsuccess = () => {
          const cur = curReq.result;
          if (!cur) return;
          const k = String(cur.key || "");
          if (!k.includes("source=ersst_") && !k.startsWith("/api/sst/ersst_")) {
            cur.delete();
          }
          cur.continue();
        };
        tx.oncomplete = tx.onerror = () => r();
      } catch {
        r();
      }
    });
  }

  window.clearSSTCache = async () => {
    for (const u of memBlobUrl.values()) URL.revokeObjectURL(u);
    memBlobUrl.clear();
    memJson.clear();
    const db = await openDB();
    if (!db) return;
    await new Promise((r) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = tx.onerror = () => r();
    });
  };

  function setMemJson(k, v) {
    if (memJson.size >= MAX_MEM) memJson.delete(memJson.keys().next().value);
    memJson.set(k, v);
  }

  function setMemBlob(k, blob) {
    if (memBlobUrl.has(k)) return memBlobUrl.get(k);
    if (memBlobUrl.size >= MAX_MEM) {
      const old = memBlobUrl.keys().next().value;
      URL.revokeObjectURL(memBlobUrl.get(old));
      memBlobUrl.delete(old);
    }
    const u = URL.createObjectURL(blob);
    memBlobUrl.set(k, u);
    return u;
  }

  function cacheKeyOf(path, params = {}) {
    const qs = new URLSearchParams();
    Object.keys(params)
      .sort()
      .forEach((k) => {
        if (params[k] != null) qs.set(k, String(params[k]));
      });
    return qs.toString() ? `${path}?${qs.toString()}` : path;
  }

  // ==========================================================
  // HELPERS & SAFE ERROR RENDERING
  // ==========================================================
  async function readErrorMessage(res) {
    const ct = res.headers.get("Content-Type") || "";
    if (ct.includes("application/json")) {
      const j = await res.json().catch(() => ({}));
      if (j.error) return j.error;
    }
    const raw = await res.text().catch(() => "");
    return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 240) || `HTTP ${res.status}`;
  }

  function showSlotError(slotEl, prefix, message) {
    slotEl.classList.remove("has-plotly");
    slotEl.innerHTML = "";
    const div = document.createElement("div");
    div.className = "plot-error";
    div.textContent = `${prefix}: ${message}`;
    slotEl.appendChild(div);
  }

  function ensurePlotly() {
    if (window.Plotly) return Promise.resolve(window.Plotly);
    if (plotlyPromise) return plotlyPromise;
    plotlyPromise = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "https://cdn.plot.ly/plotly-2.35.2.min.js";
      s.async = true;
      s.onload = () => (window.Plotly ? res(window.Plotly) : rej(new Error("Plotly load failed")));
      s.onerror = () => rej(new Error("Failed to load Plotly CDN"));
      document.head.appendChild(s);
    });
    return plotlyPromise;
  }

  function getCtrl(slot) {
    if (activeCtrl[slot]) activeCtrl[slot].abort();
    return (activeCtrl[slot] = new AbortController());
  }

  const fmtLon = (lon) => {
    const l = ((lon % 360) + 360) % 360;
    if (Math.abs(l) < 1e-4 || Math.abs(l - 360) < 1e-4) return "0°";
    if (Math.abs(l - 180) < 1e-4) return "180°";
    return l < 180 ? `${Math.round(l)}°E` : `${Math.round(360 - l)}°W`;
  };

  const fmtLat = (lat) =>
    Math.abs(lat) < 1e-4 ? "0°" : lat > 0 ? `${Math.round(lat)}°N` : `${Math.round(Math.abs(lat))}°S`;

  function computeLonTicks(lons) {
    if (!lons?.length) return { tickvals: [], ticktext: [] };
    const lo0 = lons[0];
    const lo1 = lons[lons.length - 1];
    const span = lo1 - lo0;
    const step = span > 200 ? 30 : span > 90 ? 20 : span > 35 ? 10 : 5;
    const tickvals = [];
    for (let t = Math.ceil(lo0 / step) * step; t <= lo1 + 1e-6; t += step) tickvals.push(t);
    return { tickvals, ticktext: tickvals.map(fmtLon) };
  }

  function prepareMount(slotEl) {
    slotEl.classList.add("has-plotly");
    slotEl.innerHTML = "";
    const m = document.createElement("div");
    m.className = "plotly-stage";
    slotEl.appendChild(m);
    return m;
  }

  async function fetchJson(path, params, slotKey) {
    const key = cacheKeyOf(path, params);
    if (memJson.has(key)) return memJson.get(key);
    const saved = await idbGet(key);
    if (saved?.kind === "json" && saved.data) {
      setMemJson(key, saved.data);
      return saved.data;
    }
    const res = await fetch(`${API_BASE}${key}`, {
      headers: NGROK_HEADERS,
      signal: getCtrl(slotKey).signal,
    });
    if (!res.ok) throw new Error(await readErrorMessage(res));
    const data = await res.json();
    setMemJson(key, data);
    idbSet({ key, kind: "json", data, savedAt: Date.now() });
    return data;
  }

  async function loadImageIntoSlot(slotEl, slotKey, path, params, altText) {
    const key = cacheKeyOf(path, params);
    const draw = (url) => {
      slotEl.classList.remove("has-plotly");
      slotEl.innerHTML = "";
      const img = document.createElement("img");
      img.src = url;
      img.alt = altText;
      img.className = "sst-static-img";
      slotEl.appendChild(img);
    };
    if (memBlobUrl.has(key)) {
      draw(memBlobUrl.get(key));
      return;
    }
    const saved = await idbGet(key);
    if (saved?.kind === "blob" && saved.data instanceof Blob) {
      draw(setMemBlob(key, saved.data));
      return;
    }
    slotEl.classList.remove("has-plotly");
    slotEl.innerHTML = `<div class="plot-loading">Rendering ${altText}...</div>`;
    const res = await fetch(`${API_BASE}${key}`, {
      headers: NGROK_HEADERS,
      signal: getCtrl(slotKey).signal,
    });
    if (!res.ok) throw new Error(await readErrorMessage(res));
    const blob = await res.blob();
    idbSet({ key, kind: "blob", data: blob, savedAt: Date.now() });
    draw(setMemBlob(key, blob));
  }

  // ==========================================================
  // META & CACHE INVALIDATION
  // ==========================================================
  function formatBanner(m, cached) {
    return `${cached ? "[CACHED] " : "LIVE • "}OISST: ${m.latest_date || "N/A"} • CRW: ${m.crw_latest || "fallback"} • SOHCS: ${m.sohcs_latest || "N/A"} • ${m.subsurface_source || "ARMOR3D"}: ${m.subsurface_latest || "N/A"} • ERSST: ${m.ersst_v5_ready ? "v5" : ""}${m.ersst_v5_ready && m.ersst_v6_ready ? "/" : ""}${m.ersst_v6_ready ? "v6" : ""}`;
  }

  async function loadMeta() {
    const bar = document.getElementById("oisst-status-bar");
    const k = "/api/sst/meta";
    try {
      const res = await fetch(`${API_BASE}${k}`, { headers: NGROK_HEADERS });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const m = await res.json();
      const sig = [
        m.latest_date || "",
        m.crw_latest || "",
        m.sohcs_latest || "",
        m.subsurface_latest || "",
      ].join("|");
      const prev = localStorage.getItem("tcatawx_sst_meta_sig");
      if (prev && prev !== sig) await clearDailyCache();
      localStorage.setItem("tcatawx_sst_meta_sig", sig);
      setMemJson(k, m);
      idbSet({ key: k, kind: "json", data: m, savedAt: Date.now() });
      if (bar) {
        bar.textContent = formatBanner(m, false);
        bar.classList.remove("error");
        bar.classList.add("ready");
      }
    } catch (err) {
      const saved = await idbGet(k);
      if (saved?.data && bar) {
        bar.textContent = formatBanner(saved.data, true);
        bar.classList.remove("error");
        bar.classList.add("ready");
      } else if (bar) {
        bar.textContent = `Backend unreachable (${err.message}).`;
        bar.classList.remove("ready");
        bar.classList.add("error");
      }
    }
  }

  // ==========================================================
  // SHARED BOX 1 & BOX 4 SOURCE → TYPE MAPPING
  // ==========================================================
  const SRC_TYPES = {
    oisst:   ["Anomaly", "SST", "Detrended Anomaly", "Change", "Anomaly + Records"],
    crw:     ["Anomaly", "SST", "Detrended Anomaly", "Change", "Anomaly + Records"],
    sohcs:   ["TCHP"],
    armor3d: ["TCHP", "HC300", "T300 Anomaly", "26.5C Depth Anomaly", "20C Depth Anomaly"],
  };

  function syncBoxControls(prefix, rebuildTypes = true) {
    const srcEl = document.getElementById(`${prefix}-source`);
    const typeEl = document.getElementById(`${prefix}-type`);
    if (!srcEl || !typeEl) return;

    const src = srcEl.value || "oisst";
    const allowed = SRC_TYPES[src] || SRC_TYPES.oisst;
    if (rebuildTypes) {
      const prev = typeEl.value;
      typeEl.innerHTML = "";
      allowed.forEach((lbl) => {
        const o = document.createElement("option");
        o.value = o.textContent = lbl;
        typeEl.appendChild(o);
      });
      typeEl.value = allowed.includes(prev) ? prev : allowed[0];
    }

    const t = typeEl.value;
    const isSstSrc = src === "oisst" || src === "crw";
    const isTchp = (src === "armor3d" || src === "sohcs") && t === "TCHP";

    const climEl = document.getElementById(`${prefix}-clim`);
    const rmEl = document.getElementById(`${prefix}-rm15`);
    const chEl = document.getElementById(`${prefix}-change-days`);
    const contEl = document.getElementById(`${prefix}-contours`);

    if (climEl) climEl.style.display = isSstSrc ? "inline-block" : "none";
    if (rmEl?.parentElement) rmEl.parentElement.style.display = src === "oisst" ? "inline-flex" : "none";
    if (chEl) chEl.style.display = isSstSrc && t === "Change" ? "inline-block" : "none";
    if (contEl?.parentElement) {
      const showCont = prefix === "map" ? isSstSrc || isTchp : isTchp;
      contEl.parentElement.style.display = showCont ? "inline-flex" : "none";
    }
  }

  function syncBox1Controls(rebuild = true) { syncBoxControls("map", rebuild); }
  function syncBox4Controls(rebuild = true) { syncBoxControls("imap", rebuild); }

  // ==========================================================
  // BOX 1: STATIC MAP (OISST / CRW / SOHCS / ARMOR3D + CONTOURS + GIF)
  // ==========================================================
  async function updateStaticMap() {
    syncBox1Controls(false);
    const source = document.getElementById("map-source")?.value || "oisst";
    const type = document.getElementById("map-type")?.value || "Anomaly";
    const region = document.getElementById("map-region")?.value || "Global";
    const clim = document.getElementById("map-clim")?.value || "1991-2020";
    const boxes = document.getElementById("map-boxes")?.value || "auto";
    const rm15 = document.getElementById("map-rm15")?.checked ? "1" : "0";
    const cEl = document.getElementById("map-contours");
    const contours = cEl ? (cEl.checked ? "1" : "0") : "1";
    const change_days = document.getElementById("map-change-days")?.value || "7";
    const slot = document.getElementById("map-plot");
    if (!slot) return;

    try {
      await loadImageIntoSlot(
        slot,
        "box1",
        "/api/sst/map_v2.png",
        { source, type, region, clim, boxes, rm15, change_days, contours, v: "9" },
        `${source.toUpperCase()} ${region} ${type}`
      );
    } catch (err) {
      if (err.name !== "AbortError") showSlotError(slot, "Map error", err.message);
    }
  }

  // ==========================================================
  // BOX 2: REGIONAL GRAPHS (Static PNG Default + Interactive Toggle)
  // ==========================================================
  function enforceRelNino() {
    const r = document.getElementById("graph-region");
    const t = document.getElementById("graph-type");
    if (!r || !t) return;
    const isRel = r.value === "Relative Nino";
    Array.from(t.options).forEach((o) => {
      if (o.value === "SST" || o.textContent.trim() === "SST") o.disabled = isRel;
    });
    if (isRel && t.value !== "Anomaly") t.value = "Anomaly";
  }

  async function updateGraph() {
    enforceRelNino();
    const region = document.getElementById("graph-region")?.value || "Nino 3.4";
    const type = region === "Relative Nino" ? "Anomaly" : document.getElementById("graph-type")?.value || "Anomaly";
    const range = document.getElementById("graph-range")?.value || "90d";
    const clim = document.getElementById("graph-clim")?.value || "both";
    const mode = document.getElementById("graph-mode")?.value || "static";
    const rm15 = document.getElementById("graph-rm15")?.checked ?? true;
    const slot = document.getElementById("graph-plot");
    if (!slot) return;

    if (mode === "static") {
      try {
        await loadImageIntoSlot(
          slot,
          "box2",
          "/api/sst/graph.png",
          { type, region, range, clim, rm15: rm15 ? "1" : "0", v: "9" },
          `${region} ${type}`
        );
      } catch (err) {
        if (err.name !== "AbortError") showSlotError(slot, "Graph error", err.message);
      }
      return;
    }

    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading interactive ${region} graph...</div>`;
    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson("/api/sst/graph_data", { type, region, range, v: "9" }, "box2"),
      ]);
      const mount = prepareMount(slot);
      const traces = [];
      const layout = {
        autosize: true,
        height: 440,
        margin: { l: 58, r: 22, t: 58, b: 64 },
        hovermode: "x unified",
        paper_bgcolor: "#ffffff",
        plot_bgcolor: "#fafbfc",
        legend: { orientation: "h", y: -0.22 },
        font: { size: 11.5 },
      };

      if (range === "1982-2025") {
        const m = d.monthly;
        if (type === "SST") {
          traces.push({ x: m.dates, y: m.sst, name: "Monthly", mode: "lines", line: { color: "rgba(239,68,68,0.45)", width: 1 } });
          traces.push({ x: m.dates, y: m.sst_12m, name: "12M Mean", mode: "lines", line: { color: "#b91c1c", width: 2.4 } });
          layout.yaxis = { title: "SST (°C)" };
        } else {
          if (clim === "both" || clim === "1991-2020") {
            traces.push({ x: m.dates, y: m.anom_9120, name: "Monthly (91–20)", mode: "lines", line: { color: "rgba(220,38,38,0.35)", width: 1 } });
            traces.push({ x: m.dates, y: m.anom_9120_12m, name: "12M (91–20)", mode: "lines", line: { color: "#b91c1c", width: 2.3 }, fill: "tozeroy", fillcolor: "rgba(239,68,68,0.10)" });
            traces.push({ x: m.dates, y: m.trend_9120, name: `Trend (${d.trend_decade >= 0 ? "+" : ""}${d.trend_decade}°C/dec)`, mode: "lines", line: { color: "#111827", dash: "dot", width: 1.5 } });
          }
          if (clim === "both" || clim === "1996-2025") {
            traces.push({ x: m.dates, y: m.anom_9625_12m, name: "12M (96–25)", mode: "lines", line: { color: "#7c3aed", dash: "dash", width: 2.0 } });
          }
          layout.yaxis = { title: "SST Anomaly (°C)", zeroline: true, zerolinecolor: "#111827" };
        }
        layout.title = `${d.region} (${d.bounds_label}) — 1982–2025`;
      } else if (range === "yearly") {
        const cur = d.cur_series;
        const prev = d.prev_series;
        const doys = Array.from({ length: 366 }, (_, i) => i + 1);
        const hk = type === "SST" ? "sst" : clim === "1996-2025" ? "anom_9625" : "anom_9120";
        let first = true;
        for (const [yr, hd] of Object.entries(d.hist_years || {})) {
          traces.push({
            x: hd.doy, y: hd[hk], name: first ? `1982–${d.prev_year - 1}` : yr,
            legendgroup: "h82", showlegend: first, mode: "lines",
            line: { color: "rgba(148,163,184,0.34)", width: 1 },
            hovertemplate: `${yr}: %{y:.2f}°C<extra></extra>`,
          });
          first = false;
        }
        if (type === "SST") {
          if ((clim === "both" || clim === "1991-2020") && d.c9120_doy) {
            traces.push({ x: doys, y: d.c9120_doy, name: "91–20 Clim", mode: "lines", line: { color: "#334155", dash: "dash", width: 1.8 } });
          }
          if ((clim === "both" || clim === "1996-2025") && d.c9625_doy) {
            traces.push({ x: doys, y: d.c9625_doy, name: "96–25 Clim", mode: "lines", line: { color: "#7c3aed", dash: "dot", width: 1.8 } });
          }
          const k = rm15 ? "sst_15d" : "sst";
          traces.push({ x: prev.doy, y: prev[k], name: `${d.prev_year}`, mode: "lines", line: { color: "#2563eb", width: 2.0 } });
          traces.push({ x: cur.doy, y: cur[k], name: `${d.cur_year}`, mode: "lines", line: { color: "#dc2626", width: 2.8 } });
          layout.yaxis = { title: "SST (°C)" };
        } else {
          if (clim === "both" || clim === "1991-2020") {
            const k = rm15 ? "anom_9120_15d" : "anom_9120";
            traces.push({ x: prev.doy, y: prev[k], name: `${d.prev_year} (91–20)`, mode: "lines", line: { color: "#2563eb", width: 1.9 } });
            traces.push({ x: cur.doy, y: cur[k], name: `${d.cur_year} (91–20)`, mode: "lines", line: { color: "#dc2626", width: 2.8 } });
          }
          if (clim === "both" || clim === "1996-2025") {
            traces.push({ x: cur.doy, y: cur[rm15 ? "anom_9625_15d" : "anom_9625"], name: `${d.cur_year} (96–25)`, mode: "lines", line: { color: "#7c3aed", dash: "dash", width: 2.2 } });
          }
          layout.yaxis = { title: "SST Anomaly (°C)", zeroline: true, zerolinecolor: "#111827" };
        }
        layout.hovermode = "closest";
        layout.xaxis = {
          tickvals: [1, 32, 61, 92, 122, 153, 183, 214, 245, 275, 306, 336],
          ticktext: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
          range: [1, 366],
        };
        layout.title = `${d.region} — Yearly (1982–${d.cur_year})`;
      } else {
        const s = d.series;
        if (type === "SST") {
          if (clim === "both" || clim === "1991-2020") {
            traces.push({ x: s.dates, y: s.clim_9120, name: "91–20 Clim", mode: "lines", line: { color: "#475569", dash: "dash", width: 1.6 } });
          }
          if (clim === "both" || clim === "1996-2025") {
            traces.push({ x: s.dates, y: s.clim_9625, name: "96–25 Clim", mode: "lines", line: { color: "#7c3aed", dash: "dot", width: 1.8 } });
          }
          traces.push({ x: s.dates, y: s.sst, name: "Daily", mode: "lines", line: { color: rm15 ? "rgba(239,68,68,0.45)" : "#dc2626", width: rm15 ? 1.1 : 2.2 } });
          if (rm15) traces.push({ x: s.dates, y: s.sst_15d, name: "15D Mean", mode: "lines", line: { color: "#b91c1c", width: 2.6 } });
          layout.yaxis = { title: "SST (°C)" };
        } else {
          if (clim === "both" || clim === "1991-2020") {
            traces.push({ x: s.dates, y: s.anom_9120, name: "Daily (91–20)", mode: "lines", line: { color: rm15 ? "rgba(220,38,38,0.38)" : "#dc2626", width: rm15 ? 1.0 : 2.2 } });
            if (rm15) {
              traces.push({ x: s.dates, y: s.anom_9120_15d, name: "15D (91–20)", mode: "lines", line: { color: "#b91c1c", width: 2.6 }, fill: "tozeroy", fillcolor: "rgba(239,68,68,0.10)" });
            }
          }
          if (clim === "both" || clim === "1996-2025") {
            traces.push({ x: s.dates, y: rm15 ? s.anom_9625_15d : s.anom_9625, name: "96–25", mode: "lines", line: { color: "#7c3aed", dash: "dash", width: 2.2 } });
          }
          layout.yaxis = { title: "SST Anomaly (°C)", zeroline: true, zerolinecolor: "#111827" };
        }
        layout.title = `${d.region} — ${range === "90d" ? "Past 90 Days" : "Past 365 Days"}`;
      }

      await PlotlyLib.newPlot(mount, traces, layout, { responsive: true, displaylogo: false });
    } catch (err) {
      if (err.name !== "AbortError") showSlotError(slot, "Graph error", err.message);
    }
  }

  // ==========================================================
  // BOX 3: HOVMÖLLER & ELI (UP TO 10 YRS, DEFAULT 1 YR)
  // ==========================================================
  async function updateHovmoller() {
    const type = document.getElementById("hovmoller-type")?.value || "Anomaly SST";
    const band = document.getElementById("hovmoller-band")?.value || "5N-5S";
    const clim = document.getElementById("hovmoller-clim")?.value || "1991-2020";
    const days = String(Math.min(3650, Math.max(30, parseInt(document.getElementById("hovmoller-days")?.value || "365", 10))));
    const rm15 = document.getElementById("hovmoller-rm15")?.checked ? "1" : "0";
    const slot = document.getElementById("sub-plot");
    if (!slot) return;

    const numDays = parseInt(days, 10);
    const rangeLbl = numDays >= 365 ? `${(numDays / 365).toFixed(numDays % 365 === 0 ? 0 : 1)} yr` : `${numDays}d`;

    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading ${type} (${band} • ${rangeLbl})...</div>`;
    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson("/api/sst/hovmoller_v2", { type, band, clim, days, rm15, v: "10" }, "box3"),
      ]);
      const mount = prepareMount(slot);
      const plotH = numDays > 1095 ? 520 : 440;
      const yTickFmt = numDays >= 730 ? "%Y-%m" : "%b %Y";

      if (d.mode === "hovmoller") {
        const { tickvals, ticktext } = computeLonTicks(d.lons);
        await PlotlyLib.newPlot(
          mount,
          [
            {
              type: "heatmap",
              x: d.lons, y: d.dates, z: d.z,
              zmin: d.zmin, zmax: d.zmax,
              colorscale: d.colorscale,
              zsmooth: false,
              reversescale: false,
              colorbar: {
                title: type === "Mean SST" ? "°C" : "Anom °C",
                thickness: 14,
                tickvals: type === "Mean SST"
                  ? [-2, 5, 10, 15, 20, 25.5, 26.5, 28, 30, 32, 35]
                  : [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5],
              },
              hovertemplate: "Date: %{y}<br>Lon: %{x:.1f}°E<br>Val: %{z:.2f}°C<extra></extra>",
            },
          ],
          {
            autosize: true,
            height: plotH,
            title: `${d.type} Hovmöller (${d.band} • ${d.clim} • ${rangeLbl})`,
            margin: { l: 82, r: 24, t: 50, b: 48 },
            xaxis: { title: d.band_desc || "Longitude", tickvals, ticktext },
            yaxis: { title: "Date", autorange: "reversed", tickformat: yTickFmt, nticks: numDays >= 1825 ? 12 : 10 },
            font: { size: 11.5 },
          },
          { responsive: true, displaylogo: false }
        );
      } else {
        const traces = [
          { x: d.dates, y: d.rm15 ? d.eli_15d : d.eli, name: "ELI", mode: "lines", line: { color: "#dc2626", width: numDays > 1095 ? 1.6 : 2.5 }, yaxis: "y1" },
          { x: d.dates, y: d.eli_clim_9120, name: "ELI 91–20", mode: "lines", line: { color: "#475569", dash: "dash", width: 1.5 }, yaxis: "y1" },
          { x: d.dates, y: d.eli_clim_9625, name: "ELI 96–25", mode: "lines", line: { color: "#7c3aed", dash: "dot", width: 1.6 }, yaxis: "y1" },
        ];
        const layout = {
          autosize: true,
          height: plotH,
          title: `${d.type} (${d.band} • ${rangeLbl})`,
          margin: { l: 62, r: 62, t: 52, b: 64 },
          hovermode: "x unified",
          legend: { orientation: "h", y: -0.24 },
          xaxis: { tickformat: yTickFmt },
          yaxis: { title: "ELI (°E)" },
          font: { size: 11.5 },
        };
        if (d.nino_9120) {
          traces.push({ x: d.dates, y: d.nino_9120, name: `${d.nino_label} (91–20)`, mode: "lines", line: { color: "#2563eb", width: numDays > 1095 ? 1.5 : 2.2 }, yaxis: "y2" });
          traces.push({ x: d.dates, y: d.nino_9625, name: `${d.nino_label} (96–25)`, mode: "lines", line: { color: "#0d9488", dash: "dash", width: 1.7 }, yaxis: "y2" });
          layout.yaxis2 = { title: `${d.nino_label} (°C)`, overlaying: "y", side: "right", zeroline: true };
        }
        await PlotlyLib.newPlot(mount, traces, layout, { responsive: true, displaylogo: false });
      }
    } catch (err) {
      if (err.name !== "AbortError") showSlotError(slot, "Hovmöller error", err.message);
    }
  }

  // ==========================================================
  // BOX 4: INTERACTIVE MAP (OISST / CRW / SOHCS / ARMOR3D + TCHP CONTOURS)
  // ==========================================================
  async function updateInteractiveMap() {
    syncBox4Controls(false);
    const source = document.getElementById("imap-source")?.value || "oisst";
    const type = document.getElementById("imap-type")?.value || "Anomaly";
    const region = document.getElementById("imap-region")?.value || "Global";
    const clim = document.getElementById("imap-clim")?.value || "1991-2020";
    const boxes = document.getElementById("imap-boxes")?.value || "auto";
    const rm15 = document.getElementById("imap-rm15")?.checked ? "1" : "0";
    const change_days = document.getElementById("imap-change-days")?.value || "7";
    const showContours = document.getElementById("imap-contours")?.checked ?? true;
    const slot = document.getElementById("imap-plot");
    if (!slot) return;

    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading interactive ${source.toUpperCase()} ${type}...</div>`;
    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson(
          "/api/sst/map_data",
          { source, type, region, clim, boxes, rm15, change_days, v: "9" },
          "box4"
        ),
      ]);
      const mount = prepareMount(slot);
      const isOcean2d = d.source === "armor3d" || d.source === "sohcs";

      const custom = d.lats.map((lat, j) => {
        const ls = fmtLat(lat);
        return d.lons.map((lon, i) => {
          if (isOcean2d) {
            const v = d.z[j][i];
            if (v === null) return `${ls}, ${fmtLon(lon)}<br>Land / No data`;
            const sign = d.is_anom && v >= 0 ? "+" : "";
            return `<b>${ls}, ${fmtLon(lon)}</b><br>${d.type}: <b>${sign}${v} ${d.unit}</b>`;
          }
          const s = d.sst[j][i];
          if (s === null) return `${ls}, ${fmtLon(lon)}<br>Land / No data`;
          const a1 = d.anom_9120[j][i];
          const a2 = d.anom_9625[j][i];
          const v = d.z[j][i];
          return `<b>${ls}, ${fmtLon(lon)}</b><br>${d.type}: <b>${v >= 0 && d.type !== "SST" ? "+" : ""}${v}°C</b><br>SST: ${s}°C<br>91–20: ${a1 >= 0 ? "+" : ""}${a1}°C<br>96–25: ${a2 >= 0 ? "+" : ""}${a2}°C`;
        });
      });

      const traces = [
        {
          type: "heatmap",
          x: d.lons, y: d.lats, z: d.z,
          text: custom,
          hovertemplate: "%{text}<extra></extra>",
          zmin: d.zmin, zmax: d.zmax,
          colorscale: d.colorscale,
          zsmooth: false,
          reversescale: false,
          colorbar: { title: d.unit || "°C", thickness: 14, tickvals: d.tickvals || undefined },
        },
      ];

      // Crisp TCHP contours: 16, 100, 125, 160, 200 (regular) + 50 (thick bold)
      if (showContours && d.contour_levels?.length) {
        const majors = new Set(d.contour_major || []);
        for (const lvl of d.contour_levels) {
          const isMaj = majors.has(lvl);
          traces.push({
            type: "contour",
            x: d.lons, y: d.lats, z: d.z,
            autocontour: false,
            contours: {
              coloring: "none",
              start: lvl, end: lvl, size: 1,
              showlabels: true,
              labelfont: { size: isMaj ? 13 : 10, color: "#000000" },
            },
            line: { color: isMaj ? "#000000" : "#111827", width: isMaj ? 2.8 : 1.0, smoothing: 0.85 },
            showscale: false,
            hoverinfo: "skip",
            name: isMaj ? `${lvl} kJ/cm²` : `${lvl}`,
            showlegend: isMaj,
          });
        }
      }

      traces.push({
        type: "scatter",
        mode: "lines",
        x: d.coast_x, y: d.coast_y,
        line: { color: "#1f1f1f", width: 0.9 },
        hoverinfo: "skip",
        showlegend: false,
      });

      if (!isOcean2d && type === "Anomaly + Records") {
        if (d.rec_warm?.x?.length) {
          traces.push({
            type: "scatter", mode: "markers", x: d.rec_warm.x, y: d.rec_warm.y,
            name: `Record Warm (vs 1982–${d.hist_end_year})`,
            marker: { color: "#ffffff", size: 3.5, line: { color: "#260010", width: 0.5 } },
            hoverinfo: "skip",
          });
        }
        if (d.rec_cold?.x?.length) {
          traces.push({
            type: "scatter", mode: "markers", x: d.rec_cold.x, y: d.rec_cold.y,
            name: `Record Cold (vs 1982–${d.hist_end_year})`,
            marker: { color: "#00e5ff", size: 3.5, line: { color: "#00004d", width: 0.5 } },
            hoverinfo: "skip",
          });
        }
      }

      const shapes = (d.boxes || []).map((bx) => ({
        type: "rect", x0: bx.lon_w, x1: bx.lon_e, y0: bx.lat_s, y1: bx.lat_n,
        line: { color: bx.color, width: 2, dash: "dash" }, fillcolor: "rgba(0,0,0,0)",
      }));
      const annotations = (d.boxes || []).map((bx) => ({
        x: (bx.lon_w + bx.lon_e) / 2, y: bx.lat_n, yshift: 8,
        text: `<b>${bx.name}</b>`, showarrow: false,
        font: { size: 10, color: bx.color }, bgcolor: "rgba(255,255,255,0.82)",
      }));

      const [lonW, lonE, latS, latN] = d.bounds;
      const { tickvals, ticktext } = computeLonTicks([lonW, lonE]);
      const titleSrc = d.source_label || source.toUpperCase();
      await PlotlyLib.newPlot(
        mount,
        traces,
        {
          autosize: true,
          height: 440,
          title: `Interactive ${titleSrc} — ${d.region}: ${d.type} • ${d.date_label}`,
          margin: { l: 54, r: 18, t: 50, b: 46 },
          paper_bgcolor: "#ffffff",
          plot_bgcolor: "#969696",
          xaxis: { range: [lonW, lonE], tickvals, ticktext, constrain: "domain" },
          yaxis: { range: [latS, latN], scaleanchor: "x", scaleratio: 1 },
          shapes,
          annotations,
          legend: { orientation: "h", y: -0.15 },
          font: { size: 11.5 },
        },
        { responsive: true, displaylogo: false }
      );
    } catch (err) {
      if (err.name !== "AbortError") showSlotError(slot, "Interactive map error", err.message);
    }
  }

  // ==========================================================
  // BOX 5: DEDICATED 0–500 m SUBSURFACE CROSS SECTION
  //        (Mean / Clim / Anomaly + CRW ±5/6/8/10°C + Contours)
  // ==========================================================
  async function updateSubsurface() {
    const plotType = document.getElementById("sub-type")?.value || "anomaly";
    const band = document.getElementById("sub-band")?.value || "5N-5S";
    const scaleEl = document.getElementById("sub-scale");
    const scale = Number(scaleEl?.value || "5");
    const mode = document.getElementById("sub-mode")?.value || "interactive";
    const showContours = document.getElementById("sub-contours")?.checked ?? true;
    const slot = document.getElementById("subsurface-plot");
    if (!slot) return;

    if (scaleEl) scaleEl.style.display = plotType === "anomaly" ? "inline-block" : "none";

    if (mode === "static") {
      try {
        await loadImageIntoSlot(
          slot,
          "box5",
          "/api/sst/subsurface.png",
          { band, type: plotType, scale, contours: showContours ? "1" : "0", v: "9" },
          `Subsurface ${plotType} 0–500m (${band})`
        );
      } catch (err) {
        if (err.name !== "AbortError") showSlotError(slot, "Subsurface error", err.message);
      }
      return;
    }

    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading 0–500 m subsurface ${plotType} (${band})...</div>`;
    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson("/api/sst/subsurface", { band, scale, v: "9" }, "box5"),
      ]);
      const mount = prepareMount(slot);
      const { tickvals, ticktext } = computeLonTicks(d.lons);

      const isMean = plotType === "mean";
      const isClim = plotType === "clim";
      const z = isMean ? d.z_temp : isClim ? d.z_clim : d.z_anom;
      const cbTitle = isMean ? "Temp °C" : isClim ? "Clim °C" : "Anom °C";
      const hoverFmt = isMean || isClim ? "%{z:.2f}°C" : "%{z:+.2f}°C";

      const traces = [
        {
          type: "heatmap",
          x: d.lons, y: d.depths, z,
          zmin: isMean || isClim ? d.zmin_temp : d.zmin_anom,
          zmax: isMean || isClim ? d.zmax_temp : d.zmax_anom,
          colorscale: isMean || isClim ? d.colorscale_temp : d.colorscale_anom,
          reversescale: false,
          zsmooth: false,
          colorbar: {
            title: cbTitle,
            thickness: 14,
            tickvals: isMean || isClim ? d.tickvals_temp : d.tickvals_anom,
          },
          hovertemplate: `Lon: %{x:.1f}°E<br>Depth: %{y:.0f}m<br>${cbTitle}: ${hoverFmt}<extra></extra>`,
        },
      ];

      if (showContours) {
        if (isMean || isClim) {
          traces.push({
            type: "contour", x: d.lons, y: d.depths, z, autocontour: false,
            contours: { coloring: "none", start: 8, end: 30, size: 2, showlabels: true, labelfont: { size: 10, color: "#111827" } },
            line: { color: "#111827", width: 0.9, smoothing: 0.85 },
            showscale: false, hoverinfo: "skip", showlegend: false,
          });
        } else {
          const step = scale <= 6 ? 1 : 2;
          traces.push({
            type: "contour", x: d.lons, y: d.depths, z, autocontour: false,
            contours: { coloring: "none", start: step, end: scale, size: step, showlabels: true, labelfont: { size: 10, color: "#111827" } },
            line: { color: "#111827", width: 0.9, smoothing: 0.85 },
            showscale: false, hoverinfo: "skip", showlegend: false,
          });
          traces.push({
            type: "contour", x: d.lons, y: d.depths, z, autocontour: false,
            contours: { coloring: "none", start: -scale, end: -step, size: step, showlabels: true, labelfont: { size: 10, color: "#0f172a" } },
            line: { color: "#0f172a", width: 0.9, dash: "dash", smoothing: 0.85 },
            showscale: false, hoverinfo: "skip", showlegend: false,
          });
        }
      }

      if (isMean) {
        traces.push({ x: d.lons, y: d.d265, name: "26.5°C Actual", mode: "lines", line: { color: "#ffe600", width: 2.6 } });
        traces.push({ x: d.lons, y: d.d20,  name: "20.0°C Actual", mode: "lines", line: { color: "#111111", width: 2.6 } });
      } else if (isClim) {
        traces.push({ x: d.lons, y: d.d265_clim, name: "26.5°C Clim", mode: "lines", line: { color: "#ffe600", width: 2.6, dash: "dot" } });
        traces.push({ x: d.lons, y: d.d20_clim,  name: "20.0°C Clim", mode: "lines", line: { color: "#111111", width: 2.6, dash: "dash" } });
      } else {
        traces.push({ x: d.lons, y: d.d265,      name: "26.5°C Actual", mode: "lines", line: { color: "#ffe600", width: 2.5 } });
        traces.push({ x: d.lons, y: d.d265_clim, name: "26.5°C Clim",   mode: "lines", line: { color: "#fff59d", width: 1.8, dash: "dot" } });
        traces.push({ x: d.lons, y: d.d20,       name: "20.0°C Actual", mode: "lines", line: { color: "#111111", width: 2.5 } });
        traces.push({ x: d.lons, y: d.d20_clim,  name: "20.0°C Clim",   mode: "lines", line: { color: "#475569", width: 1.8, dash: "dash" } });
      }

      const titleTxt = isMean
        ? `${d.source} Subsurface Mean Temp (0–500 m) — ${d.band} (${d.band_desc}) • ${d.date}`
        : isClim
        ? `1991–2020 Subsurface Climatology (0–500 m) — ${d.band} (${d.band_desc})`
        : `${d.source} Subsurface Temp Anomaly (CRW −${scale}..+${scale}°C, 0–500 m) — ${d.band} • ${d.date}<br><sup>${d.clim_info || ""}</sup>`;

      await PlotlyLib.newPlot(
        mount,
        traces,
        {
          autosize: true,
          height: 470,
          title: titleTxt,
          margin: { l: 62, r: 24, t: 62, b: 64 },
          xaxis: { title: d.band_desc || "Longitude", tickvals, ticktext },
          yaxis: { title: "Depth (m)", autorange: false, range: [500, 0] },
          legend: { orientation: "h", y: -0.22 },
          font: { size: 11.5 },
        },
        { responsive: true, displaylogo: false }
      );
    } catch (err) {
      if (err.name !== "AbortError") showSlotError(slot, "Subsurface error", err.message);
    }
  }

  // ==========================================================
  // BOX 6: ERSSTv5 / ERSSTv6 (SMOOTH COLOURS + CONTOURS SWITCH)
  // ==========================================================
  let ersstDates = [];
  let ersstPlaying = false;
  let ersstTimeout = null;

  function stopErsst() {
    ersstPlaying = false;
    if (ersstTimeout) {
      clearTimeout(ersstTimeout);
      ersstTimeout = null;
    }
    const b = document.getElementById("ersst-play-btn");
    if (b) b.textContent = "PLAY";
  }

  async function initErsst() {
    stopErsst();
    const ver = document.getElementById("ersst-ver")?.value || "v6";
    const slider = document.getElementById("ersst-slider");
    const mapSlot = document.getElementById("ersst-map-plot");
    if (!slider || !mapSlot) return;
    try {
      const m = await fetchJson("/api/sst/ersst_meta", { ver }, "ersst_meta");
      ersstDates = m.dates || [];
      slider.min = 0;
      slider.max = Math.max(0, ersstDates.length - 1);
      slider.value = slider.max;
      await Promise.all([updateErsstMap(), updateErsstGraph()]);
    } catch (err) {
      if (err.name !== "AbortError") showSlotError(mapSlot, "ERSST error", err.message);
    }
  }

  async function updateErsstMap() {
    const ver = document.getElementById("ersst-ver")?.value || "v6";
    const mode = document.getElementById("ersst-mode")?.value || "Anomaly";
    const region = document.getElementById("ersst-region")?.value || "Global";
    const ecEl = document.getElementById("ersst-contours");
    const contours = ecEl ? (ecEl.checked ? "1" : "0") : "1";
    const slider = document.getElementById("ersst-slider");
    const slot = document.getElementById("ersst-map-plot");
    if (!slider || !slot) return;
    const idx = slider.value;
    const lbl = document.getElementById("ersst-date-label");
    if (lbl) lbl.textContent = ersstDates[idx] || "";

    try {
      await loadImageIntoSlot(
        slot,
        "ersst_map",
        "/api/sst/map_v2.png",
        { source: `ersst_${ver}`, type: mode, region, ersst_idx: idx, boxes: "off", contours, v: "9" },
        `ERSST${ver} ${ersstDates[idx] || ""}`
      );
    } catch (err) {
      if (err.name !== "AbortError") showSlotError(slot, "ERSST map error", err.message);
    }
  }

  async function updateErsstGraph() {
    const ver = document.getElementById("ersst-ver")?.value || "v6";
    const raw = document.getElementById("ersst-mode")?.value || "Anomaly";
    const region = document.getElementById("ersst-graph-region")?.value || "Nino 3.4";
    const mode = region === "Relative Nino"
      ? "Anomaly"
      : raw === "Mean"
      ? "Mean"
      : raw.includes("Detrended")
      ? "Detrended"
      : "Anomaly";
    const slot = document.getElementById("ersst-graph-plot");
    if (!slot) return;

    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading ERSST${ver} history...</div>`;
    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson("/api/sst/ersst_graph", { ver, region, mode }, "ersst_graph"),
      ]);
      const mount = prepareMount(slot);
      await PlotlyLib.newPlot(
        mount,
        [
          { x: d.dates, y: d.values, name: "Monthly", mode: "lines", line: { color: "rgba(42,85,132,0.35)", width: 1 } },
          { x: d.dates, y: d.rm12, name: "12M Mean", mode: "lines", line: { color: "#b91c1c", width: 2.2 } },
        ],
        {
          autosize: true,
          height: 420,
          title: `ERSST${d.ver.toUpperCase()} — ${d.region} ${d.mode} (${d.dates[0]} to ${d.dates[d.dates.length - 1]})`,
          margin: { l: 55, r: 20, t: 50, b: 48 },
          yaxis: { title: d.mode === "Mean" ? "SST (°C)" : "Anomaly (°C)", zeroline: d.mode !== "Mean" },
          legend: { orientation: "h", y: -0.18 },
          font: { size: 11.5 },
        },
        { responsive: true, displaylogo: false }
      );
    } catch (err) {
      if (err.name !== "AbortError") showSlotError(slot, "ERSST graph error", err.message);
    }
  }

  async function stepErsst() {
    if (!ersstPlaying || !ersstDates.length) return;
    const s = document.getElementById("ersst-slider");
    if (!s) return;
    s.value = (Number(s.value) + 1) % ersstDates.length;
    await updateErsstMap();
    if (ersstPlaying) ersstTimeout = setTimeout(stepErsst, 550);
  }

  // ==========================================================
  // BOOTSTRAP
  // ==========================================================
  document.addEventListener("DOMContentLoaded", async () => {
    await loadMeta();

    document.getElementById("map-source")?.addEventListener("change", () => {
      syncBox1Controls(true);
      updateStaticMap();
    });
    ["map-type", "map-region", "map-clim", "map-boxes", "map-change-days", "map-rm15", "map-contours"]
      .forEach((id) => document.getElementById(id)?.addEventListener("change", updateStaticMap));

    document.getElementById("map-gif-btn")?.addEventListener("click", async () => {
      const slot = document.getElementById("map-plot");
      const cEl = document.getElementById("map-contours");
      if (!slot) return;
      try {
        await loadImageIntoSlot(
          slot,
          "box1",
          "/api/sst/animate.gif",
          {
            source: document.getElementById("map-source")?.value || "oisst",
            type: document.getElementById("map-type")?.value || "Anomaly",
            region: document.getElementById("map-region")?.value || "Global",
            clim: document.getElementById("map-clim")?.value || "1991-2020",
            days: document.getElementById("gif-days")?.value || "30",
            fps: "5",
            contours: cEl ? (cEl.checked ? "1" : "0") : "1",
            v: "9",
          },
          "Animation GIF"
        );
      } catch (err) {
        if (err.name !== "AbortError") showSlotError(slot, "GIF error", err.message);
      }
    });

    ["graph-type", "graph-region", "graph-range", "graph-clim", "graph-mode", "graph-rm15"]
      .forEach((id) => document.getElementById(id)?.addEventListener("change", updateGraph));

    ["hovmoller-type", "hovmoller-band", "hovmoller-clim", "hovmoller-days", "hovmoller-rm15"]
      .forEach((id) => document.getElementById(id)?.addEventListener("change", updateHovmoller));

    document.getElementById("imap-source")?.addEventListener("change", () => {
      syncBox4Controls(true);
      updateInteractiveMap();
    });
    ["imap-type", "imap-region", "imap-clim", "imap-boxes", "imap-change-days", "imap-rm15", "imap-contours"]
      .forEach((id) => document.getElementById(id)?.addEventListener("change", updateInteractiveMap));

    ["sub-type", "sub-band", "sub-scale", "sub-mode", "sub-contours"]
      .forEach((id) => document.getElementById(id)?.addEventListener("change", updateSubsurface));

    document.getElementById("ersst-ver")?.addEventListener("change", initErsst);
    document.getElementById("ersst-region")?.addEventListener("change", updateErsstMap);
    document.getElementById("ersst-contours")?.addEventListener("change", updateErsstMap);
    document.getElementById("ersst-mode")?.addEventListener("change", () => {
      updateErsstMap();
      updateErsstGraph();
    });
    document.getElementById("ersst-graph-region")?.addEventListener("change", updateErsstGraph);
    document.getElementById("ersst-slider")?.addEventListener("change", updateErsstMap);
    document.getElementById("ersst-slider")?.addEventListener("input", (e) => {
      const l = document.getElementById("ersst-date-label");
      if (l) l.textContent = ersstDates[e.target.value] || "";
    });
    document.getElementById("ersst-play-btn")?.addEventListener("click", (e) => {
      if (ersstPlaying) stopErsst();
      else {
        ersstPlaying = true;
        e.target.textContent = "PAUSE";
        stepErsst();
      }
    });

    syncBox1Controls(true);
    syncBox4Controls(true);
    enforceRelNino();

    updateStaticMap();
    updateGraph();
    updateHovmoller();
    updateInteractiveMap();
    updateSubsurface();
    initErsst();
  });
})();