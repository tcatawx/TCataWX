(() => {
    "use strict";
    const API = (window.SST_API_BASE || "").replace(/\/+$/, "");
    const HDR = { "ngrok-skip-browser-warning": "true" };
    const $ = (id) => document.getElementById(id);
    const st = { basin: "NATL", dataset: "ibtracs", year: "", highlight: "", mode: "static", data: null };

    const months = (hemi) => hemi === "SH"
        ? ["Jul","Aug","Sep","Oct","Nov","Dec","Jan","Feb","Mar","Apr","May","Jun"]
        : ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

    async function loadBlob(url, el) {
        const r = await fetch(url, { headers: HDR, cache: "no-cache" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const u = URL.createObjectURL(await r.blob());
        el.innerHTML = `<img src="${u}" alt="ACE Plot" />`;
    }

    function renderPlotlyCum(d) {
        const x = d.days, p = d.pcts, m = months(d.hemi);
        const tr = [
            { x, y: p[95], mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
            { x, y: p[5],  mode: "lines", line: { width: 0 }, fill: "tonexty", fillcolor: "rgba(148,163,184,0.16)", name: "5–95%" },
            { x, y: p[90], mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
            { x, y: p[10], mode: "lines", line: { width: 0 }, fill: "tonexty", fillcolor: "rgba(100,116,139,0.20)", name: "10–90%" },
            { x, y: p[75], mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
            { x, y: p[25], mode: "lines", line: { width: 0 }, fill: "tonexty", fillcolor: "rgba(10,24,82,0.20)", name: "25–75%" },
            { x, y: d.mean_curve, mode: "lines", line: { color: "#334155", dash: "dash", width: 1.8 }, name: `Mean (${d.clim_mean})` },
            { x, y: p[50],        mode: "lines", line: { color: "#64748b", dash: "dot",  width: 1.3 }, name: "Median" },
        ];
        if (d.hl_curve) tr.push({ x, y: d.hl_curve, mode: "lines", line: { color: "#00b4ef", width: 2.5 }, name: `${d.highlight} (${d.hl_curve.at(-1)})` });
        tr.push({ x, y: d.cur_curve, mode: "lines", line: { color: "#d91e2a", width: 3.2 }, name: `${d.year} (${d.summary.ace})` });

        const shapes = [{ type: "rect", xref: "paper", x0: 0, x1: 1, y0: d.near_normal_band[0], y1: d.near_normal_band[1], fillcolor: "rgba(148,163,184,0.10)", line: { width: 0 } }];
        const annotations = [];
        for (const l of d.sd_lines) {
            if (l.val <= 0) continue;
            shapes.push({ type: "line", xref: "paper", x0: 0, x1: 1, y0: l.val, y1: l.val, line: { color: l.color, width: 1, dash: "dot" } });
            annotations.push({ xref: "paper", x: 1.005, y: l.val, xanchor: "left", showarrow: false, text: `${l.sd > 0 ? "+" : ""}${l.sd}σ ${l.label}`, font: { size: 9.5, color: l.color } });
        }
        $("ace-cum-slot").innerHTML = `<div id="ace-cum-pl" style="width:100%;height:440px;"></div>`;
        Plotly.newPlot("ace-cum-pl", tr, {
            title: `${d.basin_label} Cumulative ACE — ${d.year}`,
            margin: { l: 58, r: 155, t: 44, b: 42 }, hovermode: "x unified",
            xaxis: { tickvals: [1,32,61,92,122,153,183,214,245,275,306,336], ticktext: m, range: [1, 366] },
            yaxis: { title: "ACE (10⁴ kt²)", rangemode: "tozero" },
            shapes, annotations, legend: { orientation: "h", y: -0.18 },
        }, { responsive: true, displaylogo: false });
    }

    function renderPlotlyDaily(d) {
        $("ace-daily-slot").innerHTML = `<div id="ace-daily-pl" style="width:100%;height:260px;"></div>`;
        Plotly.newPlot("ace-daily-pl", [{
            type: "bar", x: d.daily6.t, y: d.daily6.v, marker: { color: "#0a1852", line: { color: "#00b4ef", width: 0.4 } },
            hovertemplate: "%{x} UTC<br>6-Hr ACE: %{y:.3f}<extra></extra>",
        }], {
            title: `${d.basin_label} — 6-Hourly Synoptic ACE (${d.year})`,
            margin: { l: 58, r: 24, t: 40, b: 46 }, yaxis: { title: "6-Hr ACE" },
        }, { responsive: true, displaylogo: false });
    }

    function renderTablesAndKpis(d) {
        const s = d.summary;
        $("ace-kpis").innerHTML = `
            <div class="ace-kpi" style="border-left-color:${s.color}"><span>${d.year} ACE (${d.basin})</span><strong>${s.ace}</strong></div>
            <div class="ace-kpi"><span>% of Normal (YTD)</span><strong>${s.pct}% (${s.ytd_pct}%)</strong></div>
            <div class="ace-kpi"><span>Basin Z-Score (SD)</span><strong>${s.z >= 0 ? "+" : ""}${s.z}σ</strong></div>
            <div class="ace-kpi" style="border-left-color:${s.color}"><span>BOM Activity Tier</span><strong style="color:${s.color};font-size:20px;">${s.tier}</strong></div>
            <div class="ace-kpi"><span>NS / Hurr / Major</span><strong>${s.ns} / ${s.h} / ${s.mh}</strong></div>
            <div class="ace-kpi"><span>Climo Mean ± SD</span><strong>${d.clim_mean} ± ${d.clim_sd}</strong></div>`;

        const ys = $("ace-year");
        if (ys && !ys.dataset.loaded) {
            ys.innerHTML = d.years.map((y) => `<option value="${y}"${y === d.year ? " selected" : ""}>${y}</option>`).join("");
            ys.dataset.loaded = "1";
        } else if (ys) ys.value = String(d.year);

        $("ace-rank-list").innerHTML = d.ranking.map((r) => `
            <div class="ace-rank-row${r.year === d.year ? " active" : (r.year === d.highlight ? " hl" : "")}" data-yr="${r.year}">
                <span>#${r.rank}</span><span>${r.year}</span><span>${r.ace}</span>
                <span class="ace-tier" style="background:${r.color}">${r.tier}</span>
            </div>`).join("");

        $("ace-rank-list").querySelectorAll(".ace-rank-row").forEach((el) => {
            el.onclick = () => {
                const yr = el.dataset.yr;
                st.highlight = (st.highlight === yr || yr === String(d.year)) ? "" : yr;
                refresh();
            };
        });

        const filt = ($("ace-tc-filter")?.value || "").trim().toUpperCase();
        const rows = d.storms.filter((x) => !filt || x.name.includes(filt) || x.sid.includes(filt) || x.cat.toUpperCase().includes(filt));
        $("ace-tc-body").innerHTML = rows.length ? rows.map((x) => `
            <tr>
                <td>${x.name}</td><td>${x.sid}</td><td>${x.cat}</td><td>${x.vmax} kt</td>
                <td>${x.mslp ?? "—"} hPa</td><td><strong>${x.ace}</strong></td>
                <td><span class="ace-share-bar" style="width:${Math.min(100, x.share)}px"></span>${x.share}%</td>
                <td>${x.start} – ${x.end}</td>
            </tr>`).join("") : `<tr><td colspan="8">No tropical cyclones ≥34 kt in this selection.</td></tr>`;
    }

    async function refresh() {
        const q = new URLSearchParams({ basin: st.basin, dataset: st.dataset });
        if (st.year) q.set("year", st.year);
        if (st.highlight) q.set("highlight", st.highlight);
        $("ace-status").textContent = `Loading ${st.basin} (${st.dataset.toUpperCase()})...`;
        try {
            const r = await fetch(`${API}/api/ace/data?${q}`, { headers: HDR, cache: "no-cache" });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
            st.data = d; st.year = String(d.year);
            renderTablesAndKpis(d);
            if (st.mode === "plotly") {
                renderPlotlyCum(d);
                renderPlotlyDaily(d);
            } else {
                await Promise.all([
                    loadBlob(`${API}/api/ace/plot.png?${q}&kind=cum`, $("ace-cum-slot")),
                    loadBlob(`${API}/api/ace/plot.png?${q}&kind=daily`, $("ace-daily-slot")),
                ]);
            }
            $("ace-status").textContent = `${d.basin_label} • ${d.year} • ${d.dataset === "consensus" ? `Unofficial Consensus (${d.unofficial_files} file(s))` : "IBTrACS v04r01 (1950–Now)"}` + (d.highlight ? ` • Comparing ${d.highlight}` : "");
        } catch (err) {
            $("ace-status").textContent = `ACE error: ${err.message}`;
        }
    }

    document.addEventListener("DOMContentLoaded", () => {
        $("ace-basin").onchange   = (e) => { st.basin = e.target.value; st.highlight = ""; $("ace-year").dataset.loaded = ""; st.year = ""; refresh(); };
        $("ace-dataset").onchange = (e) => { st.dataset = e.target.value; refresh(); };
        $("ace-year").onchange    = (e) => { st.year = e.target.value; refresh(); };
        $("ace-mode").onchange    = (e) => { st.mode = e.target.value; refresh(); };
        $("ace-clear-hl").onclick = () => { st.highlight = ""; refresh(); };
        $("ace-tc-filter").oninput = () => { if (st.data) renderTablesAndKpis(st.data); };
        $("ace-export").onclick   = () => window.open(`${API}/api/ace/export.csv?basin=${st.basin}&dataset=${st.dataset}&year=${st.year}`, "_blank");
        refresh();
    });
})();