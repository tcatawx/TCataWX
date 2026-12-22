(() => {
  const API_BASE = (window.SST_API_BASE || "").replace(/\/+$/, "");
  const NGROK_HEADERS = { "ngrok-skip-browser-warning": "true" };

  // ==========================================================
  // PERSISTENT CLIENT CACHE (In-Memory + IndexedDB)
  // ==========================================================
  const DB_NAME = "TCataWX_SST_Cache_v1";
  const STORE_NAME = "responses";
  const MAX_MEM_ENTRIES = 160;

  const memJsonCache = new Map();
  const memBlobUrlCache = new Map();
  const activeControllers = {};
  let dbPromise = null;
  let plotlyLoadPromise = null;

  function openCacheDB() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: "key" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await openCacheDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function idbSet(record) {
    const db = await openCacheDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function clearDailyCacheEntries() {
    for (const [k, url] of memBlobUrlCache.entries()) {
      if (!k.includes("source=ersst_") && !k.startsWith("/api/sst/ersst_")) {
        URL.revokeObjectURL(url);
        memBlobUrlCache.delete(k);
      }
    }
    for (const k of Array.from(memJsonCache.keys())) {
      if (!k.includes("source=ersst_") && !k.startsWith("/api/sst/ersst_")) {
        memJsonCache.delete(k);
      }
    }
    const db = await openCacheDB();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const curReq = store.openCursor();
        curReq.onsuccess = () => {
          const cur = curReq.result;
          if (!cur) return;
          const k = String(cur.key || "");
          if (!k.includes("source=ersst_") && !k.startsWith("/api/sst/ersst_")) {
            cur.delete();
          }
          cur.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function clearAllCache() {
    for (const url of memBlobUrlCache.values()) URL.revokeObjectURL(url);
    memBlobUrlCache.clear();
    memJsonCache.clear();
    const db = await openCacheDB();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  window.clearSSTCache = clearAllCache;

  function setMemJson(key, val) {
    if (memJsonCache.size >= MAX_MEM_ENTRIES) {
      const oldest = memJsonCache.keys().next().value;
      memJsonCache.delete(oldest);
    }
    memJsonCache.set(key, val);
  }

  function setMemBlobUrl(key, blob) {
    if (memBlobUrlCache.has(key)) return memBlobUrlCache.get(key);
    if (memBlobUrlCache.size >= MAX_MEM_ENTRIES) {
      const oldestKey = memBlobUrlCache.keys().next().value;
      URL.revokeObjectURL(memBlobUrlCache.get(oldestKey));
      memBlobUrlCache.delete(oldestKey);
    }
    const url = URL.createObjectURL(blob);
    memBlobUrlCache.set(key, url);
    return url;
  }

  function buildCacheKey(path, params = {}) {
    const sorted = new URLSearchParams();
    Object.keys(params)
      .sort()
      .forEach((k) => {
        if (params[k] !== undefined && params[k] !== null) {
          sorted.set(k, String(params[k]));
        }
      });
    const qs = sorted.toString();
    return qs ? `${path}?${qs}` : path;
  }

  // ==========================================================
  // HELPERS
  // ==========================================================
  function ensurePlotly() {
    if (window.Plotly) return Promise.resolve(window.Plotly);
    if (plotlyLoadPromise) return plotlyLoadPromise;
    plotlyLoadPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.plot.ly/plotly-2.35.2.min.js";
      s.async = true;
      s.onload = () =>
        window.Plotly
          ? resolve(window.Plotly)
          : reject(new Error("Plotly loaded without global"));
      s.onerror = () =>
        reject(new Error("Failed to load Plotly library from CDN"));
      document.head.appendChild(s);
    });
    return plotlyLoadPromise;
  }

  function getController(slotKey) {
    if (activeControllers[slotKey]) activeControllers[slotKey].abort();
    const ctrl = new AbortController();
    activeControllers[slotKey] = ctrl;
    return ctrl;
  }

  function fmtLon(lon) {
    const l = ((lon % 360) + 360) % 360;
    if (Math.abs(l) < 1e-4 || Math.abs(l - 360) < 1e-4) return "0°";
    if (Math.abs(l - 180) < 1e-4) return "180°";
    return l < 180 ? `${Math.round(l)}°E` : `${Math.round(360 - l)}°W`;
  }

  function fmtLat(lat) {
    if (Math.abs(lat) < 1e-4) return "0°";
    return lat > 0 ? `${Math.round(lat)}°N` : `${Math.round(Math.abs(lat))}°S`;
  }

  function computeLonTicks(lons) {
    if (!lons || !lons.length) return { tickvals: [], ticktext: [] };
    const loMin = lons[0];
    const loMax = lons[lons.length - 1];
    const span = loMax - loMin;
    const step = span > 200 ? 30 : span > 90 ? 20 : span > 35 ? 10 : 5;
    const tickvals = [];
    for (let t = Math.ceil(loMin / step) * step; t <= loMax + 1e-6; t += step) {
      tickvals.push(t);
    }
    return { tickvals, ticktext: tickvals.map(fmtLon) };
  }

  function preparePlotlyMount(slotEl) {
    slotEl.classList.add("has-plotly");
    slotEl.innerHTML = "";
    const mount = document.createElement("div");
    mount.className = "plotly-stage";
    slotEl.appendChild(mount);
    return mount;
  }

  async function fetchJson(path, params, slotKey, { bypassCache = false } = {}) {
    const cacheKey = buildCacheKey(path, params);

    if (!bypassCache) {
      if (memJsonCache.has(cacheKey)) {
        return memJsonCache.get(cacheKey);
      }
      const persisted = await idbGet(cacheKey);
      if (persisted && persisted.kind === "json" && persisted.data) {
        setMemJson(cacheKey, persisted.data);
        return persisted.data;
      }
    }

    const ctrl = getController(slotKey);
    const res = await fetch(`${API_BASE}${cacheKey}`, {
      headers: NGROK_HEADERS,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const data = await res.json();
    setMemJson(cacheKey, data);
    idbSet({ key: cacheKey, kind: "json", data, savedAt: Date.now() });
    return data;
  }

  async function loadImageIntoSlot(
    slotEl,
    slotKey,
    path,
    params,
    altText,
    { bypassCache = false } = {}
  ) {
    const cacheKey = buildCacheKey(path, params);

    function renderImg(url) {
      slotEl.classList.remove("has-plotly");
      slotEl.innerHTML = "";
      const img = document.createElement("img");
      img.src = url;
      img.alt = altText;
      img.className = "sst-static-img";
      slotEl.appendChild(img);
    }

    if (!bypassCache) {
      if (memBlobUrlCache.has(cacheKey)) {
        renderImg(memBlobUrlCache.get(cacheKey));
        return;
      }
      const persisted = await idbGet(cacheKey);
      if (persisted && persisted.kind === "blob" && persisted.data instanceof Blob) {
        const url = setMemBlobUrl(cacheKey, persisted.data);
        renderImg(url);
        return;
      }
    }

    const ctrl = getController(slotKey);
    slotEl.classList.remove("has-plotly");
    slotEl.innerHTML = `<div class="plot-loading">Rendering ${altText}...</div>`;

    const res = await fetch(`${API_BASE}${cacheKey}`, {
      headers: NGROK_HEADERS,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const blob = await res.blob();
    const url = setMemBlobUrl(cacheKey, blob);
    idbSet({ key: cacheKey, kind: "blob", data: blob, savedAt: Date.now() });
    renderImg(url);
  }

  // ==========================================================
  // META / STATUS BAR + DAILY CACHE SYNC
  // ==========================================================
  function formatMetaBanner(meta, fromCache) {
    const parts = [
      `OISST v2.1: ${meta.latest_date || "N/A"}`,
      `CRW 5km: ${meta.crw_latest || "fallback"}`,
      `SOHCS: ${meta.sohcs_latest || "N/A"}`,
      `${meta.subsurface_source || "ARMOR3D/GODAS"}: ${meta.subsurface_latest || "N/A"}`,
      `ERSST: ${meta.ersst_v5_ready ? "v5" : ""}${meta.ersst_v5_ready && meta.ersst_v6_ready ? "/" : ""}${meta.ersst_v6_ready ? "v6" : ""}`,
    ];
    return `${fromCache ? "[CACHED] " : "LIVE • "}${parts.join(" • ")} • Clim: 1991–2020 / 1996–2025`;
  }

  async function loadMeta() {
    const bar = document.getElementById("oisst-status-bar");
    const metaKey = "/api/sst/meta";
    try {
      const res = await fetch(`${API_BASE}${metaKey}`, {
        headers: NGROK_HEADERS,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const meta = await res.json();

      // If a brand-new OISST day is published, flush only daily cache entries
      const prevDate = localStorage.getItem("tcatawx_sst_latest_date");
      if (meta.latest_date && prevDate && prevDate !== meta.latest_date) {
        await clearDailyCacheEntries();
      }
      if (meta.latest_date) {
        localStorage.setItem("tcatawx_sst_latest_date", meta.latest_date);
      }
      setMemJson(metaKey, meta);
      idbSet({ key: metaKey, kind: "json", data: meta, savedAt: Date.now() });

      if (bar) {
        bar.textContent = formatMetaBanner(meta, false);
        bar.classList.remove("error");
        bar.classList.add("ready");
      }
    } catch (err) {
      const cached = await idbGet(metaKey);
      if (cached && cached.data && bar) {
        bar.textContent = formatMetaBanner(cached.data, true);
        bar.classList.remove("error");
        bar.classList.add("ready");
      } else if (bar) {
        bar.textContent = `Backend unreachable (${err.message}). Make sure Colab + ngrok is running.`;
        bar.classList.remove("ready");
        bar.classList.add("error");
      }
    }
  }

  // ==========================================================
  // BOX 1: STATIC MAP (OISST / CRW / SOHCS / ARMOR3D + GIF)
  // ==========================================================
  const SOURCE_MAP_TYPES = {
    oisst: [
      "Anomaly",
      "SST",
      "Detrended Anomaly",
      "Change",
      "Anomaly + Records",
    ],
    crw: ["Anomaly", "SST"],
    sohcs: ["TCHP"],
    armor3d: [
      "TCHP",
      "HC300",
      "T300 Anomaly",
      "26.5C Depth Anomaly",
      "20C Depth Anomaly",
    ],
  };

  function syncBox1ControlsForSource() {
    const srcEl = document.getElementById("map-source");
    const typeEl = document.getElementById("map-type");
    if (!srcEl || !typeEl) return;

    const source = srcEl.value || "oisst";
    const allowed = SOURCE_MAP_TYPES[source] || SOURCE_MAP_TYPES.oisst;
    const prevVal = typeEl.value;

    typeEl.innerHTML = "";
    for (const label of allowed) {
      const opt = document.createElement("option");
      opt.value = label;
      opt.textContent = label;
      typeEl.appendChild(opt);
    }
    typeEl.value = allowed.includes(prevVal) ? prevVal : allowed[0];

    const isOisst = source === "oisst";
    const climEl = document.getElementById("map-clim");
    const rmEl = document.getElementById("map-rm15");
    if (climEl) climEl.style.display = isOisst ? "inline-block" : "none";
    if (rmEl?.parentElement) {
      rmEl.parentElement.style.display = isOisst ? "inline-flex" : "none";
    }
  }

  async function updateStaticMap() {
    const source = document.getElementById("map-source")?.value || "oisst";
    const type = document.getElementById("map-type").value;
    const region = document.getElementById("map-region").value;
    const clim = document.getElementById("map-clim")?.value || "1991-2020";
    const boxes = document.getElementById("map-boxes")?.value || "auto";
    const rm15 = document.getElementById("map-rm15")?.checked ? "1" : "0";
    const changeSel = document.getElementById("map-change-days");
    if (changeSel) {
      changeSel.style.display =
        source === "oisst" && type === "Change" ? "inline-block" : "none";
    }
    const change_days = changeSel?.value || "7";

    const slot = document.getElementById("map-plot");
    if (!slot) return;
    try {
      await loadImageIntoSlot(
        slot,
        "box1",
        "/api/sst/map_v2.png",
        { source, type, region, clim, boxes, rm15, change_days },
        `${source.toUpperCase()} ${region} ${type} Map`
      );
    } catch (err) {
      if (err.name !== "AbortError") {
        slot.classList.remove("has-plotly");
        slot.innerHTML = `<div class="plot-error">Map error: ${err.message}</div>`;
      }
    }
  }

  // ==========================================================
  // BOX 2: REGIONAL GRAPHS (Static PNG + Interactive Plotly + 1982–2025)
  // ==========================================================
  function enforceRelativeNinoRule() {
    const regSel = document.getElementById("graph-region");
    const typeSel = document.getElementById("graph-type");
    if (!regSel || !typeSel) return;
    const isRel = regSel.value === "Relative Nino";
    for (const opt of typeSel.options) {
      if (opt.value === "SST" || opt.textContent.trim() === "SST") {
        opt.disabled = isRel;
      }
    }
    if (isRel && typeSel.value !== "Anomaly") typeSel.value = "Anomaly";
  }

  async function updateGraph() {
    enforceRelativeNinoRule();
    const region = document.getElementById("graph-region").value;
    const type =
      region === "Relative Nino"
        ? "Anomaly"
        : document.getElementById("graph-type").value;
    const range = document.getElementById("graph-range").value;
    const clim = document.getElementById("graph-clim").value;
    const mode = document.getElementById("graph-mode").value;
    const rm15 = document.getElementById("graph-rm15").checked;

    const slot = document.getElementById("graph-plot");
    if (!slot) return;

    if (mode === "static") {
      try {
        await loadImageIntoSlot(
          slot,
          "box2",
          "/api/sst/graph.png",
          { type, region, range, clim, rm15: rm15 ? "1" : "0" },
          `${region} ${type} Graph`
        );
      } catch (err) {
        if (err.name !== "AbortError") {
          slot.classList.remove("has-plotly");
          slot.innerHTML = `<div class="plot-error">Graph error: ${err.message}</div>`;
        }
      }
      return;
    }

    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading interactive ${region} graph...</div>`;
    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson("/api/sst/graph_data", { type, region, range }, "box2"),
      ]);
      const mount = preparePlotlyMount(slot);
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
          traces.push({
            x: m.dates,
            y: m.sst,
            name: "Monthly SST",
            mode: "lines",
            line: { color: "rgba(239,68,68,0.45)", width: 1 },
          });
          traces.push({
            x: m.dates,
            y: m.sst_12m,
            name: "12M Running Mean",
            mode: "lines",
            line: { color: "#b91c1c", width: 2.4 },
          });
          layout.yaxis = { title: "SST (°C)" };
        } else {
          if (clim === "both" || clim === "1991-2020") {
            traces.push({
              x: m.dates,
              y: m.anom_9120,
              name: "Monthly (1991–2020)",
              mode: "lines",
              line: { color: "rgba(220,38,38,0.35)", width: 1 },
            });
            traces.push({
              x: m.dates,
              y: m.anom_9120_12m,
              name: "12M Mean (1991–2020)",
              mode: "lines",
              line: { color: "#b91c1c", width: 2.3 },
              fill: "tozeroy",
              fillcolor: "rgba(239,68,68,0.10)",
            });
            traces.push({
              x: m.dates,
              y: m.trend_9120,
              name: `Trend (${d.trend_decade >= 0 ? "+" : ""}${d.trend_decade}°C/dec)`,
              mode: "lines",
              line: { color: "#111827", dash: "dot", width: 1.5 },
            });
          }
          if (clim === "both" || clim === "1996-2025") {
            traces.push({
              x: m.dates,
              y: m.anom_9625_12m,
              name: "12M Mean (1996–2025)",
              mode: "lines",
              line: { color: "#7c3aed", dash: "dash", width: 2.0 },
            });
          }
          layout.yaxis = {
            title: "SST Anomaly (°C)",
            zeroline: true,
            zerolinecolor: "#111827",
            zerolinewidth: 1.2,
          };
        }
        layout.title = `${d.region} (${d.bounds_label}) — 1982–2025 Monthly Record`;
      } else if (range === "yearly") {
        const cur = d.cur_series;
        const prev = d.prev_series;
        const doys = Array.from({ length: 366 }, (_, i) => i + 1);

        const histKey =
          type === "SST"
            ? "sst"
            : clim === "1996-2025"
            ? "anom_9625"
            : "anom_9120";
        let firstHist = true;
        for (const [yr, hd] of Object.entries(d.hist_years || {})) {
          traces.push({
            x: hd.doy,
            y: hd[histKey],
            name: firstHist ? `1982–${d.prev_year - 1} Years` : yr,
            legendgroup: "hist1982",
            showlegend: firstHist,
            mode: "lines",
            line: { color: "rgba(148,163,184,0.34)", width: 1 },
            hovertemplate: `${yr}: %{y:.2f}°C<extra></extra>`,
          });
          firstHist = false;
        }

        if (type === "SST") {
          if ((clim === "both" || clim === "1991-2020") && d.c9120_doy) {
            traces.push({
              x: doys,
              y: d.c9120_doy,
              name: "1991–2020 Clim",
              mode: "lines",
              line: { color: "#334155", dash: "dash", width: 1.8 },
            });
          }
          if ((clim === "both" || clim === "1996-2025") && d.c9625_doy) {
            traces.push({
              x: doys,
              y: d.c9625_doy,
              name: "1996–2025 Clim",
              mode: "lines",
              line: { color: "#7c3aed", dash: "dot", width: 1.8 },
            });
          }
          const k = rm15 ? "sst_15d" : "sst";
          traces.push({
            x: prev.doy,
            y: prev[k],
            name: `${d.prev_year}${rm15 ? " (15D)" : ""}`,
            mode: "lines",
            line: { color: "#2563eb", width: 2.0 },
          });
          traces.push({
            x: cur.doy,
            y: cur[k],
            name: `${d.cur_year}${rm15 ? " (15D)" : ""}`,
            mode: "lines",
            line: { color: "#dc2626", width: 2.8 },
          });
          layout.yaxis = { title: "SST (°C)" };
        } else {
          if (clim === "both" || clim === "1991-2020") {
            const k = rm15 ? "anom_9120_15d" : "anom_9120";
            traces.push({
              x: prev.doy,
              y: prev[k],
              name: `${d.prev_year} (1991–2020)`,
              mode: "lines",
              line: { color: "#2563eb", width: 1.9 },
            });
            traces.push({
              x: cur.doy,
              y: cur[k],
              name: `${d.cur_year} (1991–2020${rm15 ? " 15D" : ""})`,
              mode: "lines",
              line: { color: "#dc2626", width: 2.8 },
            });
          }
          if (clim === "both" || clim === "1996-2025") {
            const k2 = rm15 ? "anom_9625_15d" : "anom_9625";
            traces.push({
              x: cur.doy,
              y: cur[k2],
              name: `${d.cur_year} (1996–2025${rm15 ? " 15D" : ""})`,
              mode: "lines",
              line: { color: "#7c3aed", dash: "dash", width: 2.2 },
            });
          }
          layout.yaxis = {
            title: "SST Anomaly (°C)",
            zeroline: true,
            zerolinecolor: "#111827",
            zerolinewidth: 1.2,
          };
        }
        layout.hovermode = "closest";
        layout.xaxis = {
          tickvals: [1, 32, 61, 92, 122, 153, 183, 214, 245, 275, 306, 336],
          ticktext: [
            "Jan", "Feb", "Mar", "Apr", "May", "Jun",
            "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
          ],
          range: [1, 366],
        };
        layout.title = `${d.region} (${d.bounds_label}) — Yearly Comparison (1982–${d.cur_year})`;
      } else {
        const s = d.series;
        if (type === "SST") {
          if (clim === "both" || clim === "1991-2020") {
            traces.push({
              x: s.dates,
              y: s.clim_9120,
              name: "1991–2020 Clim",
              mode: "lines",
              line: { color: "#475569", dash: "dash", width: 1.6 },
            });
          }
          if (clim === "both" || clim === "1996-2025") {
            traces.push({
              x: s.dates,
              y: s.clim_9625,
              name: "1996–2025 Clim",
              mode: "lines",
              line: { color: "#7c3aed", dash: "dot", width: 1.8 },
            });
          }
          traces.push({
            x: s.dates,
            y: s.sst,
            name: "Daily SST",
            mode: "lines",
            line: {
              color: rm15 ? "rgba(239,68,68,0.45)" : "#dc2626",
              width: rm15 ? 1.1 : 2.2,
            },
          });
          if (rm15) {
            traces.push({
              x: s.dates,
              y: s.sst_15d,
              name: "15-Day Running Mean",
              mode: "lines",
              line: { color: "#b91c1c", width: 2.6 },
            });
          }
          layout.yaxis = { title: "SST (°C)" };
        } else {
          if (clim === "both" || clim === "1991-2020") {
            traces.push({
              x: s.dates,
              y: s.anom_9120,
              name: "Daily Anom (1991–2020)",
              mode: "lines",
              line: {
                color: rm15 ? "rgba(220,38,38,0.38)" : "#dc2626",
                width: rm15 ? 1.0 : 2.2,
              },
            });
            if (rm15) {
              traces.push({
                x: s.dates,
                y: s.anom_9120_15d,
                name: "15D Mean (1991–2020)",
                mode: "lines",
                line: { color: "#b91c1c", width: 2.6 },
                fill: "tozeroy",
                fillcolor: "rgba(239,68,68,0.10)",
              });
            }
          }
          if (clim === "both" || clim === "1996-2025") {
            traces.push({
              x: s.dates,
              y: rm15 ? s.anom_9625_15d : s.anom_9625,
              name: `${rm15 ? "15D Mean" : "Daily"} (1996–2025)`,
              mode: "lines",
              line: { color: "#7c3aed", dash: "dash", width: 2.2 },
            });
          }
          layout.yaxis = {
            title: "SST Anomaly (°C)",
            zeroline: true,
            zerolinecolor: "#111827",
            zerolinewidth: 1.2,
          };
        }
        layout.title = `${d.region} (${d.bounds_label}) — ${
          range === "90d" ? "Past 90 Days" : "Past 365 Days"
        }`;
      }

      await PlotlyLib.newPlot(mount, traces, layout, {
        responsive: true,
        displaylogo: false,
      });
    } catch (err) {
      if (err.name !== "AbortError") {
        slot.classList.remove("has-plotly");
        slot.innerHTML = `<div class="plot-error">Interactive graph error: ${err.message}</div>`;
      }
    }
  }

  // ==========================================================
  // BOX 3: HOVMÖLLER (5N-5S, 2N-2S, 0-10S DMI, 5N-15N MDR) & ELI
  // ==========================================================
  async function updateHovmoller() {
    const type = document.getElementById("hovmoller-type").value;
    const band = document.getElementById("hovmoller-band").value;
    const clim = document.getElementById("hovmoller-clim").value;
    const days = document.getElementById("hovmoller-days").value;
    const rm15 = document.getElementById("hovmoller-rm15").checked ? "1" : "0";

    const slot = document.getElementById("sub-plot");
    if (!slot) return;
    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading ${type} (${band})...</div>`;

    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson(
          "/api/sst/hovmoller_v2",
          { type, band, clim, days, rm15 },
          "box3"
        ),
      ]);
      const mount = preparePlotlyMount(slot);

      if (d.mode === "hovmoller") {
        const { tickvals, ticktext } = computeLonTicks(d.lons);
        const trace = {
          type: "heatmap",
          x: d.lons,
          y: d.dates,
          z: d.z,
          zmin: d.zmin,
          zmax: d.zmax,
          colorscale: d.colorscale,
          zsmooth: false,
          colorbar: {
            title: type === "Mean SST" ? "°C" : "Anom °C",
            thickness: 14,
            tickvals:
              type === "Mean SST"
                ? [-2, 5, 10, 15, 20, 25.5, 26.5, 28, 30, 32, 35]
                : [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5],
          },
          hovertemplate:
            "Date: %{y}<br>Lon: %{x:.1f}°E<br>Value: %{z:.2f}°C<extra></extra>",
        };
        const layout = {
          autosize: true,
          height: 440,
          title: `${d.type} Hovmöller (${d.band} • ${d.clim}${
            d.rm15 ? " • 15D Mean" : ""
          })`,
          margin: { l: 82, r: 24, t: 50, b: 48 },
          xaxis: {
            title: d.band_desc || "Longitude",
            tickvals,
            ticktext,
          },
          yaxis: { title: "Date", autorange: "reversed" },
          font: { size: 11.5 },
        };
        await PlotlyLib.newPlot(mount, [trace], layout, {
          responsive: true,
          displaylogo: false,
        });
      } else {
        const traces = [
          {
            x: d.dates,
            y: d.rm15 ? d.eli_15d : d.eli,
            name: `ELI (${d.rm15 ? "15D Mean" : "Daily"})`,
            mode: "lines",
            line: { color: "#dc2626", width: 2.5 },
            yaxis: "y1",
          },
          {
            x: d.dates,
            y: d.eli_clim_9120,
            name: "ELI 1991–2020 Clim",
            mode: "lines",
            line: { color: "#475569", dash: "dash", width: 1.5 },
            yaxis: "y1",
          },
          {
            x: d.dates,
            y: d.eli_clim_9625,
            name: "ELI 1996–2025 Clim",
            mode: "lines",
            line: { color: "#7c3aed", dash: "dot", width: 1.6 },
            yaxis: "y1",
          },
        ];
        if (d.rm15) {
          traces.unshift({
            x: d.dates,
            y: d.eli,
            name: "ELI Daily",
            mode: "lines",
            line: { color: "rgba(220,38,38,0.3)", width: 1 },
            yaxis: "y1",
          });
        }

        const layout = {
          autosize: true,
          height: 440,
          title: `${d.type} (${d.band} • Past ${days} Days)`,
          margin: { l: 62, r: 62, t: 52, b: 64 },
          hovermode: "x unified",
          legend: { orientation: "h", y: -0.24 },
          yaxis: { title: "ELI Longitude (°E)" },
          font: { size: 11.5 },
        };

        if (d.nino_9120) {
          traces.push({
            x: d.dates,
            y: d.nino_9120,
            name: `${d.nino_label} (1991–2020)`,
            mode: "lines",
            line: { color: "#2563eb", width: 2.2 },
            yaxis: "y2",
          });
          traces.push({
            x: d.dates,
            y: d.nino_9625,
            name: `${d.nino_label} (1996–2025)`,
            mode: "lines",
            line: { color: "#0d9488", dash: "dash", width: 1.9 },
            yaxis: "y2",
          });
          layout.yaxis2 = {
            title: `${d.nino_label} Anom (°C)`,
            overlaying: "y",
            side: "right",
            zeroline: true,
            zerolinecolor: "#94a3b8",
          };
        }

        await PlotlyLib.newPlot(mount, traces, layout, {
          responsive: true,
          displaylogo: false,
        });
      }
    } catch (err) {
      if (err.name !== "AbortError") {
        slot.classList.remove("has-plotly");
        slot.innerHTML = `<div class="plot-error">Hovmöller/ELI error: ${err.message}</div>`;
      }
    }
  }

  // ==========================================================
  // BOX 4: INTERACTIVE MAP (OISST / CRW, CRW -5..+5°C, Boxes)
  // ==========================================================
  async function updateInteractiveMap() {
    const source = document.getElementById("imap-source")?.value || "oisst";
    const type = document.getElementById("imap-type").value;
    const region = document.getElementById("imap-region").value;
    const clim = document.getElementById("imap-clim").value;
    const boxes = document.getElementById("imap-boxes").value;
    const rm15 = document.getElementById("imap-rm15").checked ? "1" : "0";
    const changeSel = document.getElementById("imap-change-days");
    if (changeSel) {
      changeSel.style.display = type === "Change" ? "inline-block" : "none";
    }
    const change_days = changeSel?.value || "7";

    const slot = document.getElementById("imap-plot");
    if (!slot) return;
    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading interactive ${source.toUpperCase()} ${region} map...</div>`;

    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson(
          "/api/sst/map_data",
          { source, type, region, clim, boxes, rm15, change_days },
          "box4"
        ),
      ]);
      const mount = preparePlotlyMount(slot);

      const ny = d.lats.length;
      const nx = d.lons.length;
      const custom = new Array(ny);
      for (let j = 0; j < ny; j++) {
        const row = new Array(nx);
        const latStr = fmtLat(d.lats[j]);
        for (let i = 0; i < nx; i++) {
          const s = d.sst[j][i];
          if (s === null) {
            row[i] = `${latStr}, ${fmtLon(d.lons[i])}<br>Land / No data`;
          } else {
            const a1 = d.anom_9120[j][i];
            const a2 = d.anom_9625[j][i];
            const val = d.z[j][i];
            row[i] =
              `<b>${latStr}, ${fmtLon(d.lons[i])}</b><br>` +
              `${d.type}: <b>${val >= 0 && d.type !== "SST" ? "+" : ""}${val}°C</b><br>` +
              `SST: ${s}°C<br>` +
              `Anom (1991–2020): ${a1 >= 0 ? "+" : ""}${a1}°C<br>` +
              `Anom (1996–2025): ${a2 >= 0 ? "+" : ""}${a2}°C`;
          }
        }
        custom[j] = row;
      }

      const isAnom = type !== "SST" && type !== "Change";
      const traces = [
        {
          type: "heatmap",
          x: d.lons,
          y: d.lats,
          z: d.z,
          text: custom,
          hovertemplate: "%{text}<extra></extra>",
          zmin: d.zmin,
          zmax: d.zmax,
          colorscale: d.colorscale,
          zsmooth: false,
          colorbar: {
            title: "°C",
            thickness: 14,
            tickvals: isAnom
              ? [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5]
              : type === "SST"
              ? [-2, 5, 10, 15, 20, 25.5, 26.5, 28, 30, 32, 35]
              : [-3, -2, -1, 0, 1, 2, 3],
          },
        },
        {
          type: "scatter",
          mode: "lines",
          x: d.coast_x,
          y: d.coast_y,
          line: { color: "#1f1f1f", width: 0.9 },
          hoverinfo: "skip",
          showlegend: false,
        },
      ];

      if (type === "Anomaly + Records") {
        if (d.rec_warm?.x?.length) {
          traces.push({
            type: "scatter",
            mode: "markers",
            x: d.rec_warm.x,
            y: d.rec_warm.y,
            name: `Record Warm (vs 1982–${d.hist_end_year})`,
            marker: {
              color: "#ffffff",
              size: 3.5,
              line: { color: "#260010", width: 0.5 },
            },
            hoverinfo: "skip",
          });
        }
        if (d.rec_cold?.x?.length) {
          traces.push({
            type: "scatter",
            mode: "markers",
            x: d.rec_cold.x,
            y: d.rec_cold.y,
            name: `Record Cold (vs 1982–${d.hist_end_year})`,
            marker: {
              color: "#00e5ff",
              size: 3.5,
              line: { color: "#00004d", width: 0.5 },
            },
            hoverinfo: "skip",
          });
        }
      }

      const shapes = [];
      const annotations = [];
      for (const bx of d.boxes || []) {
        shapes.push({
          type: "rect",
          x0: bx.lon_w,
          x1: bx.lon_e,
          y0: bx.lat_s,
          y1: bx.lat_n,
          line: { color: bx.color, width: 2, dash: "dash" },
          fillcolor: "rgba(0,0,0,0)",
        });
        annotations.push({
          x: (bx.lon_w + bx.lon_e) / 2,
          y: bx.lat_n,
          yshift: 8,
          text: `<b>${bx.name}</b>`,
          showarrow: false,
          font: { size: 10, color: bx.color },
          bgcolor: "rgba(255,255,255,0.82)",
        });
      }

      const [lonW, lonE, latS, latN] = d.bounds;
      const { tickvals, ticktext } = computeLonTicks([lonW, lonE]);

      const layout = {
        autosize: true,
        height: 440,
        title: `Interactive ${source.toUpperCase()} — ${d.region}: ${d.type} (${d.clim}) • ${d.date_label}`,
        margin: { l: 54, r: 18, t: 50, b: 46 },
        paper_bgcolor: "#ffffff",
        plot_bgcolor: "#969696",
        xaxis: {
          range: [lonW, lonE],
          tickvals,
          ticktext,
          constrain: "domain",
          showgrid: true,
          gridcolor: "rgba(77,77,77,0.35)",
        },
        yaxis: {
          range: [latS, latN],
          scaleanchor: "x",
          scaleratio: 1,
          showgrid: true,
          gridcolor: "rgba(77,77,77,0.35)",
        },
        shapes,
        annotations,
        legend: { orientation: "h", y: -0.15 },
        font: { size: 11.5 },
      };

      await PlotlyLib.newPlot(mount, traces, layout, {
        responsive: true,
        displaylogo: false,
      });
    } catch (err) {
      if (err.name !== "AbortError") {
        slot.classList.remove("has-plotly");
        slot.innerHTML = `<div class="plot-error">Interactive map error: ${err.message}</div>`;
      }
    }
  }

  // ==========================================================
  // BOX 5: SUBSURFACE (ARMOR3D/GODAS 0–300m, SOHCS TCHP, HC300)
  // ==========================================================
  async function updateSubsurface() {
    const view = document.getElementById("sub-view")?.value || "section";
    const bandSel = document.getElementById("sub-band");
    const regSel = document.getElementById("sub-region");
    const slot = document.getElementById("subsurface-plot");
    if (!slot) return;

    const isSection = view === "section";
    if (bandSel) bandSel.style.display = isSection ? "inline-block" : "none";
    if (regSel) regSel.style.display = isSection ? "none" : "inline-block";

    if (!isSection) {
      const mapLookup = {
        sohcs_tchp: { source: "sohcs", type: "TCHP" },
        a3d_tchp: { source: "armor3d", type: "TCHP" },
        a3d_hc300: { source: "armor3d", type: "HC300" },
        a3d_t300: { source: "armor3d", type: "T300 Anomaly" },
        a3d_d265: { source: "armor3d", type: "26.5C Depth Anomaly" },
        a3d_d20: { source: "armor3d", type: "20C Depth Anomaly" },
      };
      const cfg = mapLookup[view] || mapLookup.sohcs_tchp;
      try {
        await loadImageIntoSlot(
          slot,
          "box5",
          "/api/sst/map_v2.png",
          {
            source: cfg.source,
            type: cfg.type,
            region: regSel?.value || "Global",
            boxes: "auto",
          },
          `${cfg.source.toUpperCase()} ${cfg.type}`
        );
      } catch (err) {
        if (err.name !== "AbortError") {
          slot.classList.remove("has-plotly");
          slot.innerHTML = `<div class="plot-error">Subsurface map error: ${err.message}</div>`;
        }
      }
      return;
    }

    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading 0–300m subsurface anomaly section...</div>`;
    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson(
          "/api/sst/subsurface",
          { band: bandSel?.value || "5N-5S" },
          "box5"
        ),
      ]);
      const mount = preparePlotlyMount(slot);
      const { tickvals, ticktext } = computeLonTicks(d.lons);
      const traces = [
        {
          type: "heatmap",
          x: d.lons,
          y: d.depths,
          z: d.z_anom,
          zmin: -5,
          zmax: 5,
          colorscale: d.colorscale,
          zsmooth: "best",
          colorbar: {
            title: "Anom °C",
            thickness: 14,
            tickvals: [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5],
          },
          hovertemplate:
            "Lon: %{x:.1f}°E<br>Depth: %{y:.0f}m<br>Anom: %{z:+.2f}°C<extra></extra>",
        },
        {
          x: d.lons,
          y: d.d265,
          name: "26.5°C Isotherm",
          mode: "lines",
          line: { color: "#ffe600", width: 2.5 },
        },
        {
          x: d.lons,
          y: d.d20,
          name: "20°C Isotherm",
          mode: "lines",
          line: { color: "#111111", width: 2.5, dash: "dash" },
        },
      ];
      await PlotlyLib.newPlot(
        mount,
        traces,
        {
          autosize: true,
          height: 440,
          title: `${d.source} Subsurface Temp Anomaly — ${d.band} (${d.band_desc}) • ${d.date}`,
          margin: { l: 60, r: 22, t: 52, b: 56 },
          xaxis: { title: d.band_desc || "Longitude", tickvals, ticktext },
          yaxis: { title: "Depth (m)", autorange: "reversed", range: [300, 0] },
          legend: { orientation: "h", y: -0.2 },
          font: { size: 11.5 },
        },
        { responsive: true, displaylogo: false }
      );
    } catch (err) {
      if (err.name !== "AbortError") {
        slot.classList.remove("has-plotly");
        slot.innerHTML = `<div class="plot-error">Subsurface error: ${err.message}</div>`;
      }
    }
  }

  // ==========================================================
  // BOX 6: ERSSTv5 (1854–NOW) & ERSSTv6 (1850–NOW) + SLIDER
  // ==========================================================
  let ersstDates = [];
  let ersstPlaying = false;
  let ersstTimeout = null;

  function stopErsstPlayback() {
    ersstPlaying = false;
    if (ersstTimeout) {
      clearTimeout(ersstTimeout);
      ersstTimeout = null;
    }
    const btn = document.getElementById("ersst-play-btn");
    if (btn) btn.textContent = "PLAY";
  }

  async function initErsst() {
    stopErsstPlayback();
    const ver = document.getElementById("ersst-ver")?.value || "v6";
    const slider = document.getElementById("ersst-slider");
    const mapSlot = document.getElementById("ersst-map-plot");
    if (!slider || !mapSlot) return;

    try {
      const meta = await fetchJson("/api/sst/ersst_meta", { ver }, "ersst_meta");
      ersstDates = meta.dates || [];
      slider.min = 0;
      slider.max = Math.max(0, ersstDates.length - 1);
      slider.value = slider.max;
      const lbl = document.getElementById("ersst-date-label");
      if (lbl) lbl.textContent = ersstDates[slider.value] || "Latest";
      await Promise.all([updateErsstMap(), updateErsstGraph()]);
    } catch (err) {
      if (err.name !== "AbortError") {
        mapSlot.innerHTML = `<div class="plot-error">ERSST error: ${err.message}</div>`;
      }
    }
  }

  async function updateErsstMap() {
    const ver = document.getElementById("ersst-ver")?.value || "v6";
    const mode = document.getElementById("ersst-mode")?.value || "Anomaly";
    const region = document.getElementById("ersst-region")?.value || "Global";
    const slider = document.getElementById("ersst-slider");
    const mapSlot = document.getElementById("ersst-map-plot");
    if (!slider || !mapSlot) return;

    const idx = slider.value;
    const lbl = document.getElementById("ersst-date-label");
    if (lbl) lbl.textContent = ersstDates[idx] || "";

    try {
      await loadImageIntoSlot(
        mapSlot,
        "ersst_map",
        "/api/sst/map_v2.png",
        {
          source: `ersst_${ver}`,
          type: mode,
          region,
          ersst_idx: idx,
          boxes: "off",
        },
        `ERSST${ver} ${ersstDates[idx] || ""}`
      );
    } catch (err) {
      if (err.name !== "AbortError") {
        mapSlot.classList.remove("has-plotly");
        mapSlot.innerHTML = `<div class="plot-error">ERSST map error: ${err.message}</div>`;
      }
    }
  }

  async function updateErsstGraph() {
    const ver = document.getElementById("ersst-ver")?.value || "v6";
    const rawMode = document.getElementById("ersst-mode")?.value || "Anomaly";
    const region =
      document.getElementById("ersst-graph-region")?.value || "Nino 3.4";
    const mode =
      region === "Relative Nino"
        ? "Anomaly"
        : rawMode === "Mean"
        ? "Mean"
        : rawMode.includes("Detrended")
        ? "Detrended"
        : "Anomaly";

    const slot = document.getElementById("ersst-graph-plot");
    if (!slot) return;
    slot.classList.remove("has-plotly");
    slot.innerHTML = `<div class="plot-loading">Loading ERSST${ver} ${region} history...</div>`;

    try {
      const [PlotlyLib, d] = await Promise.all([
        ensurePlotly(),
        fetchJson("/api/sst/ersst_graph", { ver, region, mode }, "ersst_graph"),
      ]);
      const mount = preparePlotlyMount(slot);
      await PlotlyLib.newPlot(
        mount,
        [
          {
            x: d.dates,
            y: d.values,
            name: "Monthly",
            mode: "lines",
            line: { color: "rgba(42,85,132,0.35)", width: 1 },
          },
          {
            x: d.dates,
            y: d.rm12,
            name: "12M Mean",
            mode: "lines",
            line: { color: "#b91c1c", width: 2.2 },
          },
        ],
        {
          autosize: true,
          height: 420,
          title: `ERSST${d.ver.toUpperCase()} — ${d.region} ${d.mode} (${d.dates[0]} to ${d.dates[d.dates.length - 1]})`,
          margin: { l: 55, r: 20, t: 50, b: 48 },
          yaxis: {
            title: d.mode === "Mean" ? "SST (°C)" : "Anomaly (°C)",
            zeroline: d.mode !== "Mean",
            zerolinecolor: "#111827",
          },
          legend: { orientation: "h", y: -0.18 },
          font: { size: 11.5 },
        },
        { responsive: true, displaylogo: false }
      );
    } catch (err) {
      if (err.name !== "AbortError") {
        slot.classList.remove("has-plotly");
        slot.innerHTML = `<div class="plot-error">ERSST graph error: ${err.message}</div>`;
      }
    }
  }

  async function stepErsstFrame() {
    if (!ersstPlaying || !ersstDates.length) return;
    const slider = document.getElementById("ersst-slider");
    if (!slider) return;
    slider.value = (Number(slider.value) + 1) % ersstDates.length;
    await updateErsstMap();
    if (ersstPlaying) {
      ersstTimeout = setTimeout(stepErsstFrame, 550);
    }
  }

  // ==========================================================
  // BOOTSTRAP & EVENT WIRING
  // ==========================================================
  document.addEventListener("DOMContentLoaded", async () => {
    await loadMeta();

    // Box 1 listeners
    document.getElementById("map-source")?.addEventListener("change", () => {
      syncBox1ControlsForSource();
      updateStaticMap();
    });
    [
      "map-type",
      "map-region",
      "map-clim",
      "map-boxes",
      "map-change-days",
      "map-rm15",
    ].forEach((id) =>
      document.getElementById(id)?.addEventListener("change", updateStaticMap)
    );
    document.getElementById("map-gif-btn")?.addEventListener("click", async () => {
      const slot = document.getElementById("map-plot");
      const source = document.getElementById("map-source")?.value || "oisst";
      const type = document.getElementById("map-type")?.value || "Anomaly";
      const region = document.getElementById("map-region")?.value || "Global";
      const clim = document.getElementById("map-clim")?.value || "1991-2020";
      const days = document.getElementById("gif-days")?.value || "30";
      try {
        await loadImageIntoSlot(
          slot,
          "box1",
          "/api/sst/animate.gif",
          { source, type, region, clim, days, fps: "5" },
          `${region} ${days}D Animation GIF`
        );
      } catch (err) {
        if (err.name !== "AbortError") {
          slot.classList.remove("has-plotly");
          slot.innerHTML = `<div class="plot-error">GIF error: ${err.message}</div>`;
        }
      }
    });

    // Box 2 listeners
    [
      "graph-type",
      "graph-region",
      "graph-range",
      "graph-clim",
      "graph-mode",
      "graph-rm15",
    ].forEach((id) =>
      document.getElementById(id)?.addEventListener("change", updateGraph)
    );

    // Box 3 listeners
    [
      "hovmoller-type",
      "hovmoller-band",
      "hovmoller-clim",
      "hovmoller-days",
      "hovmoller-rm15",
    ].forEach((id) =>
      document.getElementById(id)?.addEventListener("change", updateHovmoller)
    );

    // Box 4 listeners
    [
      "imap-source",
      "imap-type",
      "imap-region",
      "imap-clim",
      "imap-boxes",
      "imap-change-days",
      "imap-rm15",
    ].forEach((id) =>
      document
        .getElementById(id)
        ?.addEventListener("change", updateInteractiveMap)
    );

    // Box 5 listeners (Subsurface / SOHCS / ARMOR3D)
    ["sub-view", "sub-band", "sub-region"].forEach((id) =>
      document.getElementById(id)?.addEventListener("change", updateSubsurface)
    );

    // Box 6 listeners (ERSSTv5 / ERSSTv6)
    document.getElementById("ersst-ver")?.addEventListener("change", initErsst);
    document
      .getElementById("ersst-region")
      ?.addEventListener("change", updateErsstMap);
    document.getElementById("ersst-mode")?.addEventListener("change", () => {
      updateErsstMap();
      updateErsstGraph();
    });
    document
      .getElementById("ersst-graph-region")
      ?.addEventListener("change", updateErsstGraph);
    document
      .getElementById("ersst-slider")
      ?.addEventListener("change", updateErsstMap);
    document.getElementById("ersst-slider")?.addEventListener("input", (e) => {
      const lbl = document.getElementById("ersst-date-label");
      if (lbl) lbl.textContent = ersstDates[e.target.value] || "";
    });
    document.getElementById("ersst-play-btn")?.addEventListener("click", (e) => {
      if (ersstPlaying) {
        stopErsstPlayback();
      } else {
        ersstPlaying = true;
        e.target.textContent = "PAUSE";
        stepErsstFrame();
      }
    });

    // Initial load of all 6 boxes
    syncBox1ControlsForSource();
    enforceRelativeNinoRule();
    updateStaticMap();
    updateGraph();
    updateHovmoller();
    updateInteractiveMap();
    updateSubsurface();
    initErsst();
  });
})();