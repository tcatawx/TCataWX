(() => {
  const API_BASE = "https://fragrant-snipping-unscented.ngrok-free.dev";
  const NGROK_HEADERS = { "ngrok-skip-browser-warning": "true" };

  const state = {
      catalog: null,
      model: "ecmwf_ifs",
      field: null,
      run: "latest",
      region: "global",
      storm: "",
      lead: 0,
      runs: [],
      storms: [],
      currentBlobUrl: null,
      abortCtrl: null,
      playTimer: null,
      latestKnownRun: {}
  };

  const els = {
      modelLabel: document.getElementById("active-model-label"),
      fieldLabel: document.getElementById("active-field-label"),
      livePill: document.getElementById("live-run-pill"),
      runSelect: document.getElementById("run-select"),
      regionWrap: document.getElementById("region-wrap"),
      regionSelect: document.getElementById("region-select"),
      stormWrap: document.getElementById("storm-wrap"),
      stormSelect: document.getElementById("storm-select"),
      leadWrap: document.getElementById("lead-wrap"),
      leadSelect: document.getElementById("lead-select"),
      leadPrev: document.getElementById("lead-prev"),
      leadNext: document.getElementById("lead-next"),
      leadPlay: document.getElementById("lead-play"),
      refreshBtn: document.getElementById("refresh-runs-btn"),
      status: document.getElementById("plot-status"),
      img: document.getElementById("model-plot-img"),
      placeholder: document.getElementById("plot-placeholder"),
      meta: document.getElementById("plot-meta"),
      fieldPopovers: {
          temp: document.getElementById("temp"),
          windvor: document.getElementById("windvor"),
          mslp: document.getElementById("mslp"),
          precip: document.getElementById("precip"),
          hovmoller: document.getElementById("hovmoller"),
          mjo: document.getElementById("mjo")
      }
  };

  function setStatus(msg, isError = false) {
      if (!msg) {
          els.status.classList.add("hidden");
          els.status.classList.remove("error");
          els.status.textContent = "";
          return;
      }
      els.status.textContent = msg;
      els.status.classList.remove("hidden");
      els.status.classList.toggle("error", isError);
  }

  async function apiJson(path) {
      const res = await fetch(`${API_BASE}${path}`, { headers: NGROK_HEADERS });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
      }
      return data;
  }

  function stopPlayback() {
      if (state.playTimer) {
          clearInterval(state.playTimer);
          state.playTimer = null;
          els.leadPlay.textContent = "Play";
          els.leadPlay.classList.remove("active");
      }
  }

  function populateSelect(selectEl, items, selectedValue) {
      selectEl.innerHTML = "";
      for (const item of items) {
          const opt = document.createElement("option");
          opt.value = item.value;
          opt.textContent = item.label;
          if (String(item.value) === String(selectedValue)) opt.selected = true;
          selectEl.appendChild(opt);
      }
      if (!selectEl.value && selectEl.options.length > 0) {
          selectEl.selectedIndex = 0;
      }
  }

  function getModelSpec() {
      return state.catalog?.models?.[state.model] || null;
  }

  function getFieldSpec(fieldId) {
      const spec = getModelSpec();
      if (!spec) return null;
      for (const cat of Object.keys(spec.fields)) {
          const found = spec.fields[cat].find((f) => f.id === fieldId);
          if (found) return { ...found, category: cat };
      }
      return null;
  }

  function renderFieldPopovers() {
      const spec = getModelSpec();
      if (!spec) return;

      let firstField = null;
      for (const [cat, popoverEl] of Object.entries(els.fieldPopovers)) {
          const fields = spec.fields[cat] || [];
          const catBtn = document.querySelector(`[data-field-cat="${cat}"]`);
          popoverEl.innerHTML = "";

          if (fields.length === 0) {
              if (catBtn) catBtn.disabled = true;
              continue;
          }
          if (catBtn) catBtn.disabled = false;

          for (const f of fields) {
              if (!firstField) firstField = f.id;
              const btn = document.createElement("button");
              btn.textContent = f.label;
              btn.dataset.field = f.id;
              if (f.id === state.field) btn.classList.add("active-selection");
              btn.addEventListener("click", () => {
                  popoverEl.hidePopover();
                  selectField(f.id);
              });
              popoverEl.appendChild(btn);
          }
      }

      if (!getFieldSpec(state.field) && firstField) {
          state.field = firstField;
      }
  }

  function updateControlVisibility() {
      const modelSpec = getModelSpec();
      const fieldSpec = getFieldSpec(state.field);
      if (!modelSpec || !fieldSpec) return;

      // Regions
      const useRegions = fieldSpec.uses_region !== false;
      els.regionWrap.classList.toggle("hidden", !useRegions);
      if (useRegions) {
          const regions = (modelSpec.regions || Object.keys(state.catalog.regions)).map((id) => ({
              value: id,
              label: state.catalog.regions[id]?.label || id
          }));
          if (!regions.some((r) => r.value === state.region)) {
              state.region = regions[0]?.value || "global";
          }
          populateSelect(els.regionSelect, regions, state.region);
      }

      // Active storms for HAFS / WNext 3 TCs
      const isStormModel = Boolean(modelSpec.requires_storm);
      els.stormWrap.classList.toggle("hidden", !isStormModel);

      // Leads
      const usesLead = fieldSpec.uses_lead !== false;
      els.leadWrap.classList.toggle("hidden", !usesLead);
      if (usesLead) {
          const leadItems = (modelSpec.leads || [0]).map((v) => ({
              value: v,
              label: modelSpec.lead_unit === "month"
                  ? `Lead +${v} mo`
                  : modelSpec.lead_unit === "week"
                      ? `Week ${v}`
                      : `F${String(v).padStart(3, "0")} (${v}h)`
          }));
          if (!leadItems.some((l) => String(l.value) === String(state.lead))) {
              state.lead = leadItems[0]?.value ?? 0;
          }
          populateSelect(els.leadSelect, leadItems, state.lead);
      }
  }

  async function loadRunsForModel(modelId, checkOnly = false) {
      try {
          const data = await apiJson(`/api/models/runs?model=${encodeURIComponent(modelId)}`);
          const runs = data.runs || [];
          const newest = runs[0]?.id || null;

          if (checkOnly) {
              if (newest && state.latestKnownRun[modelId] && newest !== state.latestKnownRun[modelId]) {
                  els.livePill.classList.remove("hidden");
              }
              return;
          }

          state.latestKnownRun[modelId] = newest;
          els.livePill.classList.add("hidden");
          state.runs = runs;

          populateSelect(
              els.runSelect,
              runs.map((r) => ({ value: r.id, label: r.label })),
              runs[0]?.id || "latest"
          );
          state.run = els.runSelect.value || "latest";

          if (data.storms && data.storms.length > 0) {
              state.storms = data.storms;
              populateSelect(
                  els.stormSelect,
                  data.storms.map((s) => ({ value: s.id, label: s.label })),
                  state.storm || data.storms[0].id
              );
              state.storm = els.stormSelect.value;
          } else if (getModelSpec()?.requires_storm) {
              populateSelect(els.stormSelect, [{ value: "", label: "No active TC found" }], "");
              state.storm = "";
          }
      } catch (err) {
          if (!checkOnly) {
              setStatus(`Could not load available runs: ${err.message}`, true);
          }
      }
  }

  async function fetchAndDisplayPlot() {
      if (!state.model || !state.field) return;
      const modelSpec = getModelSpec();
      const fieldSpec = getFieldSpec(state.field);
      if (!modelSpec || !fieldSpec) return;

      els.modelLabel.textContent = modelSpec.label;
      els.fieldLabel.textContent = fieldSpec.label;

      if (state.abortCtrl) state.abortCtrl.abort();
      state.abortCtrl = new AbortController();

      setStatus(`Rendering ${modelSpec.label} — ${fieldSpec.label}...`, false);

      const params = new URLSearchParams({
          model: state.model,
          field: state.field,
          run: state.run || "latest",
          region: state.region || "global",
          lead: String(state.lead ?? 0)
      });
      if (modelSpec.requires_storm && state.storm) {
          params.set("storm", state.storm);
      }

      try {
          const res = await fetch(`${API_BASE}/api/models/plot?${params.toString()}`, {
              headers: NGROK_HEADERS,
              signal: state.abortCtrl.signal
          });

          if (!res.ok) {
              const errPayload = await res.json().catch(() => ({}));
              throw new Error(errPayload.error || `Plot request failed (HTTP ${res.status})`);
          }

          const contentType = res.headers.get("Content-Type") || "";
          if (!contentType.includes("image/")) {
              const errPayload = await res.json().catch(() => ({}));
              throw new Error(errPayload.error || "Backend did not return a PNG image.");
          }

          const blob = await res.blob();
          if (state.currentBlobUrl) URL.revokeObjectURL(state.currentBlobUrl);
          state.currentBlobUrl = URL.createObjectURL(blob);

          els.img.src = state.currentBlobUrl;
          els.img.classList.remove("hidden");
          els.placeholder.classList.add("hidden");
          setStatus("");

          const sourceHeader = res.headers.get("X-TCataWX-Source") || modelSpec.source_note || "";
          const initHeader = res.headers.get("X-TCataWX-Init") || state.run;
          els.meta.innerHTML = `<span>Init: <strong>${initHeader}</strong></span><span>Source: ${sourceHeader}</span>`;
      } catch (err) {
          if (err.name === "AbortError") return;
          stopPlayback();
          els.img.classList.add("hidden");
          els.placeholder.classList.remove("hidden");
          els.placeholder.textContent = err.message;
          setStatus(err.message, true);
      }
  }

  async function selectModel(modelId) {
      stopPlayback();
      state.model = modelId;

      document.querySelectorAll(".model-selection [data-model]").forEach((btn) => {
          btn.classList.toggle("active-selection", btn.dataset.model === modelId);
      });

      renderFieldPopovers();
      updateControlVisibility();
      await loadRunsForModel(modelId, false);
      await fetchAndDisplayPlot();
  }

  function selectField(fieldId) {
      stopPlayback();
      state.field = fieldId;

      document.querySelectorAll(".fields [data-field]").forEach((btn) => {
          btn.classList.toggle("active-selection", btn.dataset.field === fieldId);
      });

      updateControlVisibility();
      fetchAndDisplayPlot();
  }

  function stepLead(delta) {
      const opts = els.leadSelect.options;
      if (!opts.length) return;
      let nextIdx = els.leadSelect.selectedIndex + delta;
      if (nextIdx >= opts.length) nextIdx = 0;
      if (nextIdx < 0) nextIdx = opts.length - 1;
      els.leadSelect.selectedIndex = nextIdx;
      state.lead = Number(els.leadSelect.value);
      fetchAndDisplayPlot();
  }

  function bindEvents() {
      document.querySelectorAll(".model-selection [data-model]").forEach((btn) => {
          btn.addEventListener("click", () => {
              const parentPopover = btn.closest("[popover]");
              if (parentPopover) parentPopover.hidePopover();
              selectModel(btn.dataset.model);
          });
      });

      els.runSelect.addEventListener("change", () => {
          state.run = els.runSelect.value;
          fetchAndDisplayPlot();
      });

      els.regionSelect.addEventListener("change", () => {
          state.region = els.regionSelect.value;
          fetchAndDisplayPlot();
      });

      els.stormSelect.addEventListener("change", () => {
          state.storm = els.stormSelect.value;
          fetchAndDisplayPlot();
      });

      els.leadSelect.addEventListener("change", () => {
          state.lead = Number(els.leadSelect.value);
          fetchAndDisplayPlot();
      });

      els.leadPrev.addEventListener("click", () => {
          stopPlayback();
          stepLead(-1);
      });

      els.leadNext.addEventListener("click", () => {
          stopPlayback();
          stepLead(1);
      });

      els.leadPlay.addEventListener("click", () => {
          if (state.playTimer) {
              stopPlayback();
              return;
          }
          els.leadPlay.textContent = "Pause";
          els.leadPlay.classList.add("active");
          state.playTimer = setInterval(() => stepLead(1), 1600);
      });

      els.refreshBtn.addEventListener("click", async () => {
          await loadRunsForModel(state.model, false);
          await fetchAndDisplayPlot();
      });

      els.livePill.addEventListener("click", async () => {
          await loadRunsForModel(state.model, false);
          await fetchAndDisplayPlot();
      });

      document.addEventListener("keydown", (e) => {
          if (e.target.tagName === "SELECT" || e.target.tagName === "INPUT") return;
          if (e.key === "ArrowRight") stepLead(1);
          if (e.key === "ArrowLeft") stepLead(-1);
      });

      // Live background check for newly released runs every 5 minutes
      setInterval(() => loadRunsForModel(state.model, true), 5 * 60 * 1000);
  }

  async function init() {
      bindEvents();
      setStatus("Connecting to TCataWX backend...");
      try {
          state.catalog = await apiJson("/api/models/catalog");
          setStatus("");
          await selectModel("ecmwf_ifs");
      } catch (err) {
          setStatus(`Backend unreachable (${err.message}). Confirm Colab + ngrok is running.`, true);
      }
  }

  init();
})();