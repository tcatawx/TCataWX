(() => {
  const DEFAULT_CATALOG = [
    { id: "rel_nino34",    tag: "ENSO",    name: "Relative Niño 3.4" },
    { id: "rel_nino12",    tag: "ENSO",    name: "Relative Niño 1+2" },
    { id: "rel_nino3",     tag: "ENSO",    name: "Relative Niño 3" },
    { id: "rel_nino4",     tag: "ENSO",    name: "Relative Niño 4" },
    { id: "soi",           tag: "ATMOS",   name: "SOI (Tahiti–Darwin)" },
    { id: "nuku_hiva_soi", tag: "ERA5",    name: "Nuku Hiva SOI" },
    { id: "mei",           tag: "COUPLED", name: "MEI.v2" },
    { id: "iod",           tag: "INDIAN",  name: "IOD / DMI" },
    { id: "amo",           tag: "ATL",     name: "Detrended AMO" },
    { id: "pdo",           tag: "NPAC",    name: "Detrended PDO" },
  ];

  // ---- Config Helpers (evaluated dynamically to avoid script-order bugs) ----
  function getApiBase() {
    const raw = String(
      window.TCATAWX_API_BASE || window.INDICES_API_BASE || window.SST_API_BASE || ""
    ).trim().replace(/\/+$/, "");
    if (!raw) return "";
    if (!/^https?:\/\//i.test(raw) && !raw.startsWith("/")) {
      return `https://${raw}`;
    }
    return raw;
  }

  function getHeaders(apiBase) {
    return apiBase.includes("ngrok")
      ? { "ngrok-skip-browser-warning": "true" }
      : {};
  }

  // ---- Persistent Memory + IndexedDB Cache ----
  const DB_NAME = "TCataWX_Indices_Cache"; // Permanent single cache name
  const SIG_KEY = "__tcatawx_cache_sig__";

  async function idbClear() {
    memJson.clear();
    for (const entry of memBlob.values()) {
      if (entry?.url) URL.revokeObjectURL(entry.url);
    }
    memBlob.clear();
    const db = await openDb(); // reuse existing IndexedDB opener in indices.js
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function syncCacheSig(serverSig) {
    if (!serverSig) return;
    const saved = await idbGet(SIG_KEY);
    if (!saved || saved.sig !== serverSig) {
      await idbClear();
      await idbSet({ key: SIG_KEY, kind: "meta", sig: serverSig, savedAt: Date.now() });
    }
  }
  const STORE = "responses";
  const CACHE_TTL_MS = 3 * 60 * 60 * 1000;
  const MAX_MEM = 80;
  const memJson = new Map();
  const memBlob = new Map();
  let dbPromise = null;
  let activeJsonCtrl = null;
  let activeImgCtrl = null;
  let activeLoadToken = 0;

  function openDB() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    dbPromise = new Promise((res) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE)) {
            req.result.createObjectStore(STORE, { keyPath: "key" });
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
        const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
        req.onsuccess = () => {
          const rec = req.result || null;
          if (!rec) return r(null);
          if (typeof rec.savedAt === "number" && Date.now() - rec.savedAt > CACHE_TTL_MS) {
            return r(null);
          }
          r(rec);
        };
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
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(rec);
        tx.oncomplete = tx.onerror = () => r();
      } catch {
        r();
      }
    });
  }

  function isFresh(entry) {
    return entry && Date.now() - entry.savedAt <= CACHE_TTL_MS;
  }

  function setMemJson(key, data) {
    if (memJson.has(key)) memJson.delete(key);
    if (memJson.size >= MAX_MEM) memJson.delete(memJson.keys().next().value);
    memJson.set(key, { data, savedAt: Date.now() });
  }

  function setMemBlob(key, blob) {
    const existing = memBlob.get(key);
    if (existing) {
      URL.revokeObjectURL(existing.url);
      memBlob.delete(key);
    }
    if (memBlob.size >= MAX_MEM) {
      const oldestKey = memBlob.keys().next().value;
      const oldest = memBlob.get(oldestKey);
      if (oldest) URL.revokeObjectURL(oldest.url);
      memBlob.delete(oldestKey);
    }
    const url = URL.createObjectURL(blob);
    memBlob.set(key, { url, savedAt: Date.now() });
    return url;
  }

  window.clearIndicesCache = async () => {
    for (const entry of memBlob.values()) URL.revokeObjectURL(entry.url);
    memBlob.clear();
    memJson.clear();
    const db = await openDB();
    if (!db) return;
    await new Promise((r) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = tx.onerror = () => r();
    });
  };

  // ---- Safe DOM & Error Helpers ----
  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function setStatus(el, text, isError = false) {
    if (!el) return;
    el.classList.toggle("error", isError);
    el.replaceChildren();
    const span = document.createElement("span");
    span.textContent = text;
    el.appendChild(span);
  }

  function showPlotLoading(stageEl, text) {
    if (!stageEl) return;
    stageEl.replaceChildren();
    const div = document.createElement("div");
    div.className = "plot-loading";
    div.textContent = text;
    stageEl.appendChild(div);
  }

  function showPlotError(stageEl, message) {
    if (!stageEl) return;
    stageEl.replaceChildren();
    const div = document.createElement("div");
    div.className = "plot-error";
    div.textContent = `Index error: ${message}`;
    stageEl.appendChild(div);
  }

  async function readErr(res, url) {
    const ct = res.headers.get("Content-Type") || "";
    if (ct.includes("application/json")) {
      const j = await res.json().catch(() => ({}));
      if (j.error) return j.error;
    }
    const raw = await res.text().catch(() => "");
    if (raw.includes("ERR_NGROK_3200")) {
      return `Endpoint offline (ERR_NGROK_3200) at ${url} — stale URL or offline tunnel.`;
    }
    const clean = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
    return clean ? `HTTP ${res.status} (${url}): ${clean}` : `HTTP ${res.status} (${url})`;
  }

  // ---- Network / Cache Fetchers ----
  async function fetchJsonCached(path, signal) {
    const apiBase = getApiBase();
    if (!apiBase) {
      throw new Error("INDICES_API_BASE is empty — set it to your active backend URL.");
    }
    const cacheKey = `${apiBase}::${path}`;
    const memHit = memJson.get(cacheKey);
    if (isFresh(memHit)) return memHit.data;

    const saved = await idbGet(cacheKey);
    if (saved?.kind === "json" && saved.data) {
      setMemJson(cacheKey, saved.data);
      return saved.data;
    }

    const url = `${apiBase}${path}`;
    const res = await fetch(url, { headers: getHeaders(apiBase), signal });
    if (!res.ok) throw new Error(await readErr(res, url));

    const ct = res.headers.get("Content-Type") || "";
    if (!ct.includes("application/json")) {
      const raw = await res.text().catch(() => "");
      if (raw.includes("ERR_NGROK_3200")) {
        throw new Error(`Endpoint offline (ERR_NGROK_3200) at ${url} — stale URL or offline tunnel.`);
      }
      const preview = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
      throw new Error(`Expected JSON from ${url}, got ${ct || "non-JSON"}: ${preview}`);
    }

    const data = await res.json();
    setMemJson(cacheKey, data);
    idbSet({ key: cacheKey, kind: "json", data, savedAt: Date.now() });
    return data;
  }

  async function loadStaticPlot(stageEl, path, altText, signal, isCurrent) {
    if (!stageEl) return;
    const apiBase = getApiBase();
    if (!apiBase) {
      throw new Error("INDICES_API_BASE is empty — set it to your active backend URL.");
    }
    const cacheKey = `${apiBase}::${path}`;
    const draw = (objUrl) => {
      if (!isCurrent()) return;
      stageEl.replaceChildren();
      const img = document.createElement("img");
      img.src = objUrl;
      img.alt = altText;
      stageEl.appendChild(img);
    };

    const memHit = memBlob.get(cacheKey);
    if (isFresh(memHit)) {
      draw(memHit.url);
      return;
    }

    const saved = await idbGet(cacheKey);
    if (saved?.kind === "blob" && saved.data instanceof Blob) {
      draw(setMemBlob(cacheKey, saved.data));
      return;
    }

    showPlotLoading(stageEl, `RENDERING ${altText.toUpperCase()}...`);
    const url = `${apiBase}${path}`;
    const res = await fetch(url, { headers: getHeaders(apiBase), signal });
    if (!res.ok) throw new Error(await readErr(res, url));

    const ct = res.headers.get("Content-Type") || "";
    if (!ct.startsWith("image/")) {
      const raw = await res.text().catch(() => "");
      if (raw.includes("ERR_NGROK_3200")) {
        throw new Error(`Endpoint offline (ERR_NGROK_3200) at ${url} — stale URL or offline tunnel.`);
      }
      const preview = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
      throw new Error(`Expected image from ${url}, got ${ct || "non-image"}: ${preview}`);
    }

    const blob = await res.blob();
    idbSet({ key: cacheKey, kind: "blob", data: blob, savedAt: Date.now() });
    draw(setMemBlob(cacheKey, blob));
  }

  // ---- State & Formatting ----
  let currentId = "rel_nino34";
  let currentView = "combined";
  let currentModel = "ECMWF SEAS5";

  function fmtVal(v, unit) {
    if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) {
      return "N/A";
    }
    const n = Number(v);
    if (!Number.isFinite(n)) return "N/A";
    const s = n > 0 ? `+${n.toFixed(2)}` : n < 0 ? `−${Math.abs(n).toFixed(2)}` : "0.00";
    return unit ? `${s} ${unit}` : s;
  }

  // ---- Renderers ----
  function renderNav(catalog) {
    const list = document.getElementById("idx-nav-list");
    if (!list) return;
    list.replaceChildren();

    catalog.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `idx-nav-btn${item.id === currentId ? " active" : ""}`;
      btn.dataset.id = item.id;

      const tagSpan = document.createElement("span");
      tagSpan.className = "idx-tag";
      tagSpan.textContent = item.tag || "INDEX";

      const nameSpan = document.createElement("span");
      nameSpan.className = "idx-name";
      nameSpan.textContent = item.name || item.id;

      btn.append(tagSpan, nameSpan);
      btn.addEventListener("click", () => {
        if (currentId === item.id) return;
        currentId = item.id;
        list.querySelectorAll(".idx-nav-btn").forEach((b) => {
          b.classList.toggle("active", b.dataset.id === currentId);
        });
        loadSelectedIndex();
      });
      list.appendChild(btn);
    });
  }

  function renderValuesPanel(data) {
    const stack = document.getElementById("idx-values-stack");
    const scaleBox = document.getElementById("idx-scale-key");
    const unit = data.unit || "";

    if (stack) {
      stack.replaceChildren();
      (data.values || []).forEach((row) => {
        const block = document.createElement("div");
        block.className = `idx-stat-block ${row.tone || "neutral"}`;

        const head = document.createElement("div");
        head.className = "idx-stat-head";
        const headLabel = document.createElement("span");
        headLabel.textContent = row.label || "";
        const headDate = document.createElement("span");
        headDate.textContent = data.as_of || "";
        head.append(headLabel, headDate);

        const body = document.createElement("div");
        body.className = "idx-stat-body";
        const num = document.createElement("span");
        num.className = "idx-stat-num";
        num.textContent = fmtVal(row.value, unit);
        const badge = document.createElement("span");
        badge.className = "idx-tier-badge";
        badge.textContent = row.tier || "N/A";
        body.append(num, badge);

        const phase = document.createElement("div");
        phase.className = "idx-stat-phase";
        phase.textContent = row.phase || "";

        block.append(head, body, phase);
        stack.appendChild(block);
      });
    }

    if (scaleBox) {
      scaleBox.replaceChildren();
      const t = data.thresholds;
      if (t && Array.isArray(t.pos) && t.pos.length > 0) {
        const negList = Array.isArray(t.neg) ? t.neg : [];
        const h4 = document.createElement("h4");
        h4.textContent = "THRESHOLD SCALE";
        scaleBox.appendChild(h4);

        const unitTxt = unit ? ` ${unit}` : "";
        [...t.pos].reverse().forEach(([thr, lbl]) => {
          const negMatch = negList.find((x) => x[1] === lbl);
          const row = document.createElement("div");
          row.className = "idx-scale-row";
          const k = document.createElement("span");
          k.textContent = lbl;
          const v = document.createElement("strong");
          v.textContent = `${negMatch ? `±${thr}` : `+${thr} only`}${unitTxt}`;
          row.append(k, v);
          scaleBox.appendChild(row);
        });

        const neutRow = document.createElement("div");
        neutRow.className = "idx-scale-row";
        const nk = document.createElement("span");
        nk.textContent = "Neutral";
        const nv = document.createElement("strong");
        nv.textContent = `< ±${t.pos[0][0]}${unitTxt}`;
        neutRow.append(nk, nv);
        scaleBox.appendChild(neutRow);
      }
    }
  }

  function renderForecastTable(data) {
    const wrap = document.getElementById("idx-fc-table-wrap");
    if (!wrap) return;
    wrap.replaceChildren();

    const fc = data.forecasts || {};
    const months = Array.isArray(fc.months) ? fc.months : [];
    const models = Object.entries(fc.models || {});
    if (!months.length || !models.length) return;

    const table = document.createElement("table");
    table.className = "idx-fc-table";

    const thead = document.createElement("thead");
    const hRow = document.createElement("tr");
    const modelTh = document.createElement("th");
    modelTh.textContent = "MODEL MEAN";
    hRow.appendChild(modelTh);
    months.forEach((m) => {
      const th = document.createElement("th");
      th.textContent = m;
      hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement("tbody");
    models.forEach(([mName, vals]) => {
      const tr = document.createElement("tr");
      const nameTd = document.createElement("td");
      nameTd.textContent = mName;
      tr.appendChild(nameTd);
      months.forEach((_, idx) => {
        const td = document.createElement("td");
        td.textContent = fmtVal(Array.isArray(vals) ? vals[idx] : null, data.unit || "");
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });

    table.append(thead, tbody);
    wrap.appendChild(table);
  }

  // ---- Main Loader ----
  async function loadSelectedIndex() {
    const token = ++activeLoadToken;
    if (activeJsonCtrl) activeJsonCtrl.abort();
    if (activeImgCtrl) activeImgCtrl.abort();
    activeJsonCtrl = new AbortController();
    activeImgCtrl = new AbortController();

    const stage = document.getElementById("idx-plot-stage");
    const status = document.getElementById("idx-status-bar");
    const safeId = encodeURIComponent(currentId);
    const qs = new URLSearchParams({ view: currentView, model: currentModel }).toString();
    const plotPath = `/api/indices/${safeId}/plot.png?${qs}`;

    const [jsonRes, imgRes] = await Promise.allSettled([
      fetchJsonCached(`/api/indices/${safeId}`, activeJsonCtrl.signal),
      loadStaticPlot(stage, plotPath, `${currentId} ${currentView} plot`, activeImgCtrl.signal, () => token === activeLoadToken),
    ]);

    if (token !== activeLoadToken) return;

    const jsonErr = jsonRes.status === "rejected" && jsonRes.reason?.name !== "AbortError" ? jsonRes.reason : null;
    const imgErr = imgRes.status === "rejected" && imgRes.reason?.name !== "AbortError" ? imgRes.reason : null;

    if (jsonRes.status === "fulfilled") {
      const data = jsonRes.value;
      setText("idx-active-tag", data.tag || "INDEX");
      setText("idx-active-title", data.name || currentId);
      setText("idx-active-date", `AS OF ${data.as_of || "N/A"}`);
      setText("idx-clim-note", data.clim_note || "");
      setText("idx-fc-note", data.forecasts?.note || currentModel);
      renderValuesPanel(data);
      renderForecastTable(data);

      if (imgErr) {
        showPlotError(stage, imgErr.message);
        setStatus(status, `PLOT ERROR: ${imgErr.message}`, true);
      } else {
        setStatus(status, `LIVE • ${data.name} (${data.as_of}) • MODEL: ${currentModel}`, false);
      }
      return;
    }

    if (jsonErr) {
      showPlotError(stage, imgErr ? imgErr.message : jsonErr.message);
      setStatus(status, `ERROR: ${jsonErr.message}`, true);
    } else if (imgErr) {
      showPlotError(stage, imgErr.message);
      setStatus(status, `ERROR: ${imgErr.message}`, true);
    }
  }

  document.addEventListener("DOMContentLoaded", async () => {
    let catalog = DEFAULT_CATALOG;
    try {
      const meta = await fetchJsonCached("/api/indices/list");
      await syncCacheSig(listData?.cache_sig);
      if (meta?.indices?.length) catalog = meta.indices;
      if (!catalog.some((c) => c.id === currentId)) {
        currentId = catalog[0].id;
      }
      if (meta?.enabled_models?.length) {
        const sel = document.getElementById("idx-model-select");
        if (sel) {
          sel.replaceChildren();
          meta.enabled_models.forEach((m) => {
            const o = document.createElement("option");
            o.value = m;
            o.textContent = `MODEL: ${m}`;
            sel.appendChild(o);
          });
        }
        currentModel = meta.enabled_models[0];
      }
    } catch {
      // Fall back to DEFAULT_CATALOG; loadSelectedIndex() surfaces the real fetch error.
    }

    renderNav(catalog);

    document.querySelectorAll(".f13-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextView = btn.dataset.view || "combined";
        if (nextView === currentView) return;
        currentView = nextView;
        document.querySelectorAll(".f13-tab-btn").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        loadSelectedIndex();
      });
    });

    document.getElementById("idx-model-select")?.addEventListener("change", (e) => {
      currentModel = e.target.value || "ECMWF SEAS5";
      loadSelectedIndex();
    });

    loadSelectedIndex();
  });
})();