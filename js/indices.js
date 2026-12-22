/* =========================================================
   TCataWX — CLIMATE INDICES DASHBOARD MODULE
   ========================================================= */
   (() => {
    const selectEl = document.getElementById("select-index");
    if (!selectEl) return;

    const API_BASE = "https://fragrant-snipping-unscented.ngrok-free.dev";

    // Color ramps
    const COOL_TO_WARM_10 = [
        "#3b28cc", "#1d4ed8", "#2563eb", "#38bdf8",
        "#64748b",
        "#facc15", "#fb923c", "#f97316", "#dc2626", "#7f1d1d"
    ];
    const NEG_TO_POS_11 = [
        "#7f1d1d", "#b91c1c", "#dc2626", "#f97316", "#fb923c",
        "#64748b",
        "#38bdf8", "#0ea5e9", "#2563eb", "#1d4ed8", "#4338ca"
    ];
    const PDO_11 = [
        "#312e81", "#1d4ed8", "#2563eb", "#0ea5e9", "#38bdf8",
        "#64748b",
        "#facc15", "#fb923c", "#f97316", "#dc2626", "#7f1d1d"
    ];
    const AMO_10 = [
        "#1e3a8a", "#1d4ed8", "#2563eb", "#38bdf8", "#7dd3fc",
        "#fde047", "#fb923c", "#f97316", "#dc2626", "#7f1d1d"
    ];
    const AAO_9 = [
        "#991b1b", "#dc2626", "#f97316", "#fb923c",
        "#64748b",
        "#38bdf8", "#2563eb", "#1d4ed8", "#312e81"
    ];
    const IOD_7 = [
        "#1d4ed8", "#2563eb", "#38bdf8",
        "#64748b",
        "#fb923c", "#dc2626", "#7f1d1d"
    ];

    const NINO_SCALE = {
        min: -2.0,
        max: 2.5,
        unit: "°C",
        tiers: [
            { label: "Very Strong La Niña", max: -2.0, color: COOL_TO_WARM_10[0] },
            { label: "Strong La Niña",      min: -2.0, max: -1.5, color: COOL_TO_WARM_10[1] },
            { label: "Moderate La Niña",    min: -1.5, max: -1.0, color: COOL_TO_WARM_10[2] },
            { label: "Weak La Niña",        min: -1.0, max: -0.5, color: COOL_TO_WARM_10[3] },
            { label: "ENSO Neutral",        min: -0.5, max:  0.5, color: COOL_TO_WARM_10[4] },
            { label: "Weak El Niño",        min:  0.5, max:  1.0, color: COOL_TO_WARM_10[5] },
            { label: "Moderate El Niño",    min:  1.0, max:  1.5, color: COOL_TO_WARM_10[6] },
            { label: "Strong El Niño",      min:  1.5, max:  2.0, color: COOL_TO_WARM_10[7] },
            { label: "Very Strong El Niño", min:  2.0, max:  2.5, color: COOL_TO_WARM_10[8] },
            { label: "Exceptional El Niño", min:  2.5, color: COOL_TO_WARM_10[9] }
        ]
    };

    // MEI.v2: Same ENSO tier names as Niño regions (unitless)
    const MEI_SCALE = {
        min: -2.0,
        max: 2.5,
        unit: "",
        tiers: NINO_SCALE.tiers.map(t => ({ ...t }))
    };

    const SOI_SCALE = {
        min: -30,
        max: 30,
        unit: "",
        tiers: [
            { label: "Exceptionally Negative", max: -30, color: NEG_TO_POS_11[0] },
            { label: "Extremely Negative",     min: -30, max: -24, color: NEG_TO_POS_11[1] },
            { label: "Strongly Negative",      min: -24, max: -18, color: NEG_TO_POS_11[2] },
            { label: "Moderately Negative",    min: -18, max: -12, color: NEG_TO_POS_11[3] },
            { label: "Weakly Negative",        min: -12, max: -7,  color: NEG_TO_POS_11[4] },
            { label: "Neutral",                min: -7,  max:  7,  color: NEG_TO_POS_11[5] },
            { label: "Weakly Positive",        min:  7,  max:  12, color: NEG_TO_POS_11[6] },
            { label: "Moderately Positive",    min:  12, max:  18, color: NEG_TO_POS_11[7] },
            { label: "Strongly Positive",      min:  18, max:  24, color: NEG_TO_POS_11[8] },
            { label: "Extremely Positive",     min:  24, max:  30, color: NEG_TO_POS_11[9] },
            { label: "Exceptionally Positive", min:  30, color: NEG_TO_POS_11[10] }
        ]
    };

    const PDO_SCALE = {
        min: -3.0,
        max: 2.5,
        unit: "",
        tiers: [
            { label: "Exceptionally Negative", max: -3.0, color: PDO_11[0] },
            { label: "Extremely Negative",     min: -3.0, max: -2.0, color: PDO_11[1] },
            { label: "Strongly Negative",      min: -2.0, max: -1.5, color: PDO_11[2] },
            { label: "Moderately Negative",    min: -1.5, max: -1.0, color: PDO_11[3] },
            { label: "Weakly Negative",        min: -1.0, max: -0.5, color: PDO_11[4] },
            { label: "Neutral",                min: -0.5, max:  0.5, color: PDO_11[5] },
            { label: "Weakly Positive",        min:  0.5, max:  1.0, color: PDO_11[6] },
            { label: "Moderately Positive",    min:  1.0, max:  1.5, color: PDO_11[7] },
            { label: "Strongly Positive",      min:  1.5, max:  2.0, color: PDO_11[8] },
            { label: "Extremely Positive",     min:  2.0, max:  2.5, color: PDO_11[9] },
            { label: "Exceptionally Positive", min:  2.5, color: PDO_11[10] }
        ]
    };

    const AMO_SCALE = {
        min: -0.8,
        max: 0.8,
        unit: "°C",
        tiers: [
            { label: "Chilly",         max: -0.8, color: AMO_10[0] },
            { label: "Extremely Cold", min: -0.8, max: -0.6, color: AMO_10[1] },
            { label: "Strong Cool",    min: -0.6, max: -0.4, color: AMO_10[2] },
            { label: "Moderate Cool",  min: -0.4, max: -0.2, color: AMO_10[3] },
            { label: "Weak Cool",      min: -0.2, max:  0.0, color: AMO_10[4] },
            { label: "Weak Warm",      min:  0.0, max:  0.2, color: AMO_10[5] },
            { label: "Moderate Warm",  min:  0.2, max:  0.4, color: AMO_10[6] },
            { label: "Strong Warm",    min:  0.4, max:  0.6, color: AMO_10[7] },
            { label: "Extremely Warm", min:  0.6, max:  0.8, color: AMO_10[8] },
            { label: "Blazing",        min:  0.8, color: AMO_10[9] }
        ]
    };

    const AAO_SCALE = {
        min: -4.0,
        max: 4.0,
        unit: "",
        tiers: [
            { label: "Extreme Negative",  max: -4.0, color: AAO_9[0] },
            { label: "Strong Negative",   min: -4.0, max: -3.0, color: AAO_9[1] },
            { label: "Moderate Negative", min: -3.0, max: -2.0, color: AAO_9[2] },
            { label: "Weak Negative",     min: -2.0, max: -1.0, color: AAO_9[3] },
            { label: "Neutral",           min: -1.0, max:  1.0, color: AAO_9[4] },
            { label: "Weak Positive",     min:  1.0, max:  2.0, color: AAO_9[5] },
            { label: "Moderate Positive", min:  2.0, max:  3.0, color: AAO_9[6] },
            { label: "Strong Positive",   min:  3.0, max:  4.0, color: AAO_9[7] },
            { label: "Extreme Positive",  min:  4.0, color: AAO_9[8] }
        ]
    };

    const IOD_SCALE = {
        min: -1.2,
        max: 1.2,
        unit: "°C",
        tiers: [
            { label: "Extreme Negative IOD",  max: -1.2, color: IOD_7[0] },
            { label: "Strong Negative IOD",   min: -1.2, max: -0.8, color: IOD_7[1] },
            { label: "Moderate Negative IOD", min: -0.8, max: -0.4, color: IOD_7[2] },
            { label: "IOD Neutral",           min: -0.4, max:  0.4, color: IOD_7[3] },
            { label: "Moderate Positive IOD", min:  0.4, max:  0.8, color: IOD_7[4] },
            { label: "Strong Positive IOD",   min:  0.8, max:  1.2, color: IOD_7[5] },
            { label: "Extreme Positive IOD",  min:  1.2, color: IOD_7[6] }
        ]
    };

    const ENSO_PROB = {
        negThreshold: -0.5,
        posThreshold: 0.5,
        negLabel: "La Niña (≤ -0.5)",
        neuLabel: "ENSO Neutral",
        posLabel: "El Niño (≥ +0.5)",
        negColor: "#2563eb",
        neuColor: "#64748b",
        posColor: "#dc2626"
    };

    const INDEX_CONFIGS = {
        rel_nino34: {
            title: "Relative Niño 3.4 (RONI)",
            subtitle: "Niño 3.4 minus Tropical Mean (20°S–20°N) SST anomaly from NOAA OISST v2.1, variance-scaled to match traditional Niño 3.4. Highlighted 90-day running mean is RONI.",
            scale: NINO_SCALE,
            frequency: "daily",
            featuredIndex: 2,
            featuredTag: "RONI",
            prob: ENSO_PROB,
            seriesMeta: [
                { key: "s1", label: "Daily",                  color: "#16a34a" },
                { key: "s2", label: "30-Day Monthly",         color: "#0284c7" },
                { key: "s3", label: "RONI (90-Day Seasonal)", color: "#dc2626" }
            ]
        },
        rel_nino12: {
            title: "Relative Niño 1+2",
            subtitle: "Niño 1+2 minus Tropical Mean (20°S–20°N) SST anomaly from NOAA OISST v2.1, variance-scaled to match traditional Niño 1+2.",
            scale: NINO_SCALE,
            frequency: "daily",
            featuredIndex: 2,
            featuredTag: "RONI 1+2",
            prob: ENSO_PROB,
            seriesMeta: [
                { key: "s1", label: "Daily",                  color: "#16a34a" },
                { key: "s2", label: "30-Day Monthly",         color: "#0284c7" },
                { key: "s3", label: "RONI 1+2 (90-Day Mean)", color: "#dc2626" }
            ]
        },
        rel_nino3: {
            title: "Relative Niño 3",
            subtitle: "Niño 3 minus Tropical Mean (20°S–20°N) SST anomaly from NOAA OISST v2.1, variance-scaled to match traditional Niño 3.",
            scale: NINO_SCALE,
            frequency: "daily",
            featuredIndex: 2,
            featuredTag: "RONI 3",
            prob: ENSO_PROB,
            seriesMeta: [
                { key: "s1", label: "Daily",                color: "#16a34a" },
                { key: "s2", label: "30-Day Monthly",       color: "#0284c7" },
                { key: "s3", label: "RONI 3 (90-Day Mean)", color: "#dc2626" }
            ]
        },
        rel_nino4: {
            title: "Relative Niño 4",
            subtitle: "Niño 4 minus Tropical Mean (20°S–20°N) SST anomaly from NOAA OISST v2.1, variance-scaled to match traditional Niño 4.",
            scale: NINO_SCALE,
            frequency: "daily",
            featuredIndex: 2,
            featuredTag: "RONI 4",
            prob: ENSO_PROB,
            seriesMeta: [
                { key: "s1", label: "Daily",                color: "#16a34a" },
                { key: "s2", label: "30-Day Monthly",       color: "#0284c7" },
                { key: "s3", label: "RONI 4 (90-Day Mean)", color: "#dc2626" }
            ]
        },
        iod: {
            title: "Indian Ocean Dipole (DMI)",
            subtitle: "Western (10°S–10°N, 50°E–70°E) minus Eastern (10°S–0°, 90°E–110°E) Indian Ocean SST anomalies from NOAA OISST v2.1.",
            scale: IOD_SCALE,
            frequency: "daily",
            featuredIndex: 1,
            featuredTag: "PRIMARY",
            prob: {
                negThreshold: -0.4, posThreshold: 0.4,
                negLabel: "Negative IOD (≤ -0.4°C)", neuLabel: "IOD Neutral", posLabel: "Positive IOD (≥ +0.4°C)",
                negColor: "#2563eb", neuColor: "#64748b", posColor: "#dc2626"
            },
            seriesMeta: [
                { key: "s1", label: "Daily",          color: "#16a34a" },
                { key: "s2", label: "7-Day Weekly",   color: "#0284c7" },
                { key: "s3", label: "30-Day Monthly", color: "#dc2626" }
            ]
        },
        soi: {
            title: "Troup Southern Oscillation Index",
            subtitle: "Daily standardized Tahiti–Darwin sea-level pressure difference (1887–1989 base) with 30-day and 90-day running averages.",
            scale: SOI_SCALE,
            frequency: "daily",
            featuredIndex: 1,
            featuredTag: "PRIMARY",
            prob: {
                negThreshold: -7.0, posThreshold: 7.0,
                negLabel: "Negative SOI (≤ -7)", neuLabel: "Neutral SOI", posLabel: "Positive SOI (≥ +7)",
                negColor: "#dc2626", neuColor: "#64748b", posColor: "#2563eb"
            },
            seriesMeta: [
                { key: "s1", label: "Daily Contribution", color: "#16a34a" },
                { key: "s2", label: "30-Day Average SOI", color: "#0284c7" },
                { key: "s3", label: "90-Day Average SOI", color: "#dc2626" }
            ]
        },
        mei: {
            title: "MEI.v2",
            subtitle: "NOAA PSL Multivariate ENSO Index Version 2 (SLP, SST, winds, OLR) over overlapping bi-monthly windows.",
            scale: MEI_SCALE,
            frequency: "monthly",
            featuredIndex: 0,
            featuredTag: "BI-MONTHLY",
            prob: ENSO_PROB,
            seriesMeta: [
                { key: "s1", label: "Latest Bi-Monthly", color: "#16a34a" },
                { key: "s2", label: "3-Month Mean",      color: "#0284c7" },
                { key: "s3", label: "6-Month Mean",      color: "#dc2626" }
            ]
        },
        pdo: {
            title: "Pacific Decadal Oscillation (Detrended)",
            subtitle: "Daily detrended PDO computed from NOAA OISST v2.1 North Pacific (20°N–70°N) SST anomalies projected onto the leading EOF.",
            scale: PDO_SCALE,
            frequency: "daily",
            featuredIndex: 1,
            featuredTag: "PRIMARY",
            prob: {
                negThreshold: -0.5, posThreshold: 0.5,
                negLabel: "Negative PDO (≤ -0.5)", neuLabel: "Neutral PDO", posLabel: "Positive PDO (≥ +0.5)",
                negColor: "#2563eb", neuColor: "#64748b", posColor: "#dc2626"
            },
            seriesMeta: [
                { key: "s1", label: "Daily",            color: "#16a34a" },
                { key: "s2", label: "30-Day Monthly",   color: "#0284c7" },
                { key: "s3", label: "Year-to-Date Avg", color: "#dc2626" }
            ]
        },
        amo: {
            title: "Atlantic Multidecadal Oscillation (Detrended)",
            subtitle: "Daily detrended North Atlantic (0°–70°N) SST anomaly index derived from NOAA OISST v2.1.",
            scale: AMO_SCALE,
            frequency: "daily",
            featuredIndex: 1,
            featuredTag: "PRIMARY",
            prob: {
                negThreshold: -0.2, posThreshold: 0.2,
                negLabel: "Cool AMO (≤ -0.2°C)", neuLabel: "Near-Neutral AMO", posLabel: "Warm AMO (≥ +0.2°C)",
                negColor: "#2563eb", neuColor: "#64748b", posColor: "#dc2626"
            },
            seriesMeta: [
                { key: "s1", label: "Daily",            color: "#16a34a" },
                { key: "s2", label: "30-Day Monthly",   color: "#0284c7" },
                { key: "s3", label: "Year-to-Date Avg", color: "#dc2626" }
            ]
        },
        aao: {
            title: "Antarctic Oscillation (AAO / SAM)",
            subtitle: "NOAA CPC Daily 700-hPa geopotential height Antarctic Oscillation / Southern Annular Mode index.",
            scale: AAO_SCALE,
            frequency: "daily",
            featuredIndex: 1,
            featuredTag: "PRIMARY",
            prob: {
                negThreshold: -1.0, posThreshold: 1.0,
                negLabel: "Negative SAM (≤ -1)", neuLabel: "Neutral SAM", posLabel: "Positive SAM (≥ +1)",
                negColor: "#dc2626", neuColor: "#64748b", posColor: "#2563eb"
            },
            seriesMeta: [
                { key: "s1", label: "Daily AAO",      color: "#16a34a" },
                { key: "s2", label: "30-Day Average", color: "#0284c7" },
                { key: "s3", label: "90-Day Average", color: "#dc2626" }
            ]
        }
    };

    const MODEL_NAMES = ["CFSv2", "ECMWF SEAS5", "NMME", "CanSIPS"];
    const MODEL_COLORS = {
        "CFSv2":       "#7f1d1d",
        "ECMWF SEAS5": "#2563eb",
        "NMME":        "#15803d",
        "CanSIPS":     "#7e22ce"
    };
    const MODEL_PLUME_RGBA = {
        "ECMWF SEAS5": "rgba(37, 99, 235, 0.20)",
        "NMME":        "rgba(21, 128, 61, 0.25)",
        "CanSIPS":     "rgba(126, 34, 206, 0.22)"
    };

    // State
    let currentPayload = null;
    let currentConfig = null;
    let activeRange = 30;
    let showPlumes = true;
    let visibleSeries = { s1: true, s2: true, s3: true };
    let visibleModels = { "CFSv2": true, "ECMWF SEAS5": true, "NMME": true, "CanSIPS": true };
    let historyChart = null;
    let forecastChart = null;
    let probChart = null;

    function classifyValue(val, scale) {
        if (val === null || val === undefined || Number.isNaN(val)) {
            return { label: "Unavailable", color: "#64748b", index: -1 };
        }
        const tiers = scale.tiers;
        for (let i = 0; i < tiers.length; i++) {
            const t = tiers[i];
            const aboveMin = t.min === undefined ? true : val >= t.min;
            const belowMax = t.max === undefined ? true : (i === 0 ? val <= t.max : val < t.max);
            if (aboveMin && belowMax) {
                return { label: t.label, color: t.color, index: i };
            }
        }
        const last = tiers.length - 1;
        return { label: tiers[last].label, color: tiers[last].color, index: last };
    }

    function buildGaugeSVG(value, scale, activeColor) {
        const tiers = scale.tiers;
        const cx = 120, cy = 110, rOuter = 92, rInner = 72;
        const startAngle = -Math.PI;
        const endAngle = 0;
        const totalSpan = endAngle - startAngle;
        const gap = 0.022;
        const segSpan = (totalSpan - gap * (tiers.length - 1)) / tiers.length;
        const polar = (r, angle) => [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];

        let arcs = "";
        tiers.forEach((tier, idx) => {
            const a0 = startAngle + idx * (segSpan + gap);
            const a1 = a0 + segSpan;
            const [x0, y0] = polar(rOuter, a0);
            const [x1, y1] = polar(rOuter, a1);
            const [x2, y2] = polar(rInner, a1);
            const [x3, y3] = polar(rInner, a0);
            const d = `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${rOuter} ${rOuter} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)} A ${rInner} ${rInner} 0 0 0 ${x3.toFixed(2)} ${y3.toFixed(2)} Z`;
            arcs += `<path d="${d}" fill="${tier.color}" />`;
        });

        const numeric = (value === null || value === undefined || Number.isNaN(value)) ? 0 : value;
        const clamped = Math.max(scale.min, Math.min(scale.max, numeric));
        const frac = (clamped - scale.min) / (scale.max - scale.min);
        const needleAngle = startAngle + frac * totalSpan;
        const [nx, ny] = polar(rInner - 4, needleAngle);

        const zeroFrac = (0 - scale.min) / (scale.max - scale.min);
        const zeroAngle = startAngle + Math.max(0, Math.min(1, zeroFrac)) * totalSpan;
        const [zx, zy] = polar(rInner - 14, zeroAngle);

        const minLabel = scale.min > 0 ? `+${scale.min}` : `${scale.min}`;
        const maxLabel = scale.max > 0 ? `+${scale.max}` : `${scale.max}`;

        return `
        <svg viewBox="0 0 240 124" role="img" aria-label="Gauge reading ${numeric}">
            <path d="M 32 110 A 88 88 0 0 1 208 110 Z" fill="#eef4fa" />
            ${arcs}
            <text x="58" y="104" font-size="11" fill="#1d3c5e" font-weight="700" text-anchor="middle">${minLabel}</text>
            <text x="${zx.toFixed(1)}" y="${(zy + 4).toFixed(1)}" font-size="11" fill="#1d3c5e" font-weight="700" text-anchor="middle">0</text>
            <text x="182" y="104" font-size="11" fill="#1d3c5e" font-weight="700" text-anchor="middle">${maxLabel}</text>
            <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(2)}" y2="${ny.toFixed(2)}" stroke="#162e49" stroke-width="3" stroke-linecap="round" />
            <circle cx="${nx.toFixed(2)}" cy="${ny.toFixed(2)}" r="3.5" fill="${activeColor}" />
            <circle cx="${cx}" cy="${cy}" r="6.5" fill="#162e49" stroke="${activeColor}" stroke-width="2" />
        </svg>`;
    }

    function formatValue(val, unit) {
        if (val === null || val === undefined || Number.isNaN(val)) return "N/A";
        const sign = val > 0 ? "+" : "";
        return `${sign}${val.toFixed(2)}${unit}`;
    }

    function renderCards(payload, cfg) {
        const cards = [
            document.getElementById("card-0"),
            document.getElementById("card-1"),
            document.getElementById("card-2")
        ];

        cfg.seriesMeta.forEach((meta, i) => {
            const isFeatured = i === cfg.featuredIndex;
            cards[i].classList.toggle("featured", isFeatured);

            const val = payload.latest[meta.key];
            const cls = classifyValue(val, cfg.scale);
            const segHtml = cfg.scale.tiers.map((t, idx) =>
                `<span class="scale-seg ${idx === cls.index ? "active" : ""}" style="background:${t.color};" title="${t.label}"></span>`
            ).join("");

            const scaleNote = (payload.variance_scale && isFeatured)
                ? ` • Var. Scale ×${payload.variance_scale.toFixed(2)}`
                : "";

            cards[i].innerHTML = `
                <div class="card-header-strip">
                    <div class="card-kicker">
                        <span class="kicker-dot" style="background:${meta.color};"></span>
                        <span>${meta.label}</span>
                    </div>
                    ${isFeatured ? `<span class="card-primary-tag">${cfg.featuredTag}</span>` : ""}
                </div>
                <div class="card-body">
                    <div class="card-value">${formatValue(val, cfg.scale.unit)}</div>
                    <div class="card-classification">
                        <span class="class-dot" style="background:${cls.color};"></span>
                        <span>${cls.label}</span>
                    </div>
                    <div class="scale-bar">${segHtml}</div>
                    <div class="gauge-svg-wrap">
                        ${buildGaugeSVG(val, cfg.scale, cls.color)}
                    </div>
                    <div class="card-footer-date">as of ${payload.as_of}${scaleNote}</div>
                </div>
            `;
        });
    }

    function renderControls(cfg) {
        const rangeBox = document.getElementById("range-pills");
        const toggleBox = document.getElementById("series-toggles");

        const rangeOptions = cfg.frequency === "daily"
            ? [{ n: 30, label: "30 Days" }, { n: 60, label: "60 Days" }, { n: 90, label: "90 Days" }, { n: 365, label: "1 Year" }]
            : [{ n: 12, label: "1 Year" }, { n: 36, label: "3 Years" }, { n: 60, label: "5 Years" }, { n: 120, label: "10 Years" }];

        if (!rangeOptions.some(o => o.n === activeRange)) {
            activeRange = rangeOptions[0].n;
        }

        rangeBox.innerHTML = rangeOptions.map(o =>
            `<button type="button" class="wx-btn ${o.n === activeRange ? "active" : ""}" data-range="${o.n}">${o.label}</button>`
        ).join("");

        rangeBox.querySelectorAll("button").forEach(btn => {
            btn.addEventListener("click", () => {
                activeRange = Number(btn.dataset.range);
                renderControls(cfg);
                renderHistoryChart(currentPayload, cfg);
            });
        });

        toggleBox.innerHTML = cfg.seriesMeta.map(m =>
            `<button type="button" class="wx-btn ${visibleSeries[m.key] ? "" : "off"}" data-series="${m.key}">
                <span class="swatch-line" style="background:${m.color};"></span>
                <span>${m.label}</span>
            </button>`
        ).join("");

        toggleBox.querySelectorAll("button").forEach(btn => {
            btn.addEventListener("click", () => {
                const k = btn.dataset.series;
                visibleSeries[k] = !visibleSeries[k];
                btn.classList.toggle("off", !visibleSeries[k]);
                renderHistoryChart(currentPayload, cfg);
            });
        });
    }

    function renderHistoryChart(payload, cfg) {
        const ctx = document.getElementById("index-history-chart");
        if (!ctx) return;

        const hist = payload.history || [];
        const sliced = hist.slice(-activeRange);
        const labels = sliced.map(r => r.date);

        const spanEl = document.getElementById("date-span-label");
        if (sliced.length) {
            spanEl.textContent = `${sliced[0].date} to ${sliced[sliced.length - 1].date}`;
        }

        const unitWord = cfg.frequency === "daily" ? `${activeRange} DAYS` : `${activeRange} MONTHS`;
        document.getElementById("history-chart-title").textContent = `${cfg.title.toUpperCase()} — LAST ${unitWord}`;
        document.getElementById("history-chart-caption").textContent =
            cfg.seriesMeta.filter(m => visibleSeries[m.key]).map(m => m.label).join(" • ");

        const datasets = cfg.seriesMeta
            .filter(m => visibleSeries[m.key])
            .map(m => ({
                label: m.label,
                data: sliced.map(r => r[m.key]),
                borderColor: m.color,
                backgroundColor: m.color,
                borderWidth: m.key === "s1" ? 1.8 : 2.6,
                pointRadius: sliced.length <= 45 ? 2.5 : 0,
                pointHoverRadius: 5,
                tension: 0.12,
                spanGaps: true
            }));

        if (historyChart) historyChart.destroy();
        historyChart = new Chart(ctx, {
            type: "line",
            data: { labels, datasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: "index", intersect: false },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (c) => `${c.dataset.label}: ${formatValue(c.parsed.y, cfg.scale.unit)}`
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: { maxTicksLimit: 10, color: "#1d3c5e" },
                        grid: { color: "rgba(42, 85, 132, 0.1)" }
                    },
                    y: {
                        ticks: { color: "#1d3c5e" },
                        grid: {
                            color: (c) => c.tick.value === 0 ? "rgba(22, 46, 73, 0.65)" : "rgba(42, 85, 132, 0.1)",
                            lineWidth: (c) => c.tick.value === 0 ? 1.8 : 1
                        }
                    }
                }
            }
        });
    }

    function getModelMembers(fc, modelName) {
        const p = (fc.plumes && fc.plumes[modelName]) || null;
        if (!p) return [];
        if (modelName === "CFSv2") {
            return [...(p.earliest_8 || []), ...(p.middle_8 || []), ...(p.latest_8 || [])];
        }
        return p.members || [];
    }

    function renderForecastSection(payload, cfg) {
        const fc = payload.forecasts || {
            analysis_months: [], analysis_values: [],
            months: [], models: {}, plumes: {}, note: ""
        };
        const toggleBox = document.getElementById("forecast-toggles");

        toggleBox.innerHTML = MODEL_NAMES.map(name => {
            const hasData = Array.isArray(fc.models[name]) && fc.models[name].some(v => v !== null);
            const active = visibleModels[name] && hasData;
            const membersCount = getModelMembers(fc, name).length;
            const countTag = hasData && membersCount > 0 ? ` (${membersCount})` : (!hasData ? " (N/A)" : "");
            return `<button type="button" class="wx-btn ${active ? "active" : "off"}" data-model="${name}" ${hasData ? "" : "disabled"}>
                <span class="swatch-line" style="background:${MODEL_COLORS[name]};"></span>
                <span>${name}${countTag}</span>
            </button>`;
        }).join("");

        toggleBox.querySelectorAll("button").forEach(btn => {
            btn.addEventListener("click", () => {
                const name = btn.dataset.model;
                visibleModels[name] = !visibleModels[name];
                renderForecastSection(payload, cfg);
                renderProbabilityChart(payload, cfg);
            });
        });

        const analysisMonths = fc.analysis_months || [];
        const analysisValues = fc.analysis_values || [];
        const fcMonths = fc.months || [];
        const allLabels = [...analysisMonths, ...fcMonths];
        const padBefore = analysisMonths.length;
        const lastObsVal = analysisValues.length ? analysisValues[analysisValues.length - 1] : null;

        // Build padded array that anchors forecast lines cleanly to the last observed month
        const padForecast = (vals) => {
            if (!padBefore) return vals;
            const prefix = new Array(Math.max(0, padBefore - 1)).fill(null);
            return [...prefix, lastObsVal, ...vals];
        };

        const datasets = [];

        // 1. Past Monthly Analyses
        if (analysisValues.length) {
            datasets.push({
                label: "Observed Monthly Mean",
                data: [...analysisValues, ...new Array(fcMonths.length).fill(null)],
                borderColor: "#111827",
                backgroundColor: "#111827",
                borderWidth: 3.2,
                pointRadius: 4,
                tension: 0.1,
                order: 1
            });
        }

        // 2. Plumes + Means for each active model
        MODEL_NAMES.forEach(name => {
            if (!visibleModels[name]) return;
            const meanVals = fc.models[name];
            if (!Array.isArray(meanVals) || !meanVals.some(v => v !== null)) return;

            const plumeObj = fc.plumes ? fc.plumes[name] : null;

            if (showPlumes && plumeObj) {
                if (name === "CFSv2") {
                    const groups = [
                        { runs: plumeObj.earliest_8 || [], color: "rgba(217, 119, 6, 0.48)",  width: 1.15 },
                        { runs: plumeObj.middle_8   || [], color: "rgba(251, 146, 60, 0.36)", width: 1.05 },
                        { runs: plumeObj.latest_8   || [], color: "rgba(220, 38, 38, 0.62)",  width: 1.4  }
                    ];
                    groups.forEach(g => {
                        g.runs.forEach(runVals => {
                            datasets.push({
                                label: "_plume_cfs",
                                data: padForecast(runVals),
                                borderColor: g.color,
                                borderWidth: g.width,
                                pointRadius: 0,
                                tension: 0.15,
                                spanGaps: true,
                                order: 10
                            });
                        });
                    });
                } else {
                    const members = plumeObj.members || [];
                    const rgba = MODEL_PLUME_RGBA[name] || "rgba(42, 85, 132, 0.22)";
                    members.forEach(memberVals => {
                        datasets.push({
                            label: `_plume_${name}`,
                            data: padForecast(memberVals),
                            borderColor: rgba,
                            borderWidth: 1.0,
                            pointRadius: 0,
                            tension: 0.15,
                            spanGaps: true,
                            order: 10
                        });
                    });
                }
            }

            // Ensemble Mean line
            datasets.push({
                label: name === "CFSv2" ? "CFSv2 (24-Run Mean)" : `${name} Mean`,
                data: padForecast(meanVals),
                borderColor: MODEL_COLORS[name],
                backgroundColor: MODEL_COLORS[name],
                borderWidth: 3.0,
                pointRadius: 3.5,
                tension: 0.15,
                spanGaps: true,
                order: 2
            });
        });

        const ctx = document.getElementById("index-forecast-chart");
        if (forecastChart) forecastChart.destroy();
        forecastChart = new Chart(ctx, {
            type: "line",
            data: { labels: allLabels, datasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: "index", intersect: false },
                plugins: {
                    legend: {
                        display: true,
                        position: "top",
                        labels: {
                            filter: (item) => !item.text.startsWith("_plume_")
                        }
                    },
                    tooltip: {
                        filter: (item) => !item.dataset.label.startsWith("_plume_"),
                        callbacks: {
                            label: (c) => `${c.dataset.label}: ${formatValue(c.parsed.y, cfg.scale.unit)}`
                        }
                    }
                },
                scales: {
                    x: { ticks: { color: "#1d3c5e" }, grid: { color: "rgba(42, 85, 132, 0.1)" } },
                    y: {
                        ticks: { color: "#1d3c5e" },
                        grid: {
                            color: (c) => c.tick.value === 0 ? "rgba(22, 46, 73, 0.65)" : "rgba(42, 85, 132, 0.1)",
                            lineWidth: (c) => c.tick.value === 0 ? 1.8 : 1
                        }
                    }
                }
            }
        });

        // Monthly Mean Anomalies Table
        const thead = document.querySelector("#forecast-table thead");
        const tbody = document.querySelector("#forecast-table tbody");
        thead.innerHTML = `<tr><th>Model</th>${fcMonths.map(m => `<th>${m}</th>`).join("")}</tr>`;
        tbody.innerHTML = MODEL_NAMES.map(name => {
            const vals = fc.models[name] || fcMonths.map(() => null);
            const cells = fcMonths.map((_, idx) => {
                const v = vals[idx];
                const cls = classifyValue(v, cfg.scale);
                const bg = v !== null && v !== undefined ? `${cls.color}26` : "transparent";
                return `<td style="background:${bg}; font-weight:700;">${formatValue(v, cfg.scale.unit)}</td>`;
            }).join("");
            return `<tr><td>${name}</td>${cells}</tr>`;
        }).join("");

        document.getElementById("forecast-note").textContent = fc.note || "";
    }

    function renderProbabilityChart(payload, cfg) {
        const fc = payload.forecasts || { months: [], models: {}, plumes: {} };
        const months = fc.months || [];
        const pCfg = cfg.prob;

        const negPcts = [];
        const neuPcts = [];
        const posPcts = [];
        let totalActiveModels = 0;

        months.forEach((_, mIdx) => {
            let negSum = 0, neuSum = 0, posSum = 0, modelCount = 0;

            MODEL_NAMES.forEach(name => {
                if (!visibleModels[name]) return;
                let members = getModelMembers(fc, name);
                let vals = [];

                if (members.length > 0) {
                    vals = members.map(arr => arr[mIdx]).filter(v => v !== null && v !== undefined && !Number.isNaN(v));
                } else if (Array.isArray(fc.models[name]) && fc.models[name][mIdx] !== null && fc.models[name][mIdx] !== undefined) {
                    vals = [fc.models[name][mIdx]];
                }

                if (vals.length > 0) {
                    const nNeg = vals.filter(v => v <= pCfg.negThreshold).length;
                    const nPos = vals.filter(v => v >= pCfg.posThreshold).length;
                    const nNeu = vals.length - nNeg - nPos;
                    negSum += (nNeg / vals.length) * 100;
                    neuSum += (nNeu / vals.length) * 100;
                    posSum += (nPos / vals.length) * 100;
                    modelCount++;
                }
            });

            if (modelCount > 0) {
                totalActiveModels = Math.max(totalActiveModels, modelCount);
                negPcts.push(Number((negSum / modelCount).toFixed(1)));
                neuPcts.push(Number((neuSum / modelCount).toFixed(1)));
                posPcts.push(Number((posSum / modelCount).toFixed(1)));
            } else {
                negPcts.push(0);
                neuPcts.push(0);
                posPcts.push(0);
            }
        });

        document.getElementById("prob-chart-title").textContent = `${cfg.title.toUpperCase()} — PHASE PROBABILITIES (%)`;
        document.getElementById("prob-chart-caption").textContent =
            totalActiveModels > 0
                ? `Equal-weighted across ${totalActiveModels} active model plume(s)`
                : "No active plume data available for probability calculation";

        const ctx = document.getElementById("index-prob-chart");
        if (probChart) probChart.destroy();
        probChart = new Chart(ctx, {
            type: "bar",
            data: {
                labels: months,
                datasets: [
                    { label: pCfg.negLabel, data: negPcts, backgroundColor: pCfg.negColor, borderWidth: 1, borderColor: "#162e49" },
                    { label: pCfg.neuLabel, data: neuPcts, backgroundColor: pCfg.neuColor, borderWidth: 1, borderColor: "#162e49" },
                    { label: pCfg.posLabel, data: posPcts, backgroundColor: pCfg.posColor, borderWidth: 1, borderColor: "#162e49" }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: "top" },
                    tooltip: {
                        callbacks: {
                            label: (c) => `${c.dataset.label}: ${c.parsed.y.toFixed(1)}%`
                        }
                    }
                },
                scales: {
                    x: { ticks: { color: "#1d3c5e" }, grid: { display: false } },
                    y: {
                        min: 0,
                        max: 100,
                        ticks: { color: "#1d3c5e", callback: (v) => `${v}%` },
                        grid: { color: "rgba(42, 85, 132, 0.12)" }
                    }
                }
            }
        });
    }

    function setStatus(msg, isError = false) {
        const el = document.getElementById("indices-status");
        if (!msg) {
            el.classList.add("hidden");
            return;
        }
        el.textContent = msg;
        el.classList.toggle("error", isError);
        el.classList.remove("hidden");
    }

    async function loadIndex(indexId) {
        const cfg = INDEX_CONFIGS[indexId];
        if (!cfg) return;
        currentConfig = cfg;

        document.getElementById("index-title").textContent = cfg.title;
        document.getElementById("index-subtitle").textContent = cfg.subtitle;
        setStatus(`Loading ${cfg.title} analyses & 4-model seasonal plumes...`);

        try {
            const res = await fetch(`${API_BASE}/api/index/${indexId}`, {
                headers: {
                    "ngrok-skip-browser-warning": "true",
                    "Accept": "application/json"
                }
            });
            if (!res.ok) throw new Error(`HTTP ${res.status} (${res.statusText})`);
            const data = await res.json();
            if (data.error) throw new Error(data.error);

            currentPayload = data;
            visibleSeries = { s1: true, s2: true, s3: true };
            activeRange = cfg.frequency === "daily" ? 30 : 36;

            document.getElementById("meta-updated").textContent = `Latest: ${data.as_of}`;
            document.getElementById("meta-source").textContent = `Source: ${data.source}`;
            document.getElementById("indices-dashboard").classList.remove("hidden");

            renderCards(data, cfg);
            renderControls(cfg);
            renderHistoryChart(data, cfg);
            renderForecastSection(data, cfg);
            renderProbabilityChart(data, cfg);
            setStatus("");
        } catch (err) {
            setStatus(`Could not load ${cfg.title} from ${API_BASE}: ${err.message}`, true);
        }
    }

    selectEl.addEventListener("change", (e) => {
        if (e.target.value) loadIndex(e.target.value);
    });

    const plumeBtn = document.getElementById("toggle-plumes-btn");
    if (plumeBtn) {
        plumeBtn.addEventListener("click", () => {
            showPlumes = !showPlumes;
            plumeBtn.classList.toggle("active", showPlumes);
            plumeBtn.textContent = showPlumes ? "Hide Member Plumes" : "Show Member Plumes";
            if (currentPayload && currentConfig) {
                renderForecastSection(currentPayload, currentConfig);
            }
        });
    }
})();