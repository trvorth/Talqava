// Copied from apps/sheets/charts.js by scripts/build-apps.ts. Change it there.
// Talqava Sheets: charts, drawn as SVG from the cells they cover (the sheet engine's chartData).
"use strict";

const SERIES_COLORS = ["#1c7ed6", "#e8590c", "#2f9e44", "#6741d9", "#f0b400", "#0ca678", "#d6336c", "#495057"];
const CHART_WORDS = { column: "Column", bar: "Bar", line: "Line", area: "Area", pie: "Pie", scatter: "Scatter" };

/** A rounded scale for an axis: about five steps from below the lowest to above the highest. */
function niceScale(lo, hi) {
  if (lo === hi) (lo = Math.min(0, lo)), (hi = hi === 0 ? 1 : Math.max(0, hi));
  const span = hi - lo;
  const raw = span / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= 6) ?? 10 * mag;
  const low = Math.floor(lo / step) * step;
  const high = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = low; v <= high + step / 2; v += step) ticks.push(Math.round(v * 1e9) / 1e9);
  return { low, high, ticks };
}
const short = (v, format) => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${E.show(v / 1e9, "number.1").replace(/\.0$/, "")}B`;
  if (a >= 1e6) return `${E.show(v / 1e6, "number.1").replace(/\.0$/, "")}M`;
  if (a >= 1e4) return `${E.show(v / 1e3, "number.0")}K`;
  return E.show(v, /^percent/.test(format) ? "percent" : /^money/.test(format) ? format.replace(/\.\d/, ".0") : "number");
};
const clip = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The chart as SVG text, and a sentence that says what it shows for people who cannot see it. */
function chartSvg(chart, data, width = 480, height = 280) {
  const { labels, series } = data;
  const words = series.length ? `${CHART_WORDS[chart.type] ?? "Column"} chart of ${series.map((s) => s.name || "values").join(", ")} for ${labels.length} ${labels.length === 1 ? "point" : "points"}${labels.length ? `, from ${labels[0]} to ${labels[labels.length - 1]}` : ""}.` : "There are no numbers in this chart's cells yet.";
  if (!series.length) return { svg: `<svg viewBox="0 0 ${width} ${height}" class="chartsvg"><text x="${width / 2}" y="${height / 2}" text-anchor="middle" class="chartmuted">No numbers in ${esc(E.rangeName(chart.range))} yet</text></svg>`, words };
  const fmt = series[0].format || "number";
  const legend = series.length > 1 || chart.type === "pie";
  const top = chart.title ? 30 : 12;
  const bottom = legend ? 46 : 28;
  let body = "";

  if (chart.type === "pie") {
    const s = series[0];
    const vals = s.values.map((v) => Math.max(0, v ?? 0));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const r = Math.min(width, height - top - bottom) / 2 - 4;
    const cx = width / 2;
    const cy = top + r + 2;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2;
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const [x0, y0, x1, y1] = [cx + r * Math.cos(a0), cy + r * Math.sin(a0), cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
      const color = SERIES_COLORS[i % SERIES_COLORS.length];
      const tip = `${labels[i]}: ${E.show(v, fmt)} (${Math.round((v / total) * 100)}%)`;
      body += vals.length === 1 || v === total ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"><title>${esc(tip)}</title></circle>` : v > 0 ? `<path d="M${cx},${cy} L${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${big} 1 ${x1.toFixed(2)},${y1.toFixed(2)} Z" fill="${color}" stroke="var(--panel,#fff)" stroke-width="1"><title>${esc(tip)}</title></path>` : "";
      if (v / total >= 0.06) {
        const mid = (a0 + a1) / 2;
        body += `<text x="${(cx + r * 0.62 * Math.cos(mid)).toFixed(1)}" y="${(cy + r * 0.62 * Math.sin(mid) + 4).toFixed(1)}" text-anchor="middle" class="chartpct">${Math.round((v / total) * 100)}%</text>`;
      }
      a0 = a1;
    });
    const items = labels.map((l, i) => [l, SERIES_COLORS[i % SERIES_COLORS.length]]);
    return { svg: frame(width, height, chart.title, body + legendSvg(items, width, height)), words };
  }

  const left = 52;
  const right = 14;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const all = series.flatMap((s) => s.values).filter((v) => v !== null);
  const stacked = false;
  const lo = Math.min(0, ...all);
  const hi = Math.max(...all, stacked ? 0 : lo);
  const scale = niceScale(chart.type === "line" || chart.type === "scatter" ? Math.min(...all) >= 0 && Math.min(...all) < hi * 0.6 ? 0 : Math.min(...all) : lo, hi);
  const sy = (v) => top + plotH - ((v - scale.low) / (scale.high - scale.low || 1)) * plotH;
  const horizontal = chart.type === "bar";
  const n = labels.length;

  if (horizontal) {
    const sx = (v) => left + ((v - scale.low) / (scale.high - scale.low || 1)) * plotW;
    for (const t of scale.ticks) body += `<line x1="${sx(t)}" x2="${sx(t)}" y1="${top}" y2="${top + plotH}" class="chartgrid"/><text x="${sx(t)}" y="${top + plotH + 14}" text-anchor="middle" class="chartaxis">${esc(short(t, fmt))}</text>`;
    const band = plotH / n;
    const bh = Math.max(2, (band * 0.7) / series.length);
    labels.forEach((l, i) => {
      body += `<text x="${left - 6}" y="${top + band * i + band / 2 + 4}" text-anchor="end" class="chartaxis">${esc(clip(l, 8))}</text>`;
      series.forEach((s, k) => {
        const v = s.values[i];
        if (v === null) return;
        const x0 = sx(Math.max(scale.low, 0));
        const x1 = sx(v);
        body += `<rect x="${Math.min(x0, x1).toFixed(1)}" y="${(top + band * i + band * 0.15 + bh * k).toFixed(1)}" width="${Math.max(1, Math.abs(x1 - x0)).toFixed(1)}" height="${bh.toFixed(1)}" fill="${SERIES_COLORS[k % SERIES_COLORS.length]}"><title>${esc(`${s.name ? `${s.name}, ` : ""}${l}: ${E.show(v, s.format || fmt)}`)}</title></rect>`;
      });
    });
  } else {
    for (const t of scale.ticks) body += `<line x1="${left}" x2="${left + plotW}" y1="${sy(t).toFixed(1)}" y2="${sy(t).toFixed(1)}" class="chartgrid${t === 0 ? " zero" : ""}"/><text x="${left - 6}" y="${(sy(t) + 4).toFixed(1)}" text-anchor="end" class="chartaxis">${esc(short(t, fmt))}</text>`;
    const band = plotW / n;
    const every = Math.max(1, Math.ceil(n / Math.floor(plotW / 54)));
    labels.forEach((l, i) => i % every === 0 && (body += `<text x="${(left + band * i + band / 2).toFixed(1)}" y="${top + plotH + 14}" text-anchor="middle" class="chartaxis">${esc(clip(l, 9))}</text>`));
    if (chart.type === "column") {
      const bw = Math.max(2, (band * 0.72) / series.length);
      series.forEach((s, k) =>
        s.values.forEach((v, i) => {
          if (v === null) return;
          const y0 = sy(Math.max(scale.low, 0));
          const y1 = sy(v);
          body += `<rect x="${(left + band * i + band * 0.14 + bw * k).toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(y1 - y0)).toFixed(1)}" fill="${SERIES_COLORS[k % SERIES_COLORS.length]}" rx="1"><title>${esc(`${s.name ? `${s.name}, ` : ""}${labels[i]}: ${E.show(v, s.format || fmt)}`)}</title></rect>`;
        }),
      );
    } else {
      series.forEach((s, k) => {
        const color = SERIES_COLORS[k % SERIES_COLORS.length];
        const pts = s.values.map((v, i) => (v === null ? null : [left + band * i + band / 2, sy(v)]));
        const runs = [];
        let run = [];
        for (const p of pts) p ? run.push(p) : run.length && (runs.push(run), (run = []));
        if (run.length) runs.push(run);
        for (const r of runs) {
          const line = r.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
          if (chart.type === "area") body += `<polygon points="${r[0][0].toFixed(1)},${sy(Math.max(scale.low, 0)).toFixed(1)} ${line} ${r[r.length - 1][0].toFixed(1)},${sy(Math.max(scale.low, 0)).toFixed(1)}" fill="${color}" fill-opacity="0.22"/>`;
          if (chart.type !== "scatter") body += `<polyline points="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`;
        }
        pts.forEach((p, i) => p && (chart.type === "scatter" || n <= 24) && (body += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${chart.type === "scatter" ? 4 : 2.6}" fill="${color}"><title>${esc(`${s.name ? `${s.name}, ` : ""}${labels[i]}: ${E.show(s.values[i], s.format || fmt)}`)}</title></circle>`));
      });
    }
  }
  const items = legend ? series.map((s, k) => [s.name || `Series ${k + 1}`, SERIES_COLORS[k % SERIES_COLORS.length]]) : [];
  return { svg: frame(width, height, chart.title, body + legendSvg(items, width, height)), words };
}
function frame(w, ht, title, body) {
  return `<svg viewBox="0 0 ${w} ${ht}" class="chartsvg" xmlns="http://www.w3.org/2000/svg">${title ? `<text x="${w / 2}" y="18" text-anchor="middle" class="charttitle">${esc(clip(title, 60))}</text>` : ""}${body}</svg>`;
}
function legendSvg(items, w, ht) {
  if (!items.length) return "";
  const widths = items.map(([name]) => 18 + Math.min(18, name.length) * 6.4);
  const total = widths.reduce((a, b) => a + b, 0);
  let x = Math.max(4, (w - total) / 2);
  let out = "";
  items.slice(0, 12).forEach(([name, color], i) => {
    out += `<rect x="${x.toFixed(1)}" y="${ht - 18}" width="10" height="10" rx="2" fill="${color}"/><text x="${(x + 14).toFixed(1)}" y="${ht - 9}" class="chartaxis">${esc(clip(name, 18))}</text>`;
    x += widths[i];
  });
  return out;
}
