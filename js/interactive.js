/* ==========================================================================
   TCataWX Interactive Cyclone, Model, Satellite, SST & SEAS5 Map
   File: js/interactive.js
   Depends on: Leaflet 1.9+, declarative HTML (#tc-interactive-map),
               window.SST_API_BASE
   ========================================================================== */
(() => {
    "use strict";

    // =========================================================================
    // 1. CONFIGURATION, ENDPOINTS & ARCHIVE BOUNDS
    // =========================================================================
    const API_BASE = (window.SST_API_BASE || "").replace(/\/+$/, "");
    const ATCF_API = "https://api.knackwx.com/atcf/v2";
    const ICON_FONT = "'Roboto', 'Helvetica Neue', Arial, sans-serif";
    const API_HEADERS = { "ngrok-skip-browser-warning": "true" };
    const MERC_BOUNDS = [[-85.05112878, -180], [85.05112878, 180]];

    function getDefaultInit() {
        const d = new Date(Date.now() - 8 * 3600 * 1000);
        const hr = Math.floor(d.getUTCHours() / 6) * 6;
        return {
            date: d.toISOString().slice(0, 10),
            cycle: `${String(hr).padStart(2, "0")}Z`,
        };
    }

    const MODEL_REGISTRY = {
        tc: [
            { id: "wnv3", name: "WeatherNext 3 (GDM-WNV3)", short: "WNV3", members: 64, archiveMin: "2024-01-01", isEnsemble: true },
            { id: "fnv3", name: "WeatherNext 2 Cyclones (GDM-FNV3)", short: "FNV3", members: 50, archiveMin: "2022-01-01", isEnsemble: true },
            { id: "hafs_a", name: "HAFS-A", short: "HFSA", members: 1, archiveMin: "2023-06-01", isEnsemble: false },
            { id: "hafs_b", name: "HAFS-B", short: "HFSB", members: 1, archiveMin: "2023-06-01", isEnsemble: false },
        ],
        global: [
            { id: "ecmwf_hres", name: "ECMWF HRES (Det)", short: "HRES", members: 1, isEnsemble: false },
            { id: "ecmwf_ens", name: "ECMWF ENS (Ens)", short: "ENS", members: 51, isEnsemble: true },
            { id: "ecmwf_aifs", name: "ECMWF AIFS (AI)", short: "AIFS", members: 51, isEnsemble: true },
            { id: "gfs_det", name: "GFS (Det)", short: "GFS", members: 1, isEnsemble: false },
            { id: "gefs_ens", name: "GEFS (Ens)", short: "GEFS", members: 31, isEnsemble: true },
            { id: "gfs_ai", name: "GFS-AI / GraphCast", short: "AIGFS", members: 31, isEnsemble: true },
        ],
    };

    const ALL_MODELS = [...MODEL_REGISTRY.tc, ...MODEL_REGISTRY.global];
    const MODEL_MAP = Object.fromEntries(ALL_MODELS.map((m) => [m.id, m]));

    // =========================================================================
    // 2. INTENSITY COLOR SCALE, TRACK PALETTE & ROTATING SVG SPRITES
    // =========================================================================
    const TC_SCALE = [
        { key: "C5_170", label: "170kt+ C5", short: "5", minKt: 170, fill: "#a800ff", track: "#c084fc", glow: "#ff2df7", text: "#140024", arcs: 3, lightning: "dual", dashed: false },
        { key: "C5_155", label: "155kt+ C5", short: "5", minKt: 155, fill: "#e600ff", track: "#e600ff", glow: "#e600ff", text: "#1a0022", arcs: 3, lightning: "cyan", dashed: false },
        { key: "C5", label: "Cat 5", short: "5", minKt: 137, fill: "#ff0059", track: "#ff006a", glow: "#ff0059", text: "#1f0010", arcs: 3, lightning: "violet", dashed: false },
        { key: "C4", label: "Cat 4", short: "4", minKt: 113, fill: "#ff2a00", track: "#ff2222", glow: "#ff2a00", text: "#1c0500", arcs: 2, lightning: null, dashed: false },
        { key: "C3", label: "Cat 3", short: "3", minKt: 96, fill: "#ff7300", track: "#ff7b00", glow: "#ff7300", text: "#1a0a00", arcs: 2, lightning: null, dashed: false },
        { key: "C2", label: "Cat 2", short: "2", minKt: 83, fill: "#ffc400", track: "#ffbe00", glow: "#ffc400", text: "#1a1400", arcs: 1, lightning: null, dashed: false },
        { key: "C1", label: "Cat 1", short: "1", minKt: 64, fill: "#ffee00", track: "#ffee00", glow: "#ffee00", text: "#181800", arcs: 0, lightning: null, dashed: false },
        { key: "TS", label: "TS", short: "S", minKt: 34, fill: "#00e640", track: "#00e639", glow: "#00e640", text: "#00220a", arcs: 0, lightning: null, dashed: false },
        { key: "TD", label: "TD", short: "D", minKt: 20, fill: "#00aaff", track: "#1ec8ff", glow: "#00aaff", text: "#001433", arcs: 0, lightning: null, dashed: true },
        { key: "DB", label: "Disturb.", short: "L", minKt: 0, fill: "#e2e8f0", track: "#f1f5f9", glow: "#94a3b8", text: "#0f172a", arcs: 0, lightning: null, dashed: true },
        { key: "REM", label: "Remnant", short: "R", minKt: -1, fill: "#cbd5e1", track: "#e2e8f0", glow: "#94a3b8", text: "#1e293b", arcs: 0, lightning: null, dashed: true },
        { key: "EX", label: "Extratrop.", short: "EX", minKt: -2, fill: "#64748b", track: "#e2e8f0", glow: "#64748b", text: "#ffffff", arcs: 0, lightning: null, dashed: true },
    ];
    const TC_BY_KEY = Object.fromEntries(TC_SCALE.map((c) => [c.key, c]));

    function classifyStorm(vmaxKt, statusCode = "", stormName = "", atcfId = "") {
        const st = String(statusCode || "").toUpperCase().trim();
        const nm = String(stormName || "").toUpperCase().trim();
        const id = String(atcfId || "").toUpperCase().trim();
        const v = Number(vmaxKt);

        if (["EX", "ET", "XT"].includes(st)) return TC_BY_KEY.EX;
        if (["LO", "WV", "RL", "REM"].includes(st)) return TC_BY_KEY.REM;
        if (["DB", "IN", "INVEST", "DIST", "DS"].includes(st) || nm === "INVEST" || /^9\d[A-Z]$/.test(id)) {
            if (!Number.isFinite(v) || v < 34) return TC_BY_KEY.DB;
        }
        if (!Number.isFinite(v) || v < 20) return TC_BY_KEY.DB;
        if (v >= 170) return TC_BY_KEY.C5_170;
        if (v >= 155) return TC_BY_KEY.C5_155;
        if (v >= 137) return TC_BY_KEY.C5;
        if (v >= 113) return TC_BY_KEY.C4;
        if (v >= 96) return TC_BY_KEY.C3;
        if (v >= 83) return TC_BY_KEY.C2;
        if (v >= 64) return TC_BY_KEY.C1;
        if (v >= 34) return TC_BY_KEY.TS;
        return TC_BY_KEY.TD;
    }

    function createTcIconSvg(cat, opts = {}) {
        const size = opts.size || 32;
        const spin = opts.spin !== false;
        const isSH = (opts.lat || 0) < 0;
        const spinCls = spin ? (isSH ? "wx-tc-spin wx-tc-spin-cw" : "wx-tc-spin wx-tc-spin-ccw") : "";

        if (cat.key === "DB") {
            return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40" class="wx-tc-svg" style="display:block;overflow:visible;">
                <g class="${spinCls}" style="transform-origin:20px 20px;">
                    <circle cx="20" cy="20" r="14" fill="rgba(148,163,184,0.22)" stroke="#ffffff" stroke-width="2.2" stroke-dasharray="4 3"/>
                    <circle cx="20" cy="20" r="12" fill="none" stroke="#0f172a" stroke-width="1.4" stroke-dasharray="4 3"/>
                </g>
                <path d="M13.5 13.5 L26.5 26.5 M26.5 13.5 L13.5 26.5" stroke="#ff2e2e" stroke-width="2.6" stroke-linecap="square"/>
                <circle cx="20" cy="20" r="3" fill="#ffffff" stroke="#0f172a" stroke-width="1.5"/>
            </svg>`;
        }

        if (cat.key === "REM") {
            return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40" class="wx-tc-svg" style="display:block;overflow:visible;">
                <g class="${spinCls}" style="transform-origin:20px 20px;">
                    <circle cx="20" cy="20" r="13.5" fill="rgba(226,232,240,0.9)" stroke="#334155" stroke-width="2.2" stroke-dasharray="4 2.5"/>
                </g>
                <text x="20" y="25" text-anchor="middle" font-family="${ICON_FONT}" font-weight="900" font-size="14" fill="${cat.text}">R</text>
            </svg>`;
        }

        if (cat.key === "EX") {
            return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40" class="wx-tc-svg" style="display:block;overflow:visible;">
                <polygon points="20,4 36,20 20,36 4,20" fill="${cat.fill}" stroke="#ffffff" stroke-width="2.2"/>
                <text x="20" y="24.5" text-anchor="middle" font-family="${ICON_FONT}" font-weight="900" font-size="11.5" fill="#ffffff">EX</text>
            </svg>`;
        }

        let speedArcs = "";
        if (cat.arcs >= 1) {
            speedArcs += `<path d="M 10.5 11.2 A 13 13 0 0 1 23.2 7.4" fill="none" stroke="#ffffff" stroke-width="1.55" stroke-linecap="round" opacity="0.92"/>`;
        }
        if (cat.arcs >= 2) {
            speedArcs += `<path d="M 29.5 28.8 A 13 13 0 0 1 16.8 32.6" fill="none" stroke="#ffffff" stroke-width="1.55" stroke-linecap="round" opacity="0.92"/>`;
        }
        if (cat.arcs >= 3) {
            speedArcs += `
                <path d="M 8.2 26.8 A 14.2 14.2 0 0 1 14 7.8" fill="none" stroke="#ffffff" stroke-width="1.35" stroke-linecap="round" opacity="0.88"/>
                <path d="M 31.8 13.2 A 14.2 14.2 0 0 1 26 32.2" fill="none" stroke="#ffffff" stroke-width="1.35" stroke-linecap="round" opacity="0.88"/>`;
        }

        let bolts = "";
        if (cat.lightning === "violet") {
            bolts = `<path d="M31.5 5.5 L28.5 11 L32.5 12 L29 19" fill="none" stroke="#c4b5fd" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
        } else if (cat.lightning === "cyan") {
            bolts = `<path d="M32 4.5 L27.5 11.5 L32 12.2 L28 20" fill="none" stroke="#49dcff" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"/>
                     <path d="M8.5 34.5 L11.5 29 L8 28 L11 22" fill="none" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`;
        } else if (cat.lightning === "dual") {
            bolts = `<circle cx="20" cy="20" r="17.8" fill="none" stroke="#ff2df7" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.85"/>
                     <path d="M33 4 L27.5 11.5 L32.5 12.5 L27.5 21" fill="none" stroke="#49dcff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
                     <path d="M7 36 L12.5 28.5 L7.5 27.5 L12.5 19" fill="none" stroke="#ff2df7" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`;
        }

        return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40" class="wx-tc-svg" style="display:block;overflow:visible;">
            <g class="${spinCls}" style="transform-origin:20px 20px;">
                <circle cx="20" cy="20" r="17.5" fill="${cat.glow}" opacity="0.22"/>
                <circle cx="20" cy="20" r="15.0" fill="${cat.fill}" opacity="0.48"/>
                <circle cx="20" cy="20" r="12.8" fill="none" stroke="${cat.fill}" stroke-width="4.2"/>
                <circle cx="20" cy="20" r="14.9" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="0.9"/>
                ${speedArcs}
                ${bolts}
            </g>
            <circle cx="20" cy="20" r="10.0" fill="#ffffff" stroke="${cat.fill}" stroke-width="1.3"/>
            <text x="20" y="25.0" text-anchor="middle" font-family="${ICON_FONT}" font-weight="900"
                  font-size="14.2" fill="${cat.text}">${cat.short}</text>
        </svg>`;
    }

    function createLeafletTcIcon(cat, opts = {}) {
        const size = opts.size || 34;
        return L.divIcon({
            className: `wx-tc-divicon wx-tc-${cat.key.toLowerCase()}`,
            html: createTcIconSvg(cat, { size, lat: opts.lat, spin: opts.spin !== false }),
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
        });
    }

    function createDiamondMarkerIcon(cat, size = 10) {
        return L.divIcon({
            className: "wx-tc-diamond-wrap",
            html: `<div class="wx-tc-diamond" style="width:${size}px;height:${size}px;background:${cat.track};transform:rotate(45deg);border:1.2px solid rgba(5,13,43,0.85);box-shadow:0 0 4px rgba(0,0,0,0.45);"></div>`,
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
        });
    }

    // Populates the TC intensity icon legend in the right rail
    function populateIconLegend() {
        const grid = document.getElementById("wx-icon-legend-grid");
        if (!grid) return;
        grid.innerHTML = TC_SCALE.map((c) => `
            <div class="wx-icon-legend-item" style="display:flex;align-items:center;gap:5px;">
                ${createTcIconSvg(c, { size: 26, spin: true })}
                <span>${c.label}</span>
            </div>`).join("");
    }

    // =========================================================================
    // 3. SATELLITE ENHANCEMENT SCALES
    // =========================================================================
    const SATELLITE_SCALES = {
        rammb_zehr: {
            id: "rammb_zehr",
            name: "RAMMB / Zehr Enhanced IR",
            unit: "°C",
            stops: [
                { t: "+30", c: "#111111" }, { t: "0", c: "#777777" }, { t: "-30", c: "#d8d8d8" },
                { t: "-42", c: "#0099ff" }, { t: "-54", c: "#0033cc" }, { t: "-64", c: "#00cc44" },
                { t: "-70", c: "#ffee00" }, { t: "-75", c: "#ff5500" }, { t: "-80", c: "#cc0000" },
                { t: "-85", c: "#ffffff" }, { t: "-90", c: "#cc00cc" }, { t: "-95", c: "#220033" },
            ],
        },
        dvorak_bd: {
            id: "dvorak_bd",
            name: "Dvorak (BD) Enhanced IR",
            unit: "°C",
            stops: [
                { t: "+20", c: "#1a1a1a" }, { t: "-31", c: "#888888" }, { t: "-41", c: "#4d4d4d" },
                { t: "-53", c: "#999999" }, { t: "-63", c: "#dcdcdc" }, { t: "-69", c: "#000000" },
                { t: "-75", c: "#ffffff" }, { t: "-80", c: "#5a5a5a" }, { t: "-85", c: "#2a2a2a" },
            ],
        },
        ospo_wv: {
            id: "ospo_wv",
            name: "NOAA OSPO SSD Water Vapor",
            unit: "°C",
            stops: [
                { t: "-15", c: "#5c1f00" }, { t: "-25", c: "#b84d00" }, { t: "-32", c: "#e6a800" },
                { t: "-40", c: "#d9e2ec" }, { t: "-48", c: "#38bdf8" }, { t: "-55", c: "#0066cc" },
                { t: "-62", c: "#00b894" }, { t: "-68", c: "#ffee00" }, { t: "-75", c: "#dc2626" },
            ],
        },
    };

    // =========================================================================
    // 4. BASIN LOOKUP, CONE BUILDER & DATELINE SEGMENT WRAPPING
    // =========================================================================
    function normLon(lon) {
        return ((((Number(lon) + 180) % 360) + 360) % 360) - 180;
    }

    function resolveBasinLabel(lat, lon) {
        const la = Number(lat);
        const lo = normLon(lon);
        if (la >= 0) {
            if (lo >= -100 && lo <= 0) return "NATL";
            if (lo >= -140 && lo < -100) return "EPAC";
            if (lo >= -180 && lo < -140) return "CPAC";
            if (lo >= 100 && lo <= 180) return "WPAC";
            if (lo >= 45 && lo < 100) return "NIO";
            return "NH";
        }
        if (lo >= 30 && lo < 90) return "SWIO";
        if (lo >= 90 && lo < 160) return "AUS";
        return "SPAC";
    }

    function datelineSegments(p0, p1) {
        const lon0 = normLon(p0.lon);
        const lon1 = normLon(p1.lon);
        if (Math.abs(lon1 - lon0) <= 180) {
            return [[[p0.lat, lon0], [p1.lat, lon1]]];
        }
        const shift = lon1 > lon0 ? -360 : 360;
        const uLon1 = lon1 + shift;
        const edge0 = shift > 0 ? 180 : -180;
        const edge1 = -edge0;
        const t = (edge0 - lon0) / (uLon1 - lon0);
        const midLat = p0.lat + t * (p1.lat - p0.lat);
        return [
            [[p0.lat, lon0], [midLat, edge0]],
            [[midLat, edge1], [p1.lat, lon1]],
        ];
    }

    const CONE_RADII_NM = { 0: 15, 12: 28, 24: 44, 36: 62, 48: 82, 72: 118, 96: 162, 120: 210 };

    function buildForecastConePolygon(trackPoints) {
        if (!trackPoints || trackPoints.length < 2) return null;
        const leftSide = [], rightSide = [];
        const degPerNm = 1 / 60;
        for (let i = 0; i < trackPoints.length; i++) {
            const p = trackPoints[i];
            const prev = trackPoints[Math.max(0, i - 1)];
            const next = trackPoints[Math.min(trackPoints.length - 1, i + 1)];
            const dLat = next.lat - prev.lat;
            const dLon = (normLon(next.lon) - normLon(prev.lon)) * Math.cos((p.lat * Math.PI) / 180);
            const hdg = Math.atan2(dLon, dLat);
            const tau = Number(p.tau ?? i * 24);
            const rDeg = (CONE_RADII_NM[tau] ?? Math.min(240, 20 + tau * 1.55)) * degPerNm;
            const cosLat = Math.max(0.2, Math.cos((p.lat * Math.PI) / 180));
            leftSide.push([p.lat + rDeg * Math.cos(hdg - Math.PI / 2), p.lon + (rDeg * Math.sin(hdg - Math.PI / 2)) / cosLat]);
            rightSide.push([p.lat + rDeg * Math.cos(hdg + Math.PI / 2), p.lon + (rDeg * Math.sin(hdg + Math.PI / 2)) / cosLat]);
        }
        const last = trackPoints[trackPoints.length - 1];
        const prev = trackPoints[trackPoints.length - 2];
        const endHdg = Math.atan2((normLon(last.lon) - normLon(prev.lon)) * Math.cos((last.lat * Math.PI) / 180), last.lat - prev.lat);
        const endR = (CONE_RADII_NM[last.tau] ?? Math.min(240, 20 + (last.tau || 120) * 1.55)) * degPerNm;
        const cosL = Math.max(0.2, Math.cos((last.lat * Math.PI) / 180));
        const cap = [];
        for (let a = -Math.PI / 2; a <= Math.PI / 2; a += Math.PI / 8) {
            cap.push([last.lat + endR * Math.cos(endHdg + a), last.lon + (endR * Math.sin(endHdg + a)) / cosL]);
        }
        return [...leftSide, ...cap, ...rightSide.reverse()];
    }

    // =========================================================================
    // 5. GDM / ENSEMBLE LIFETIME MAX STATS (MEAN, MEDIAN, MODE)
    // =========================================================================
    function isLonInRange(lon, west, east) {
        const l = normLon(lon), w = normLon(west), e = normLon(east);
        return w <= e ? (l >= w && l <= e) : (l >= w || l <= e);
    }

    function computePeakStats(memberTracks, bounds = null) {
        const peaks = [];
        const totalMembers = Math.max(1, memberTracks.length);
        for (const mem of memberTracks) {
            const pts = mem.points || mem;
            if (!Array.isArray(pts) || !pts.length) continue;
            if (bounds) {
                const inside = pts.some((p) =>
                    p.lat >= bounds.south && p.lat <= bounds.north &&
                    isLonInRange(p.lon, bounds.west, bounds.east)
                );
                if (!inside) continue;
            }
            let maxKt = -Infinity, minHpa = Infinity;
            for (const p of pts) {
                const kt = Number(p.vmax ?? p.winds ?? p.wind_kt ?? 0);
                const mb = Number(p.mslp ?? p.pressure ?? Infinity);
                if (Number.isFinite(kt) && kt > maxKt) maxKt = kt;
                if (Number.isFinite(mb) && mb > 800 && mb < minHpa) minHpa = mb;
            }
            if (maxKt > 0) peaks.push({ kt: maxKt, hpa: Number.isFinite(minHpa) ? minHpa : null });
        }
        if (!peaks.length) {
            return { count: 0, total: totalMembers, genesisPct: 0, mean: null, median: null, mode: null, meanHpa: null };
        }
        const kts = peaks.map((p) => p.kt).sort((a, b) => a - b);
        const n = kts.length;
        const meanKt = kts.reduce((s, v) => s + v, 0) / n;
        const medianKt = n % 2 === 1 ? kts[(n - 1) / 2] : 0.5 * (kts[n / 2 - 1] + kts[n / 2]);
        const bins = new Map();
        let bestBin = Math.round(medianKt / 5) * 5, bestCnt = 0;
        for (const v of kts) {
            const b = Math.round(v / 5) * 5;
            const c = (bins.get(b) || 0) + 1;
            bins.set(b, c);
            if (c > bestCnt || (c === bestCnt && b > bestBin)) { bestCnt = c; bestBin = b; }
        }
        const hpas = peaks.map((p) => p.hpa).filter((v) => v !== null);
        return {
            count: n,
            total: totalMembers,
            genesisPct: Math.round((n / totalMembers) * 100),
            mean: { kt: Math.round(meanKt), cat: classifyStorm(meanKt) },
            median: { kt: Math.round(medianKt), cat: classifyStorm(medianKt) },
            mode: { kt: bestBin, cat: classifyStorm(bestBin), freq: bestCnt },
            meanHpa: hpas.length ? Math.round(hpas.reduce((a, b) => a + b, 0) / hpas.length) : null,
        };
    }

    // =========================================================================
    // 6. STATE
    // =========================================================================
    const defInit = getDefaultInit();
    const state = {
        map: null,
        layers: {},
        selectedModel: "wnv3",
        archiveDate: defInit.date,
        archiveCycle: defInit.cycle,
        activeStorms: [],
        selectedStormId: null,
        showJtwc: true,
        showMembers: true,
        showMeanTrack: true,
        showBestTracks: true,
        satScale: "none",
        satOpacity: 0.72,
        sstOverlay: "none",
        sstClim: "1991-2020",
        sstOpacity: 0.72,
        seas5Var: "none",
        seas5Lead: "1",
        overlayUrls: { sst: null, seas5: null },
        genesisDrawMode: false,
        genesisBox: null,
        genesisRectLayer: null,
        latestMemberTracks: [],
    };

    // =========================================================================
    // 7. SAFE FETCH & KNACKWX ATCFv2 NORMALIZER
    // =========================================================================
    function esc(s) {
        return String(s ?? "").replace(/[&<>"']/g, (ch) => (
            { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
        ));
    }

    async function fetchJsonSafe(urls) {
        let lastErr = null;
        for (const u of urls) {
            if (!u) continue;
            try {
                const useHdrs = u.startsWith(API_BASE) && API_BASE ? API_HEADERS : {};
                const res = await fetch(u, { headers: useHdrs, cache: "no-cache" });
                if (!res.ok) {
                    let detail = `HTTP ${res.status}`;
                    try {
                        const errBody = await res.json();
                        if (errBody?.error) detail += ` — ${errBody.error}`;
                    } catch (_) { }
                    throw new Error(detail);
                }
                return await res.json();
            } catch (e) {
                lastErr = e;
            }
        }
        throw lastErr || new Error("All endpoints failed");
    }

    function normalizeAtcfV2Storms(payload) {
        const arr = Array.isArray(payload) ? payload : (payload?.storms || payload?.data || []);
        return arr.map((p) => {
            const lat = Number(p.interp_latitude ?? p.latitude);
            const lon = Number(p.interp_longitude ?? p.longitude);
            const aLat = Number(p.latitude);
            const aLon = Number(p.longitude);
            const vmax = Number(p.interp_winds ?? p.winds ?? 25);
            const aVmax = Number(p.winds ?? vmax);
            const mslp = Number(p.interp_pressure ?? p.pressure ?? NaN);
            const aMslp = Number(p.pressure ?? mslp);
            const shortId = String(p.atcf_id || "").toUpperCase().trim();
            const longId = String(p.long_atcf_id || shortId).toLowerCase().trim();
            const name = String(p.storm_name || shortId || "INVEST").toUpperCase().trim();
            const nature = String(p.cyclone_nature || "").toUpperCase().trim();
            const basin = String(p.basin || resolveBasinLabel(lat, lon)).toUpperCase();
            const altIds = [
                shortId,
                name !== "INVEST" ? name : "",
                p.long_transitioned_from || "",
                p.transitioned_from || "",
            ].filter(Boolean);

            return {
                id: longId,
                atcfId: shortId,
                longId,
                name,
                lat,
                lon: normLon(lon),
                analysisLat: Number.isFinite(aLat) ? aLat : lat,
                analysisLon: Number.isFinite(aLon) ? normLon(aLon) : normLon(lon),
                vmax: Number.isFinite(vmax) ? vmax : 25,
                analysisVmax: Number.isFinite(aVmax) ? aVmax : 25,
                mslp: Number.isFinite(mslp) ? mslp : NaN,
                analysisMslp: Number.isFinite(aMslp) ? aMslp : NaN,
                status: nature,
                basin,
                movespeed: Number.isFinite(Number(p.movespeed)) ? Number(p.movespeed) : null,
                movedir: Number.isFinite(Number(p.movedir)) ? Number(p.movedir) : null,
                analysisTime: p.analysis_time || "",
                lastUpdated: p.last_updated || "",
                transitionedFrom: p.transitioned_from || p.long_transitioned_from || null,
                sectorFile: p.atcf_sector_file || "",
                interpSectorFile: p.interp_sector_file || "",
                altIds,
            };
        }).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
    }
    function loadLeafletFallback() {
        if (typeof L !== "undefined") return Promise.resolve(true);

        const cssUrls = [
            "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css",
            "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css",
            "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
        ];
        const jsUrls = [
            "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js",
            "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js",
            "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
        ];

        // Inject CSS if no Leaflet stylesheet is present
        if (!document.querySelector('link[href*="leaflet"]')) {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = cssUrls[0];
            document.head.appendChild(link);
        }

        // Try each JS CDN in order until window.L is defined
        return new Promise((resolve) => {
            let idx = 0;
            function tryNext() {
                if (typeof L !== "undefined") return resolve(true);
                if (idx >= jsUrls.length) return resolve(false);
                const script = document.createElement("script");
                script.src = jsUrls[idx++];
                script.async = true;
                script.onload = () => (typeof L !== "undefined" ? resolve(true) : tryNext());
                script.onerror = () => tryNext();
                document.head.appendChild(script);
            }
            tryNext();
        });
    }
    // =========================================================================
    // 8. LEAFLET MAP RESOLUTION (REUSES window.TC_MAP OR INITIALIZES ON #tc-interactive-map)
    // =========================================================================
    function ensureLeafletMap() {
        if (typeof L === "undefined") {
            setStatus("Leaflet library failed to load. Check leaflet.js in <head>.");
            console.error("[TCataWX] Leaflet (L) is undefined.");
            return false;
        }

        if (!window.TC_MAP) {
            const el = document.getElementById("tc-interactive-map");
            if (!el) {
                setStatus("Missing #tc-interactive-map container in HTML.");
                return false;
            }
            window.TC_MAP = L.map(el, {
                center: [-12, 165],
                zoom: 3,
                minZoom: 2,
                maxZoom: 12,
                worldCopyJump: true,
            });

            const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
                attribution: "&copy; OpenStreetMap contributors",
                maxZoom: 18,
            });
            const cartoDark = L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
                attribution: "&copy; OpenStreetMap &copy; CARTO",
                maxZoom: 18,
            });
            const esriOcean = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}", {
                attribution: "Esri Ocean Basemap",
                maxZoom: 13,
            });
            const esriSat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
                attribution: "Esri World Imagery",
                maxZoom: 13,
            });

            esriSat.addTo(window.TC_MAP);
            L.control.layers(
                {
                    "Satellite (Track Ref)": esriSat,
                    "OpenStreetMap": osm,
                    "Dark Broadcast": cartoDark,
                    "Esri Ocean": esriOcean,
                },
                null,
                { position: "topright" }
            ).addTo(window.TC_MAP);
        }

        const map = window.TC_MAP;
        window.TC_LAYERS = window.TC_LAYERS || {};
        const layers = window.TC_LAYERS;
        if (!layers.storms) layers.storms = L.layerGroup().addTo(map);
        if (!layers.bdecks) layers.bdecks = L.layerGroup().addTo(map);
        if (!layers.jtwc) layers.jtwc = L.layerGroup().addTo(map);
        if (!layers.members) layers.members = L.layerGroup().addTo(map);
        if (!layers.mean) layers.mean = L.layerGroup().addTo(map);
        if (!layers.genesis) layers.genesis = L.layerGroup().addTo(map);
        if (!("satellite" in layers)) layers.satellite = null;
        if (!("sstOverlay" in layers)) layers.sstOverlay = null;
        if (!("seas5Overlay" in layers)) layers.seas5Overlay = null;

        state.map = map;
        state.layers = layers;

        // Ensure Leaflet calculates container dimensions cleanly after CSS layout settles
        requestAnimationFrame(() => map.invalidateSize());
        return true;
    }

    function attachMapHandlers() {
        const map = state.map;
        if (!map) return;

        map.on("mousemove", (e) => {
            const { lat, lng } = e.latlng;
            const hud = document.getElementById("wx-coord-hud");
            if (hud) {
                const b = resolveBasinLabel(lat, lng);
                hud.textContent = `LAT ${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"} | LON ${Math.abs(normLon(lng)).toFixed(2)}°${normLon(lng) >= 0 ? "E" : "W"} | ${b} • JTWC JMV`;
            }
        });

        let startLatLng = null;
        map.on("mousedown", (e) => {
            if (!state.genesisDrawMode) return;
            map.dragging.disable();
            startLatLng = e.latlng;
            state.layers.genesis.clearLayers();
            state.genesisRectLayer = L.rectangle([startLatLng, startLatLng], {
                color: "#49dcff", weight: 2, dashArray: "6 4", fillColor: "#00b4ef", fillOpacity: 0.16,
            }).addTo(state.layers.genesis);
        });
        map.on("mousemove", (e) => {
            if (!state.genesisDrawMode || !startLatLng || !state.genesisRectLayer) return;
            state.genesisRectLayer.setBounds(L.latLngBounds(startLatLng, e.latlng));
        });
        map.on("mouseup", (e) => {
            if (!state.genesisDrawMode || !startLatLng) return;
            map.dragging.enable();
            const b = L.latLngBounds(startLatLng, e.latlng);
            startLatLng = null;
            state.genesisDrawMode = false;
            document.getElementById("wx-genesis-btn")?.classList.remove("active");
            const clearBtn = document.getElementById("wx-clear-genesis-btn");
            if (clearBtn) clearBtn.style.display = "inline-flex";
            state.genesisBox = { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() };
            updateGdmStatsPanel(state.latestMemberTracks);
        });
    }

    // =========================================================================
    // 9. TRACK RENDERER (SOLID/DASHED + DIAMOND FIXES)
    // =========================================================================
    function drawStyledTrack(pts, targetLayer, opts = {}) {
        if (!pts || pts.length < 2 || !targetLayer) return;
        const baseWeight = opts.weight ?? 2.6;
        const opacity = opts.opacity ?? 0.94;
        const casing = opts.casing !== false;
        const label = opts.label || "Track";

        for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i], p1 = pts[i + 1];
            const cat = classifyStorm(p0.vmax, p0.status, p0.storm_name || "", p0.track_id || "");
            const color = opts.overrideColor || cat.track;
            const dash = opts.forceDash || (cat.dashed ? (cat.key === "TD" ? "6 4" : "4 4") : null);
            for (const pair of datelineSegments(p0, p1)) {
                if (casing) {
                    L.polyline(pair, {
                        color: "rgba(5, 13, 43, 0.55)",
                        weight: baseWeight + 2.0,
                        opacity: opacity * 0.85,
                        dashArray: dash,
                        interactive: false,
                    }).addTo(targetLayer);
                }
                L.polyline(pair, {
                    color,
                    weight: baseWeight,
                    opacity,
                    dashArray: dash,
                    lineCap: "round",
                }).addTo(targetLayer);
            }
        }

        if (opts.diamonds) {
            const peakIdx = pts.reduce((bi, p, i) => ((p.vmax || 0) > (pts[bi].vmax || 0) ? i : bi), 0);
            const step = opts.diamondStep || 24;
            pts.forEach((p, idx) => {
                const isKey = idx === 0 || idx === pts.length - 1 || idx === peakIdx;
                const onStep = Number.isFinite(p.tau) ? (p.tau % step === 0) : (idx % 4 === 0);
                if (!isKey && !onStep) return;
                const cat = classifyStorm(p.vmax, p.status, p.storm_name || "", p.track_id || "");
                const dSize = idx === peakIdx ? 11 : 8.5;
                L.marker([p.lat, normLon(p.lon)], {
                    icon: createDiamondMarkerIcon(cat, dSize),
                    zIndexOffset: idx === peakIdx ? 380 : 300,
                }).bindTooltip(
                    `${esc(label)}${Number.isFinite(p.tau) ? ` • T+${p.tau}h` : ""}${p.time ? ` (${esc(p.time)})` : ""}<br><strong>${Math.round(p.vmax)} kt</strong> (${cat.label})${Number.isFinite(p.mslp) ? ` • ${Math.round(p.mslp)} hPa` : ""}`,
                    { direction: "top" }
                ).addTo(targetLayer);
            });
        }
    }

    // =========================================================================
    // 10. KNACKWX ATCFv2 + BEST TRACK / IBTrACS + JTWC JMV
    // =========================================================================
    async function loadActiveAtcfStorms() {
        setStatus("Loading active cyclones from api.knackwx.com/atcf/v2...");
        try {
            const data = await fetchJsonSafe([
                ATCF_API,
                API_BASE ? `${API_BASE}/api/atcf/active` : null,
            ]);
            state.activeStorms = normalizeAtcfV2Storms(data);
        } catch (err) {
            state.activeStorms = [];
            setStatus(`ATCFv2 fetch failed (${err.message}).`);
        }

        const sel = document.getElementById("wx-storm-select");
        if (sel) {
            sel.innerHTML = `<option value="">STORMS (${state.activeStorms.length})</option>` +
                state.activeStorms.map((s) =>
                    `<option value="${esc(s.id)}">${esc(s.atcfId)} ${esc(s.name)} — ${Math.round(s.vmax)}kt (${esc(s.basin)})</option>`
                ).join("");
        }

        renderActiveStormMarkers();
        if (state.activeStorms.length && state.map) {
            const group = L.featureGroup(state.activeStorms.map((s) => L.marker([s.lat, s.lon])));
            state.map.fitBounds(group.getBounds().pad(0.45), { maxZoom: 5 });
            setStatus(`Loaded ${state.activeStorms.length} active ATCFv2 storm(s).`);
        }
    }

    function renderActiveStormMarkers() {
        if (!state.map || !state.layers.storms) return;
        state.layers.storms.clearLayers();
        for (const s of state.activeStorms) {
            const cat = classifyStorm(s.vmax, s.status, s.name, s.atcfId);
            const marker = L.marker([s.lat, s.lon], {
                icon: createLeafletTcIcon(cat, { size: 36, lat: s.lat, spin: true }),
                zIndexOffset: 650,
            });
            const mv = (s.movespeed !== null && s.movedir !== null)
                ? `${s.movespeed.toFixed(1)} kt @ ${Math.round(s.movedir)}°`
                : "N/A";
            marker.bindPopup(`
                <div style="font-family:RajdhaniBold,sans-serif;min-width:225px;text-transform:uppercase;">
                    <div style="background:#0a1852;color:#fff;padding:5px 8px;border-left:4px solid #00b4ef;">
                        ${esc(s.atcfId)} • ${esc(s.name)} (${esc(s.basin)})
                    </div>
                    <div style="padding:6px 4px;font-size:12.5px;line-height:1.45;">
                        <div>Interp: <strong>${s.vmax} kt</strong>${Number.isFinite(s.mslp) ? ` / <strong>${s.mslp} hPa</strong>` : ""} (${cat.label})</div>
                        <div>Analysis: ${s.analysisVmax} kt${Number.isFinite(s.analysisMslp) ? ` / ${s.analysisMslp} hPa` : ""} • ${esc(s.status || "TC")}</div>
                        <div>Position: ${s.lat.toFixed(2)}°, ${s.lon.toFixed(2)}°</div>
                        <div>Motion: ${mv}</div>
                        ${s.transitionedFrom ? `<div>Origin: ${esc(s.transitionedFrom)}</div>` : ""}
                        <div>Forecast: <strong>JTWC JMV</strong></div>
                        <div style="font-size:10.5px;color:#475569;margin-top:4px;word-break:break-all;">${esc(s.sectorFile)}</div>
                    </div>
                </div>
            `);
            marker.on("click", () => selectStorm(s));
            marker.addTo(state.layers.storms);
        }
    }

    async function selectStorm(storm) {
        state.selectedStormId = storm.id;
        const sel = document.getElementById("wx-storm-select");
        if (sel) sel.value = storm.id;
        state.map?.flyTo([storm.lat, storm.lon], Math.max(state.map.getZoom(), 5), { duration: 0.7 });
        const badge = document.getElementById("wx-rsmc-badge");
        if (badge) badge.textContent = `${storm.atcfId} ${storm.name} • JTWC JMV`;
        await Promise.all([
            loadBestTrackAndIbtracs(storm),
            loadJtwcJmv(storm),
            loadSelectedModelTracks(storm),
        ]);
    }

    async function loadBestTrackAndIbtracs(storm) {
        state.layers.bdecks?.clearLayers();
        if (!state.showBestTracks || !storm || !API_BASE) return;
        const alt = encodeURIComponent((storm.altIds || []).join(","));

        try {
            const b = await fetchJsonSafe([`${API_BASE}/api/tc/bdeck?storm_id=${encodeURIComponent(storm.longId)}&alt_ids=${alt}`]);
            if (b?.points?.length >= 2) {
                drawStyledTrack(b.points, state.layers.bdecks, {
                    weight: 3.0, casing: true, diamonds: true, diamondStep: 6, label: `${storm.atcfId} ${storm.name} (${b.source})`,
                });
            }
        } catch (_) { }

        try {
            const ib = await fetchJsonSafe([`${API_BASE}/api/tc/ibtracs?storm_id=${encodeURIComponent(storm.longId)}`]);
            for (const trk of (ib?.tracks || [])) {
                if (trk.points?.length >= 2) {
                    drawStyledTrack(trk.points, state.layers.bdecks, {
                        weight: 2.6, casing: true, diamonds: true, label: `IBTrACS ${trk.name}`,
                    });
                }
            }
        } catch (_) { }
    }

    async function loadJtwcJmv(storm) {
        state.layers.jtwc?.clearLayers();
        if (!storm || !state.showJtwc || !API_BASE) return;
        try {
            const q = new URLSearchParams({ storm_id: storm.longId || "", atcf_id: storm.atcfId || "" });
            const jtwcData = await fetchJsonSafe([`${API_BASE}/api/tc/jtwc_jmv?${q}`]);
            const pts = extractTrackPoints(jtwcData);
            if (pts.length >= 2) {
                const poly = buildForecastConePolygon(pts);
                if (poly) {
                    L.polygon(poly, {
                        color: "#49dcff", weight: 1.6, dashArray: "5 4",
                        fillColor: "#00b4ef", fillOpacity: 0.16,
                    }).addTo(state.layers.jtwc);
                }
                drawStyledTrack(pts, state.layers.jtwc, {
                    weight: 2.6, overrideColor: "#49dcff", forceDash: "6 4",
                    diamonds: true, diamondStep: 12, label: "JTWC (JMV)",
                });
            }
        } catch (_) { }
    }

    function extractTrackPoints(raw) {
        const list = Array.isArray(raw) ? raw : (raw?.points || raw?.track || raw?.forecast || []);
        return list.map((p, idx) => ({
            lat: Number(p.lat ?? p.latitude),
            lon: normLon(p.lon ?? p.longitude),
            vmax: Number(p.vmax ?? p.winds ?? p.wind_kt ?? 25),
            mslp: Number(p.mslp ?? p.pressure ?? NaN),
            tau: Number(p.tau ?? p.lead_hr ?? idx * 6),
            status: p.status ?? p.cyclone_nature ?? "",
            storm_name: p.storm_name ?? "",
            track_id: p.track_id ?? "",
            time: p.valid_time ?? p.time ?? "",
        })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
    }

    // =========================================================================
    // 11. MODEL TRACK LOADER (WNV3, FNV3, HAFS-A/B, ECMWF & GFS SUITE)
    // =========================================================================
    async function loadSelectedModelTracks(storm = null) {
        const model = MODEL_MAP[state.selectedModel];
        if (!model) return;

        const dateInput = document.getElementById("wx-archive-date");
        if (dateInput && model.archiveMin) {
            dateInput.min = model.archiveMin;
            if (state.archiveDate < model.archiveMin) {
                state.archiveDate = model.archiveMin;
                dateInput.value = model.archiveMin;
            }
        }

        state.layers.members?.clearLayers();
        state.layers.mean?.clearLayers();

        if (!API_BASE) {
            setStatus("window.SST_API_BASE is not set — start Colab hosting cell.");
            return;
        }

        setStatus(`Loading ${model.name} (${state.archiveDate} ${state.archiveCycle})...`);
        const q = new URLSearchParams({
            model: model.id,
            init_date: state.archiveDate,
            cycle: state.archiveCycle,
            storm_id: storm?.longId || "",
            alt_ids: storm?.altIds ? storm.altIds.join(",") : "",
        });

        try {
            const payload = await fetchJsonSafe([`${API_BASE}/api/tc/model_tracks?${q}`]);
            const members = (payload?.members || []).map((m) => extractTrackPoints(m)).filter((m) => m.length >= 2);
            const meanDict = payload?.mean_tracks || {};
            const meanList = Object.keys(meanDict).length
                ? Object.entries(meanDict).map(([tid, pts]) => ({ tid, pts: extractTrackPoints(pts) }))
                : (payload?.mean?.length ? [{ tid: storm?.atcfId || model.short, pts: extractTrackPoints(payload.mean) }] : []);

            state.latestMemberTracks = members.length ? members : meanList.map((m) => m.pts);

            if (state.showMembers && members.length && state.layers.members) {
                for (const memPts of members) {
                    drawStyledTrack(memPts, state.layers.members, {
                        weight: 1.55,
                        opacity: 0.44,
                        casing: false,
                        diamonds: false,
                    });
                }
            }

            if (state.showMeanTrack && meanList.length && state.layers.mean) {
                for (const { tid, pts } of meanList) {
                    drawStyledTrack(pts, state.layers.mean, {
                        weight: 3.4,
                        opacity: 0.98,
                        casing: true,
                        diamonds: true,
                        diamondStep: 24,
                        label: `${model.short} Mean • ${tid}`,
                    });
                }
            }

            updateGdmStatsPanel(state.latestMemberTracks);

            const actualInit = `${payload.init_date || state.archiveDate} ${payload.cycle || state.archiveCycle}`;
            const stormCnt = payload.available_storms?.length || 0;
            const hint = (stormCnt && !members.length && storm)
                ? ` • ${stormCnt} storm(s) found (none matched ${storm.atcfId})`
                : (stormCnt > 1 && !storm ? ` • ${stormCnt} storm(s) plotted` : "");
            setStatus(`${model.name}: ${payload.member_count ?? members.length} track(s) • init ${actualInit}${hint}`);
        } catch (err) {
            state.latestMemberTracks = [];
            updateGdmStatsPanel([]);
            setStatus(`${model.name}: ${err.message}`);
        }
    }

    function formatCatBadge(statObj, extra = "") {
        if (!statObj) return "--";
        const c = statObj.cat;
        return `<span class="wx-cat-pill" style="background:${c.fill};color:${c.text};">
            ${statObj.kt} kt • ${c.label}${extra}
        </span>`;
    }

    function updateGdmStatsPanel(memberTracks) {
        const model = MODEL_MAP[state.selectedModel];
        const stats = computePeakStats(memberTracks, state.genesisBox);
        const titleEl = document.getElementById("wx-gdm-title");
        const scopeEl = document.getElementById("wx-gdm-scope");
        if (titleEl) titleEl.textContent = `${model?.short || "GDM"} LIFETIME MAX`;
        if (scopeEl) {
            scopeEl.textContent = state.genesisBox
                ? `Genesis Box: ${state.genesisBox.south.toFixed(1)}°–${state.genesisBox.north.toFixed(1)}°, ${normLon(state.genesisBox.west).toFixed(1)}°–${normLon(state.genesisBox.east).toFixed(1)}°`
                : `Scope: All ${model?.name || "model"} tracks`;
        }
        const meanEl = document.getElementById("wx-gdm-mean");
        const medEl = document.getElementById("wx-gdm-median");
        const modeEl = document.getElementById("wx-gdm-mode");
        const probEl = document.getElementById("wx-gdm-prob");
        if (meanEl) meanEl.innerHTML = formatCatBadge(stats.mean);
        if (medEl) medEl.innerHTML = formatCatBadge(stats.median);
        if (modeEl) modeEl.innerHTML = formatCatBadge(stats.mode, stats.mode ? ` (${stats.mode.freq}m)` : "");
        if (probEl) {
            probEl.textContent = stats.count
                ? `${stats.count}/${stats.total} (${stats.genesisPct}%)${stats.meanHpa ? ` • ${stats.meanHpa} hPa` : ""}`
                : "0 members";
        }
    }

    // =========================================================================
    // 12. SATELLITE, WEB MERCATOR SST & ECMWF SEAS5 OVERLAYS
    // =========================================================================
    function updateSatelliteOverlay() {
        if (state.layers.satellite) {
            state.map?.removeLayer(state.layers.satellite);
            state.layers.satellite = null;
        }
        const lp = document.getElementById("wx-sat-legend-panel");
        if (state.satScale === "none" || !SATELLITE_SCALES[state.satScale]) {
            if (lp) lp.style.display = "none";
            return;
        }
        const spec = SATELLITE_SCALES[state.satScale];
        if (lp) {
            lp.style.display = "flex";
            const titleEl = document.getElementById("wx-sat-legend-title");
            const barEl = document.getElementById("wx-sat-scale-bar");
            const lblEl = document.getElementById("wx-sat-scale-labels");
            if (titleEl) titleEl.textContent = spec.name;
            if (barEl) barEl.style.background = `linear-gradient(90deg, ${spec.stops.map((s) => s.c).join(", ")})`;
            if (lblEl) {
                lblEl.innerHTML = [
                    spec.stops[0], spec.stops[Math.floor(spec.stops.length / 2)], spec.stops[spec.stops.length - 1],
                ].map((s) => `<span>${s.t}${spec.unit}</span>`).join("");
            }
        }
        if (API_BASE && state.map) {
            state.layers.satellite = L.tileLayer(
                `${API_BASE}/api/satellite/tiles/${spec.id}/{z}/{x}/{y}.png?t=${Math.floor(Date.now() / 600000)}`,
                { opacity: state.satOpacity, maxZoom: 8, attribution: `${spec.name} • TCataWX` }
            ).addTo(state.map);
        }
    }

    async function setMercatorBlobOverlay(layerKey, urlKey, url, opacity, label) {
        if (state.layers[layerKey]) {
            state.map?.removeLayer(state.layers[layerKey]);
            state.layers[layerKey] = null;
        }
        if (state.overlayUrls[urlKey]) {
            URL.revokeObjectURL(state.overlayUrls[urlKey]);
            state.overlayUrls[urlKey] = null;
        }
        if (!url || !state.map) return;
        setStatus(`Loading ${label} overlay...`);
        try {
            const res = await fetch(url, { headers: API_HEADERS, cache: "no-cache" });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const blob = await res.blob();
            const objUrl = URL.createObjectURL(blob);
            state.overlayUrls[urlKey] = objUrl;
            state.layers[layerKey] = L.imageOverlay(objUrl, MERC_BOUNDS, { opacity, interactive: false }).addTo(state.map);
            const initHdr = res.headers.get("X-TCataWX-Init");
            setStatus(`${label} overlay active${initHdr ? ` (${initHdr})` : ""}.`);
        } catch (err) {
            setStatus(`${label} overlay failed: ${err.message}`);
        }
    }

    async function updateDriveOceanOverlay() {
        if (state.sstOverlay === "none" || !API_BASE) {
            return setMercatorBlobOverlay("sstOverlay", "sst", null, state.sstOpacity, "Ocean");
        }
        const routes = {
            oisst_anom: `/api/sst/overlay.png?source=oisst&type=Anomaly&clim=${state.sstClim}`,
            oisst_detrend: `/api/sst/overlay.png?source=oisst&type=Detrended+Anomaly&clim=${state.sstClim}`,
            crw_anom: `/api/sst/overlay.png?source=crw&type=Anomaly&clim=${state.sstClim}`,
            sohcs_tchp: `/api/sst/overlay.png?source=sohcs&type=TCHP`,
            armor3d_d26: `/api/sst/overlay.png?source=armor3d&type=26.5C+Depth+Anomaly`,
        };
        const rel = routes[state.sstOverlay];
        if (rel) {
            await setMercatorBlobOverlay("sstOverlay", "sst", `${API_BASE}${rel}`, state.sstOpacity, state.sstOverlay.toUpperCase());
        }
    }

    async function updateSeas5Overlay() {
        if (state.seas5Var === "none" || !API_BASE) {
            return setMercatorBlobOverlay("seas5Overlay", "seas5", null, state.sstOpacity, "SEAS5");
        }
        const q = new URLSearchParams({ var: state.seas5Var, lead: state.seas5Lead, bare: "1" });
        await setMercatorBlobOverlay(
            "seas5Overlay",
            "seas5",
            `${API_BASE}/api/seas5/map.png?${q}`,
            state.sstOpacity,
            `SEAS5 ${state.seas5Var} M+${state.seas5Lead}`
        );
    }

    async function loadBlobIntoImg(url, imgEl) {
        if (!imgEl || !API_BASE) return;
        try {
            const res = await fetch(url, { headers: API_HEADERS, cache: "no-cache" });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const blob = await res.blob();
            if (imgEl.dataset.objUrl) URL.revokeObjectURL(imgEl.dataset.objUrl);
            const u = URL.createObjectURL(blob);
            imgEl.dataset.objUrl = u;
            imgEl.src = u;
        } catch (err) {
            imgEl.alt = `Unavailable (${err.message})`;
        }
    }

    async function loadPackagedDrivePlots() {
        if (!API_BASE) return;
        const reg = encodeURIComponent(document.getElementById("wx-pkg-region")?.value || "Tropical Atlantic");
        const clim = encodeURIComponent(document.getElementById("wx-pkg-clim")?.value || "1991-2020");
        const idx = encodeURIComponent(document.getElementById("wx-pkg-index")?.value || "rel_nino34");
        await Promise.all([
            loadBlobIntoImg(`${API_BASE}/api/sst/map.png?source=oisst&type=Detrended+Anomaly&region=${reg}&clim=${clim}`, document.getElementById("wx-pkg-img-oisst")),
            loadBlobIntoImg(`${API_BASE}/api/sst/map.png?source=sohcs&type=TCHP&region=${reg}`, document.getElementById("wx-pkg-img-tchp")),
            loadBlobIntoImg(`${API_BASE}/api/indices/${idx}/plot.png?view=combined&model=ECMWF+SEAS5`, document.getElementById("wx-pkg-img-index")),
        ]);
    }

    // =========================================================================
    // 13. EVENT WIRING & STARTUP
    // =========================================================================
    function setStatus(msg) {
        const el = document.getElementById("wx-status-text");
        if (el) el.textContent = msg;
    }

    function syncControlDefaults() {
        const dateEl = document.getElementById("wx-archive-date");
        if (dateEl && !dateEl.value) dateEl.value = state.archiveDate;
        const cycleEl = document.getElementById("wx-archive-cycle");
        if (cycleEl) cycleEl.value = state.archiveCycle;
    }

    function bindEvents() {
        document.querySelectorAll("[data-model]").forEach((btn) => {
            btn.addEventListener("click", () => {
                document.querySelectorAll("[data-model]").forEach((b) => b.classList.remove("active"));
                btn.classList.add("active");
                state.selectedModel = btn.dataset.model;
                const m = MODEL_MAP[state.selectedModel];
                const rangeEl = document.getElementById("wx-archive-range");
                const dateEl = document.getElementById("wx-archive-date");
                if (m?.archiveMin && rangeEl && dateEl) {
                    rangeEl.textContent = `${m.archiveMin}+`;
                    dateEl.min = m.archiveMin;
                    if (dateEl.value < m.archiveMin) {
                        dateEl.value = m.archiveMin;
                        state.archiveDate = m.archiveMin;
                    }
                } else if (rangeEl) {
                    rangeEl.textContent = "Live / Recent";
                }
                const storm = state.activeStorms.find((s) => s.id === state.selectedStormId) || null;
                loadSelectedModelTracks(storm);
            });
        });

        document.getElementById("wx-archive-date")?.addEventListener("change", (e) => { state.archiveDate = e.target.value; });
        document.getElementById("wx-archive-cycle")?.addEventListener("change", (e) => { state.archiveCycle = e.target.value; });
        document.getElementById("wx-load-model-btn")?.addEventListener("click", () => {
            const storm = state.activeStorms.find((s) => s.id === state.selectedStormId) || null;
            loadSelectedModelTracks(storm);
        });

        document.getElementById("wx-storm-select")?.addEventListener("change", (e) => {
            const storm = state.activeStorms.find((s) => s.id === e.target.value);
            if (storm) {
                selectStorm(storm);
            } else {
                state.selectedStormId = null;
                state.layers.bdecks?.clearLayers();
                state.layers.jtwc?.clearLayers();
                loadSelectedModelTracks(null);
            }
        });

        document.getElementById("wx-toggle-jtwc")?.addEventListener("click", (e) => {
            state.showJtwc = !state.showJtwc;
            e.currentTarget.classList.toggle("active", state.showJtwc);
            const storm = state.activeStorms.find((s) => s.id === state.selectedStormId);
            if (storm) loadJtwcJmv(storm);
            else state.layers.jtwc?.clearLayers();
        });
        document.getElementById("wx-toggle-members")?.addEventListener("click", (e) => {
            state.showMembers = !state.showMembers;
            e.currentTarget.classList.toggle("active", state.showMembers);
            if (state.showMembers) state.layers.members?.addTo(state.map);
            else state.map?.removeLayer(state.layers.members);
        });
        document.getElementById("wx-toggle-mean")?.addEventListener("click", (e) => {
            state.showMeanTrack = !state.showMeanTrack;
            e.currentTarget.classList.toggle("active", state.showMeanTrack);
            if (state.showMeanTrack) state.layers.mean?.addTo(state.map);
            else state.map?.removeLayer(state.layers.mean);
        });
        document.getElementById("wx-toggle-bdeck")?.addEventListener("click", (e) => {
            state.showBestTracks = !state.showBestTracks;
            e.currentTarget.classList.toggle("active", state.showBestTracks);
            if (state.showBestTracks) state.layers.bdecks?.addTo(state.map);
            else state.map?.removeLayer(state.layers.bdecks);
        });

        document.getElementById("wx-genesis-btn")?.addEventListener("click", (e) => {
            state.genesisDrawMode = !state.genesisDrawMode;
            e.currentTarget.classList.toggle("active", state.genesisDrawMode);
            setStatus(state.genesisDrawMode ? "Click and drag on the map to draw a genesis box..." : "Genesis box cancelled.");
        });
        document.getElementById("wx-clear-genesis-btn")?.addEventListener("click", (e) => {
            state.genesisBox = null;
            state.layers.genesis?.clearLayers();
            e.currentTarget.style.display = "none";
            updateGdmStatsPanel(state.latestMemberTracks);
        });

        document.getElementById("wx-sat-select")?.addEventListener("change", (e) => {
            state.satScale = e.target.value;
            updateSatelliteOverlay();
        });
        document.getElementById("wx-sat-opacity")?.addEventListener("input", (e) => {
            state.satOpacity = parseFloat(e.target.value);
            if (state.layers.satellite) state.layers.satellite.setOpacity(state.satOpacity);
        });
        document.getElementById("wx-sst-overlay-select")?.addEventListener("change", (e) => {
            state.sstOverlay = e.target.value;
            updateDriveOceanOverlay();
        });
        document.getElementById("wx-seas5-var")?.addEventListener("change", (e) => {
            state.seas5Var = e.target.value;
            updateSeas5Overlay();
        });
        document.getElementById("wx-seas5-lead")?.addEventListener("change", (e) => {
            state.seas5Lead = e.target.value;
            if (state.seas5Var !== "none") updateSeas5Overlay();
        });

        document.getElementById("wx-pkg-refresh-btn")?.addEventListener("click", loadPackagedDrivePlots);
        ["wx-pkg-region", "wx-pkg-clim", "wx-pkg-index"].forEach((id) => {
            document.getElementById(id)?.addEventListener("change", loadPackagedDrivePlots);
        });
    }

    // Direct startup (safe because script is loaded with defer)
    populateIconLegend();
    syncControlDefaults();
    if (ensureLeafletMap()) {
        attachMapHandlers();
    }
    bindEvents();
    loadActiveAtcfStorms();
    loadSelectedModelTracks(null);
    loadPackagedDrivePlots();
})();