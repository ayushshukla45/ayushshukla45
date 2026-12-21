import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PIXEL_FONT_5X7,
  escapeXml,
  extractPortraitGrid,
  initFontSystem,
  loadGitHubData,
  loadPixelPortrait40,
  renderAnimatedGif,
  renderIcon,
  validateSvg,
  wrapText,
} from "./lib.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(__dirname, "config.json");
const DATA_PATH = path.join(__dirname, "data", "github.json");
const CARDS_DIR = path.join(__dirname, "cards");
const PREVIEW_PATH = path.join(__dirname, "preview.html");
const README_PATH = path.join(ROOT, "README.md");

const CYCLE = 12.0;

function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Compute element visibility/progress in [0..1] for GIF frame time t in [0..12s].
 * 0..2s build, 2..10s hold, 10..12s clear.
 */
function frameProgress(t, startFrac, spanFrac = 0.25) {
  if (t === null) return 1;
  if (t <= 2.0) {
    const p = t / 2.0;
    return clamp((p - startFrac) / spanFrac);
  }
  if (t <= 10.0) return 1;
  const c = (t - 10.0) / 2.0;
  return clamp(1 - (c - startFrac * 0.7) / Math.max(0.18, spanFrac));
}

function cardWrapper(width, height, pal, fontCss, extraCss, body, title) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">` +
    `<title>${escapeXml(title)}</title>` +
    `<style><![CDATA[${fontCss}` +
    `text{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:500;}` +
    `@keyframes sqPop{0%,100%{opacity:0.12;}16%,83.3%{opacity:1;}96%{opacity:0.12;}}` +
    `@keyframes sqFlip{0%,100%{opacity:0.15;transform:scaleX(0.1);}16%,83.3%{opacity:1;transform:scaleX(1);}96%{opacity:0.15;transform:scaleX(0.1);}}` +
    `@keyframes sqDrop{0%,100%{opacity:0.12;transform:translateY(-14px);}16%,83.3%{opacity:1;transform:translateY(0);}96%{opacity:0.12;transform:translateY(-14px);}}` +
    `@media (prefers-reduced-motion:reduce){.anim,.flip,.drop{animation:none!important;opacity:1!important;transform:none!important;}}` +
    `${extraCss}]]></style>` +
    `<rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="14" fill="${pal.card}" stroke="${pal.border}" stroke-width="1.5"/>` +
    `${body}</svg>`
  );
}

function cardHeaderBar(width, pal, title, subtitle, sample = false) {
  let out =
    `<rect x="26" y="19" width="12" height="12" rx="2.5" fill="${pal.accent}"/>` +
    `<text x="48" y="30" font-size="16.5" font-weight="700" fill="${pal.text}">${escapeXml(title)}</text>` +
    `<text x="${48 + title.length * 11 + 14}" y="30" font-size="14" font-weight="500" fill="${pal.secondary}">${escapeXml(subtitle)}</text>`;
  if (sample) {
    const bw = 104;
    const bx = width - 26 - bw;
    out +=
      `<rect x="${bx}" y="14" width="${bw}" height="24" rx="6" fill="${pal.tile}" stroke="${pal.border}" stroke-width="1"/>` +
      `<text x="${bx + bw / 2}" y="30" font-size="12" font-weight="700" text-anchor="middle" fill="${pal.bodyMuted}">Sample data</text>`;
  }
  out += `<line x1="26" y1="52" x2="${width - 26}" y2="52" stroke="${pal.border}" stroke-width="1"/>`;
  return out;
}

/**
 * 1. Header Card (1280 x 420)
 */
function buildHeaderCard(config, portraits, mode, t = null) {
  const W = 1280, H = 420;
  const pal = config.palette[mode];
  const shades = pal.portraitShades;
  const portrait = portraits[mode];
  let body = "";

  // Left 40x40 portrait tray
  body += `<rect x="34" y="34" width="352" height="352" rx="12" fill="${pal.tile}" stroke="${pal.border}" stroke-width="1"/>`;
  const pCell = 7.0, pGap = 1.35, pStartX = 44, pStartY = 44;
  for (let y = 0; y < portrait.size; y++) {
    for (let x = 0; x < portrait.size; x++) {
      const idx = y * portrait.size + x;
      const rawVal = portrait.cells[idx];
      let fill = pal.empty;
      let op = 1;
      if (rawVal !== null) {
        const shade = typeof rawVal === "string"
          ? rawVal
          : shades[Math.min(6, Math.floor((mode === "dark" ? Math.pow(rawVal, 0.92) : Math.pow(1 - rawVal, 0.92)) * 6.99))];
        if (t === null) {
          fill = shade;
        } else {
          const wave = (x + y) / 78;
          const prog = frameProgress(t, wave * 0.65, 0.25);
          fill = prog > 0.2 ? shade : pal.empty;
          op = prog > 0.2 ? 0.35 + 0.65 * prog : 1;
        }
      }
      const px = (pStartX + x * (pCell + pGap)).toFixed(1);
      const py = (pStartY + y * (pCell + pGap)).toFixed(1);
      const cls = t === null && rawVal !== null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear ${(((x + y) / 78) * 1.4).toFixed(2)}s both infinite"` : "";
      const opAttr = op < 1 ? ` opacity="${op.toFixed(2)}"` : "";
      body += `<rect x="${px}" y="${py}" width="${pCell}" height="${pCell}" rx="1.6" fill="${fill}"${opAttr}${cls}/>`;
    }
  }

  // Right 31x9 contribution-square matrix spelling AYUSH
  const cols = 31, rows = 9;
  const nCell = 21.0, nGap = 4.8, nStartX = 424, nStartY = 40;
  const name = config.header.name.toUpperCase().slice(0, 8);
  const letterCols = name.length * 5 + (name.length - 1);
  const colOff = Math.max(0, Math.floor((cols - letterCols) / 2));
  const rowOff = 1;

  const isLetter = new Uint8Array(cols * rows);
  for (let li = 0; li < name.length; li++) {
    const bmp = PIXEL_FONT_5X7[name[li]];
    if (!bmp) continue;
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (bmp[r][c] === "1") {
          const gc = colOff + li * 6 + c;
          const gr = rowOff + r;
          if (gc < cols && gr < rows) isLetter[gr * cols + gc] = 1;
        }
      }
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const lit = isLetter[r * cols + c] === 1;
      const hash = ((c * 17 + r * 31 + 7) % 13);
      const noiseShade = hash < 2 ? pal.squares[2] : hash < 5 ? pal.squares[1] : pal.empty;

      let fill = lit ? pal.accent : pal.empty;
      let cls = "";
      if (t === null) {
        if (lit) {
          const delay = (0.15 + (c / cols) * 1.35).toFixed(2);
          cls = ` class="anim" style="animation:sqPop ${CYCLE}s linear ${delay}s both infinite"`;
        }
      } else {
        const colFrac = c / (cols - 1);
        if (t <= 2.0) {
          const sweepCol = (t / 1.55) * (cols + 3);
          const highlightBand = t >= 1.45 ? ((t - 1.45) / 0.55) * (cols + 6) - 3 : -99;
          if (c > sweepCol) {
            fill = noiseShade;
          } else if (lit) {
            fill = Math.abs(c - highlightBand) < 2.2 ? pal.highlight : pal.accent;
          } else {
            fill = pal.empty;
          }
        } else if (t <= 10.0) {
          fill = lit ? pal.accent : pal.empty;
        } else {
          const clearCol = ((t - 10.0) / 1.8) * (cols + 2);
          if (c < clearCol) {
            fill = noiseShade;
          } else {
            fill = lit ? pal.accent : pal.empty;
          }
        }
      }

      const px = (nStartX + c * (nCell + nGap)).toFixed(1);
      const py = (nStartY + r * (nCell + nGap)).toFixed(1);
      body += `<rect x="${px}" y="${py}" width="${nCell}" height="${nCell}" rx="4" fill="${fill}"${cls}/>`;
    }
  }

  // Role and location
  body += `<text x="424" y="320" font-size="20" font-weight="700" fill="${pal.text}">${escapeXml(config.header.role)}</text>`;
  body += `<rect x="424" y="344" width="10" height="10" rx="2.2" fill="${pal.accent}"/>`;
  body += `<text x="444" y="354" font-size="16.5" font-weight="500" fill="${pal.secondary}">${escapeXml(config.header.location)}</text>`;

  const textChars = `${config.header.role}${config.header.location}`;
  return {
    width: W,
    height: H,
    title: `${config.header.name} GitHub profile header`,
    textChars,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, `${config.header.name} GitHub profile header`),
  };
}

/**
 * 2. About Card (1280 x 326) — Profile Milestone Timeline
 */
function buildAboutCard(config, mode, t = null) {
  const W = 1280, H = 326;
  const pal = config.palette[mode];
  const entries = config.about.entries;
  let body = cardHeaderBar(W, pal, config.about.title, config.about.subtitle);

  const lineX = 48;
  const firstY = 88;
  const stepY = 40;
  const lastY = firstY + (entries.length - 1) * stepY;

  const lineProg = frameProgress(t, 0, 0.75);
  const currentLastY = t === null ? lastY : firstY + (lastY - firstY) * lineProg;
  if (currentLastY > firstY) {
    body += `<line x1="${lineX}" y1="${firstY}" x2="${lineX}" y2="${currentLastY.toFixed(1)}" stroke="${pal.accent}" stroke-width="2.2" stroke-linecap="round"/>`;
  }

  let chars = `${config.about.title}${config.about.subtitle}`;
  entries.forEach((entry, i) => {
    const cy = firstY + i * stepY;
    const prog = frameProgress(t, i * 0.11, 0.28);
    const opAttr = prog < 1 ? ` opacity="${prog.toFixed(2)}"` : "";
    const cls = t === null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear ${(i * 0.22).toFixed(2)}s both infinite"` : "";

    chars += `${entry.marker}${entry.tag}${entry.text}${entry.date}`;
    const nodeFill = i === 0 ? pal.accent : pal.card;
    const tagW = Math.max(50, entry.tag.length * 8.2 + 16);

    body += `<g${opAttr}${cls}>`;
    if (i === 0) {
      body += `<circle cx="${lineX}" cy="${cy}" r="9" fill="${pal.accent}" opacity="0.22"/>`;
    }
    body += `<circle cx="${lineX}" cy="${cy}" r="5.2" fill="${nodeFill}" stroke="${pal.accent}" stroke-width="2"/>`;
    body += `<text x="72" y="${cy + 5}" font-size="14" font-weight="700" fill="${pal.accent}">${escapeXml(entry.marker)}</text>`;
    body += `<rect x="114" y="${cy - 11}" width="${tagW}" height="22" rx="5" fill="${pal.tile}" stroke="${pal.border}" stroke-width="1"/>`;
    body += `<text x="${114 + tagW / 2}" y="${cy + 4}" font-size="12" font-weight="700" text-anchor="middle" fill="${pal.highlight}">${escapeXml(entry.tag)}</text>`;
    body += `<text x="${130 + tagW}" y="${cy + 5}" font-size="14.5" font-weight="500" fill="${pal.text}">${escapeXml(entry.text)}</text>`;
    body += `<text x="${W - 34}" y="${cy + 5}" font-size="13.5" font-weight="500" text-anchor="end" fill="${pal.secondary}">${escapeXml(entry.date)}</text>`;
    body += `</g>`;
  });

  return {
    width: W,
    height: H,
    title: "About profile milestone timeline",
    textChars: chars,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, "About profile milestone timeline"),
  };
}

/**
 * 3. Stack Card (1280 x 356) — 2 x 8 tile grid
 */
function buildStackCard(config, mode, t = null) {
  const W = 1280, H = 356;
  const pal = config.palette[mode];
  const tools = config.stack.slice(0, 16);
  const subtitle = `ls ~/stack | wc -l  ${tools.length}`;
  let body = cardHeaderBar(W, pal, "stack", subtitle);

  const cols = 8, tileW = 138, tileH = 118, gapX = 15, gapY = 16, startX = 34, startY = 76;
  let chars = `stack${subtitle}`;

  tools.forEach((tool, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = startX + col * (tileW + gapX);
    const y = startY + row * (tileH + gapY);
    const prog = frameProgress(t, (i / tools.length) * 0.72, 0.24);
    chars += tool.name;

    const cx = x + tileW / 2;
    const sx = Math.max(0.05, prog);
    const txAttr = t !== null && prog < 0.99 ? ` transform="translate(${cx},0) scale(${sx.toFixed(3)},1) translate(${-cx},0)"` : "";
    const opAttr = prog < 1 ? ` opacity="${(0.15 + 0.85 * prog).toFixed(2)}"` : "";
    const cls = t === null ? ` class="flip" style="transform-box:fill-box;transform-origin:center;animation:sqFlip ${CYCLE}s linear ${(i * 0.1).toFixed(2)}s both infinite"` : "";

    body += `<g${txAttr}${opAttr}${cls}>`;
    body += `<rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="10" fill="${pal.tile}" stroke="${pal.border}" stroke-width="1"/>`;
    body += renderIcon(tool.icon, mode, cx - 19, y + 20, 38);
    body += `<text x="${cx}" y="${y + 93}" font-size="13.5" font-weight="700" text-anchor="middle" fill="${pal.text}">${escapeXml(tool.name)}</text>`;
    body += `</g>`;
  });

  return {
    width: W,
    height: H,
    title: "Tech stack",
    textChars: chars,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, "Tech stack"),
  };
}

/**
 * 4. Stats Card (630 x 340) — Half width log-scaled towers
 */
function buildStatsCard(config, data, mode, t = null) {
  const W = 630, H = 340;
  const pal = config.palette[mode];
  const subtitle = "github overview";
  let body = cardHeaderBar(W, pal, "stats", subtitle, data.sample);

  const metrics = [
    { label: "Contribs", value: data.stats.contributions ?? data.stats.commits },
    { label: "PRs", value: data.stats.prs },
    { label: "Issues", value: data.stats.issues },
    { label: "Stars", value: data.stats.stars },
    { label: "Repos", value: data.stats.repos },
  ];

  const baseY = 280;
  const blockW = 48, blockH = 14, gap = 3.5;
  const centers = [82, 198, 315, 432, 548];
  let chars = `stats${subtitle}${data.sample ? "Sample data" : ""}`;

  metrics.forEach((m, mi) => {
    const cx = centers[mi];
    const x = cx - blockW / 2;
    const count = m.value <= 0 ? 0 : Math.max(1, Math.min(10, Math.round((Math.log10(m.value + 1) / 3) * 10)));
    chars += `${m.label}${m.value}`;

    // Empty baseline anchor if value is 0
    if (count === 0) {
      body += `<rect x="${x}" y="${baseY - blockH}" width="${blockW}" height="${blockH}" rx="3" fill="${pal.empty}" stroke="${pal.border}" stroke-width="1"/>`;
    }

    for (let b = 0; b < count; b++) {
      const targetY = baseY - (b + 1) * blockH - b * gap;
      const shadeIdx = Math.min(4, 1 + Math.floor((b / Math.max(1, count - 1)) * 3.2));
      const fill = pal.squares[shadeIdx];
      const prog = frameProgress(t, mi * 0.1 + b * 0.05, 0.22);
      const dropY = t === null ? targetY : targetY - (1 - prog) * 42;
      const opAttr = prog < 1 ? ` opacity="${prog.toFixed(2)}"` : "";
      const cls = t === null ? ` class="drop" style="transform-box:fill-box;transform-origin:center;animation:sqDrop ${CYCLE}s linear ${(mi * 0.18 + b * 0.08).toFixed(2)}s both infinite"` : "";
      body += `<rect x="${x}" y="${dropY.toFixed(1)}" width="${blockW}" height="${blockH}" rx="3" fill="${fill}"${opAttr}${cls}/>`;
    }

    const topY = count === 0 ? baseY - blockH - 12 : baseY - count * blockH - (count - 1) * gap - 12;
    const numProg = frameProgress(t, mi * 0.1 + 0.25, 0.25);
    const numOp = numProg < 1 ? ` opacity="${numProg.toFixed(2)}"` : "";
    const numCls = t === null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear ${(mi * 0.18 + 0.35).toFixed(2)}s both infinite"` : "";
    body += `<text x="${cx}" y="${topY.toFixed(1)}" font-size="20" font-weight="700" text-anchor="middle" fill="${pal.text}"${numOp}${numCls}>${m.value}</text>`;
    body += `<text x="${cx}" y="309" font-size="14" font-weight="500" text-anchor="middle" fill="${pal.secondary}">${escapeXml(m.label)}</text>`;
  });

  return {
    width: W,
    height: H,
    title: "GitHub stats",
    textChars: chars,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, "GitHub stats"),
  };
}

/**
 * 5. Languages Card (630 x 340) — Half width 10x10 1% per square
 */
function buildLanguagesCard(config, data, mode, t = null) {
  const W = 630, H = 340;
  const pal = config.palette[mode];
  const subtitle = "10x10 · 1% per square";
  let body = cardHeaderBar(W, pal, "languages", subtitle, data.sample);

  const langColors =
    mode === "dark"
      ? ["#E1141A", "#FF5A5E", "#F59E0B", "#9A1218", "#D97780", "#5A0D12"]
      : ["#E1141A", "#9A0B10", "#D97706", "#F08A80", "#7A484C", "#4A070B"];

  const rawTop = data.languages.slice(0, 5);
  const usedPct = rawTop.reduce((s, l) => s + l.percent, 0);
  const items = [...rawTop];
  if (data.languages.length > 5 && 100 - usedPct >= 0.4) {
    items.push({ name: "Other", percent: Number((100 - usedPct).toFixed(2)) });
  }
  const totalPct = items.reduce((s, l) => s + l.percent, 0) || 100;
  const exact = items.map((l) => (l.percent / totalPct) * 100);
  const counts = exact.map((v) => Math.floor(v));
  let rem = 100 - counts.reduce((s, c) => s + c, 0);
  const order = exact.map((v, idx) => ({ idx, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < rem; k++) counts[order[k % order.length].idx] += 1;

  const gridColors = [];
  items.forEach((item, idx) => {
    for (let k = 0; k < counts[idx]; k++) gridColors.push(langColors[idx % langColors.length]);
  });
  while (gridColors.length < 100) gridColors.push(pal.empty);

  const cell = 20, gap = 3.2, startX = 34, startY = 78;
  for (let i = 0; i < 100; i++) {
    const gx = i % 10;
    const gy = Math.floor(i / 10);
    const x = (startX + gx * (cell + gap)).toFixed(1);
    const y = (startY + gy * (cell + gap)).toFixed(1);
    const prog = frameProgress(t, (i / 100) * 0.72, 0.22);
    const fill = prog > 0.25 ? gridColors[i] : pal.empty;
    const opAttr = prog > 0.25 && prog < 1 ? ` opacity="${(0.3 + 0.7 * prog).toFixed(2)}"` : "";
    const cls = t === null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear ${((i / 100) * 1.5).toFixed(2)}s both infinite"` : "";
    body += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3.5" fill="${fill}"${opAttr}${cls}/>`;
  }

  let chars = `languages${subtitle}${data.sample ? "Sample data" : ""}`;
  items.forEach((item, i) => {
    const ly = 96 + i * 37;
    const col = langColors[i % langColors.length];
    const pctStr = `${item.percent.toFixed(1)}%`;
    chars += `${item.name}${pctStr}`;
    body += `<rect x="294" y="${ly - 13}" width="15" height="15" rx="3.5" fill="${col}"/>`;
    body += `<text x="319" y="${ly}" font-size="15" font-weight="700" fill="${pal.text}">${escapeXml(item.name)}</text>`;
    body += `<text x="596" y="${ly}" font-size="14.5" font-weight="500" text-anchor="end" fill="${pal.bodyMuted}">${pctStr}</text>`;
  });

  return {
    width: W,
    height: H,
    title: "Most used languages",
    textChars: chars,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, "Most used languages"),
  };
}

/**
 * 6. Streak Card (1280 x 320)
 */
function buildStreakCard(config, data, mode, t = null) {
  const W = 1280, H = 320;
  const pal = config.palette[mode];
  const subtitle = "52-week contribution graph";
  let body = cardHeaderBar(W, pal, "streak", subtitle, data.sample);

  const weeks = data.streak.weeks.slice(-53);
  const longestStart = data.streak.longest.start;
  const longestEnd = data.streak.longest.end;

  const levelMap = {
    NONE: pal.empty,
    FIRST_QUARTILE: pal.squares[1],
    SECOND_QUARTILE: pal.squares[2],
    THIRD_QUARTILE: pal.squares[3],
    FOURTH_QUARTILE: pal.squares[3],
  };

  const cell = 13.6, gap = 3.0, startX = 34, startY = 82;
  const longestDays = [];
  weeks.forEach((week, wi) => {
    week.forEach((day, di) => {
      if (longestStart && longestEnd && day.date >= longestStart && day.date <= longestEnd && day.count > 0) {
        longestDays.push({ wi, di, date: day.date });
      }
    });
  });
  const longestOrder = new Map(longestDays.map((d, idx) => [`${d.wi}-${d.di}`, idx]));

  weeks.forEach((week, wi) => {
    week.forEach((day, di) => {
      const px = (startX + wi * (cell + gap)).toFixed(1);
      const py = (startY + di * (cell + gap)).toFixed(1);
      const baseFill = levelMap[day.level] ?? pal.empty;
      const lIdx = longestOrder.get(`${wi}-${di}`);
      const isLongest = lIdx !== undefined;

      let fill = baseFill;
      let cls = "";
      if (t === null) {
        if (isLongest) {
          fill = pal.highlight;
          const delay = (0.4 + (lIdx / Math.max(1, longestDays.length)) * 1.2).toFixed(2);
          cls = ` class="anim" style="animation:sqPop ${CYCLE}s linear ${delay}s both infinite"`;
        }
      } else {
        const wProg = frameProgress(t, (wi / Math.max(1, weeks.length - 1)) * 0.45, 0.25);
        fill = wProg > 0.2 ? baseFill : pal.empty;
        if (isLongest) {
          const sProg = frameProgress(t, 0.42 + (lIdx / Math.max(1, longestDays.length)) * 0.42, 0.16);
          if (sProg > 0.4) {
            fill = pal.highlight;
          }
        }
      }
      body += `<rect x="${px}" y="${py}" width="${cell}" height="${cell}" rx="2.6" fill="${fill}"${cls}/>`;
    });
  });

  // Legend below graph
  const legY = 232;
  body += `<text x="34" y="${legY + 11}" font-size="13" font-weight="500" fill="${pal.secondary}">Less</text>`;
  pal.squares.forEach((sq, i) => {
    body += `<rect x="${78 + i * 17}" y="${legY}" width="12.5" height="12.5" rx="2.4" fill="${sq}"/>`;
  });
  body += `<text x="170" y="${legY + 11}" font-size="13" font-weight="500" fill="${pal.secondary}">More</text>`;
  const rangeStr = `${data.streak.range.start} -> ${data.streak.range.end}`;
  body += `<text x="904" y="${legY + 11}" font-size="13" font-weight="500" text-anchor="end" fill="${pal.secondary}">${escapeXml(rangeStr)}</text>`;

  // Longest streak indicator badge (pure red fill, no white border)
  body += `<rect x="34" y="266" width="12" height="12" rx="2.4" fill="${pal.highlight}"/>`;
  body += `<text x="54" y="277" font-size="13" font-weight="500" fill="${pal.secondary}">Highlighted squares mark the longest streak</text>`;

  // Right stat boxes
  const fmtRange = (s, e) => (s && e ? `${s} .. ${e}` : "No active run");
  const boxes = [
    { label: "Total Contributions", value: `${data.streak.totalContributions}`, sub: rangeStr },
    { label: "Current Streak", value: `${data.streak.current.length} days`, sub: fmtRange(data.streak.current.start, data.streak.current.end) },
    { label: "Longest Streak", value: `${data.streak.longest.length} days`, sub: fmtRange(data.streak.longest.start, data.streak.longest.end) },
  ];
  let chars = `streak${subtitle}${data.sample ? "Sample data" : ""}LessMore${rangeStr}Highlighted squares mark the longest streak`;
  boxes.forEach((box, i) => {
    const bx = 924, by = 76 + i * 72, bw = 322, bh = 62;
    chars += `${box.label}${box.value}${box.sub}`;
    body += `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="10" fill="${pal.tile}" stroke="${pal.border}" stroke-width="1"/>`;
    body += `<text x="${bx + 16}" y="${by + 25}" font-size="13" font-weight="500" fill="${pal.bodyMuted}">${escapeXml(box.label)}</text>`;
    body += `<text x="${bx + 16}" y="${by + 48}" font-size="11.5" font-weight="500" fill="${pal.secondary}">${escapeXml(box.sub)}</text>`;
    body += `<text x="${bx + bw - 16}" y="${by + 40}" font-size="20" font-weight="700" text-anchor="end" fill="${i === 2 ? pal.highlight : pal.accent}">${escapeXml(box.value)}</text>`;
  });

  return {
    width: W,
    height: H,
    title: "Contribution streak",
    textChars: chars,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, "Contribution streak"),
  };
}

/**
 * 7a. Projects Heading Card (1280 x 64)
 */
function buildProjectsHeadingCard(config, mode, t = null) {
  const W = 1280, H = 64;
  const pal = config.palette[mode];
  const subtitle = `${config.projects.length} featured repositories`;
  let body =
    `<rect x="26" y="25" width="12" height="12" rx="2.5" fill="${pal.accent}"/>` +
    `<text x="48" y="36" font-size="16.5" font-weight="700" fill="${pal.text}">projects</text>` +
    `<text x="144" y="36" font-size="14" font-weight="500" fill="${pal.secondary}">${escapeXml(subtitle)}</text>`;
  for (let i = 0; i < 4; i++) {
    const prog = frameProgress(t, i * 0.15, 0.25);
    const fill = prog > 0.3 ? pal.squares[Math.min(4, i + 1)] : pal.empty;
    const cls = t === null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear ${(i * 0.25).toFixed(2)}s both infinite"` : "";
    body += `<rect x="${W - 104 + i * 20}" y="25" width="13" height="13" rx="3" fill="${fill}"${cls}/>`;
  }
  return {
    width: W,
    height: H,
    title: "Projects heading",
    textChars: `projects${subtitle}`,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, "Projects heading"),
  };
}

/**
 * 7b. Individual Project Card (630 x 218)
 */
function buildProjectCard(config, project, index, mode, t = null) {
  const W = 630, H = 218;
  const pal = config.palette[mode];
  const prog = frameProgress(t, index * 0.16, 0.32);
  const opAttr = prog < 1 ? ` opacity="${(0.2 + 0.8 * prog).toFixed(2)}"` : "";
  const cls = t === null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear ${(index * 0.25).toFixed(2)}s both infinite"` : "";

  const lines = wrapText(project.description, 68, 4);
  let body = `<g${opAttr}${cls}>`;
  body += `<rect x="26" y="24" width="11" height="11" rx="2.5" fill="${pal.accent}"/>`;
  body += `<text x="46" y="35" font-size="17.5" font-weight="700" fill="${pal.text}">${escapeXml(project.name)}</text>`;

  // Subtle decorative 2x2 squares + link arrow in top-right
  for (let sy = 0; sy < 2; sy++) {
    for (let sx = 0; sx < 2; sx++) {
      const sqFill = sx === 1 && sy === 0 ? pal.accent : pal.squares[1];
      body += `<rect x="${W - 70 + sx * 11}" y="${20 + sy * 11}" width="8" height="8" rx="2" fill="${sqFill}"/>`;
    }
  }
  body += `<text x="${W - 26}" y="35" font-size="17" font-weight="700" text-anchor="end" fill="${pal.secondary}">↗</text>`;

  lines.forEach((line, li) => {
    body += `<text x="26" y="${68 + li * 21}" font-size="13.8" font-weight="500" fill="${pal.bodyMuted}">${escapeXml(line)}</text>`;
  });

  // Language dot + tag pills
  body += `<circle cx="32" cy="180" r="5" fill="${project.languageColor}"/>`;
  body += `<text x="44" y="185" font-size="13.5" font-weight="700" fill="${pal.text}">${escapeXml(project.language)}</text>`;

  let px = 165;
  for (const tag of project.tags.slice(0, 4)) {
    const pw = Math.round(tag.length * 7.8 + 20);
    if (px + pw > W - 24) break;
    body += `<rect x="${px}" y="168" width="${pw}" height="25" rx="6" fill="${pal.tile}" stroke="${pal.border}" stroke-width="1"/>`;
    body += `<text x="${px + pw / 2}" y="185" font-size="12.5" font-weight="500" text-anchor="middle" fill="${pal.bodyMuted}">${escapeXml(tag)}</text>`;
    px += pw + 8;
  }
  body += `</g>`;

  const chars = `${project.name}↗${lines.join("")}${project.language}${project.tags.join("")}`;
  return {
    width: W,
    height: H,
    title: `${project.name} project card`,
    textChars: chars,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, `${project.name} project card`),
  };
}

/**
 * 8. Link Card (300 x 104)
 */
function buildLinkCard(config, link, index, mode, t = null) {
  const W = 300, H = 104;
  const pal = config.palette[mode];
  const prog = frameProgress(t, index * 0.16, 0.30);
  const opAttr = prog < 1 ? ` opacity="${(0.2 + 0.8 * prog).toFixed(2)}"` : "";
  const cls = t === null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear ${(index * 0.22).toFixed(2)}s both infinite"` : "";

  let body = `<g${opAttr}${cls}>`;
  body += `<rect x="18" y="22" width="60" height="60" rx="10" fill="${pal.tile}" stroke="${pal.border}" stroke-width="1"/>`;
  body += renderIcon(link.icon, mode, 33, 37, 30);
  body += `<text x="92" y="46" font-size="17" font-weight="700" fill="${pal.text}">${escapeXml(link.label)}</text>`;
  body += `<text x="92" y="69" font-size="13" font-weight="500" fill="${pal.bodyMuted}">${escapeXml(link.sublabel)}</text>`;
  for (let i = 0; i < 3; i++) {
    const sqFill = i === 2 ? pal.accent : pal.squares[i + 1];
    body += `<rect x="${W - 44 + i * 9}" y="18" width="6" height="6" rx="1.5" fill="${sqFill}"/>`;
  }
  body += `</g>`;

  return {
    width: W,
    height: H,
    title: `${link.label} link`,
    textChars: `${link.label}${link.sublabel}`,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, `${link.label} link`),
  };
}

/**
 * 9. Footer Card (1280 x 112)
 */
function buildFooterCard(config, mode, t = null) {
  const W = 1280, H = 112;
  const pal = config.palette[mode];
  const cmd = "git push origin main";
  const status = "Everything up-to-date";
  const count = 28;
  const cell = 18, gap = 5, startX = 330, startY = 47;

  let body = `<text x="34" y="61" font-size="15.5" font-weight="700" fill="${pal.accent}">$</text>`;
  body += `<text x="54" y="61" font-size="15.5" font-weight="700" fill="${pal.text}">${cmd}</text>`;

  for (let i = 0; i < count; i++) {
    const prog = frameProgress(t, (i / count) * 0.72, 0.18);
    const fill = prog > 0.35 ? (i >= count - 4 ? pal.highlight : pal.accent) : pal.empty;
    const cls = t === null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear ${((i / count) * 1.4).toFixed(2)}s both infinite"` : "";
    body += `<rect x="${startX + i * (cell + gap)}" y="${startY}" width="${cell}" height="${cell}" rx="4" fill="${fill}"${cls}/>`;
  }

  const doneProg = frameProgress(t, 0.74, 0.22);
  const doneOp = doneProg < 1 ? ` opacity="${(0.2 + 0.8 * doneProg).toFixed(2)}"` : "";
  const doneCls = t === null ? ` class="anim" style="animation:sqPop ${CYCLE}s linear 1.45s both infinite"` : "";
  body += `<text x="${W - 34}" y="61" font-size="15.5" font-weight="700" text-anchor="end" fill="${pal.highlight}"${doneOp}${doneCls}>${status}</text>`;

  return {
    width: W,
    height: H,
    title: "Footer git push progress",
    textChars: `$${cmd}${status}`,
    build: (fontCss) => cardWrapper(W, H, pal, fontCss, "", body, "Footer git push progress"),
  };
}

function pictureTag(id, alt, width) {
  return (
    `<picture>` +
    `<source media="(prefers-color-scheme: dark)" srcset="./profile/cards/${id}-dark.gif" />` +
    `<source media="(prefers-color-scheme: light)" srcset="./profile/cards/${id}-light.gif" />` +
    `<img alt="${escapeXml(alt)}" src="./profile/cards/${id}-dark.gif" width="${width}" />` +
    `</picture>`
  );
}

function buildReadme(config) {
  const name = config.header.name;
  const p = config.projects;
  const l = config.links;
  const linkedPic = (url, id, alt, width) => `<a href="${escapeXml(url)}">${pictureTag(id, alt, width)}</a>`;

  return [
    `<p align="center">${pictureTag("header", `${name} — ${config.header.role}`, "100%")}</p>`,
    `<p align="center">${pictureTag("about", `${name} profile milestone timeline`, "100%")}</p>`,
    `<p align="center">${pictureTag("stack", `${name} technical stack`, "100%")}</p>`,
    `<p align="center">${pictureTag("stats", `${config.username} GitHub statistics`, "49%")}${pictureTag("languages", `${config.username} programming languages`, "49%")}</p>`,
    `<p align="center">${pictureTag("streak", `${config.username} 52-week contribution streak`, "100%")}</p>`,
    `<p align="center">${pictureTag("projects-heading", "Featured projects heading", "100%")}</p>`,
    `<p align="center">${linkedPic(p[0].url, "project-1", `${p[0].name} — ${p[0].language}`, "49%")}${linkedPic(p[1].url, "project-2", `${p[1].name} — ${p[1].language}`, "49%")}</p>`,
    `<p align="center">${linkedPic(p[2].url, "project-3", `${p[2].name} — ${p[2].language}`, "49%")}${linkedPic(p[3].url, "project-4", `${p[3].name} — ${p[3].language}`, "49%")}</p>`,
    `<p align="center">${linkedPic(l[0].url, "links-1", `${l[0].label} (${l[0].sublabel})`, "23%")}${linkedPic(l[1].url, "links-2", `${l[1].label} (${l[1].sublabel})`, "23%")}${linkedPic(l[2].url, "links-3", `${l[2].label} (${l[2].sublabel})`, "23%")}${linkedPic(l[3].url, "links-4", `${l[3].label} (${l[3].sublabel})`, "23%")}</p>`,
    `<p align="center">${pictureTag("footer", "git push origin main — Everything up-to-date", "100%")}</p>`,
    "",
  ].join("\n\n");
}

function buildPreviewHtml(cardsMeta) {
  const row = (label, id, widthPct = "100%") =>
    `<div class="slot" style="width:${widthPct}">` +
    `<picture><img class="card-img" data-id="${id}" src="cards/${id}-dark.gif" alt="${escapeXml(label)}"/></picture>` +
    `</div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>ayushshukla45 — Square Profile Preview</title>
<style>
  body { margin: 0; font-family: ui-monospace, Menlo, monospace; background: #0d1117; color: #f0f6fc; transition: background .2s, color .2s; }
  body.light { background: #ffffff; color: #1f2328; }
  .bar { position: sticky; top: 0; z-index: 10; display: flex; gap: 12px; align-items: center; padding: 12px 24px; background: rgba(13,17,23,.92); border-bottom: 1px solid #30363d; }
  body.light .bar { background: rgba(255,255,255,.94); border-color: #d0d7de; }
  button { padding: 6px 12px; border-radius: 6px; border: 1px solid #30363d; background: #21262d; color: #f0f6fc; cursor: pointer; font: inherit; }
  body.light button { background: #f6f8fa; color: #1f2328; border-color: #d0d7de; }
  .readme { max-width: 896px; margin: 28px auto; padding: 24px; border: 1px solid #30363d; border-radius: 8px; display: flex; flex-direction: column; gap: 12px; }
  body.light .readme { border-color: #d0d7de; }
  .pair { display: flex; justify-content: space-between; gap: 1.5%; flex-wrap: wrap; }
  .links { display: flex; justify-content: space-between; gap: 1.5%; flex-wrap: wrap; }
  .slot img { width: 100%; display: block; border-radius: 8px; }
  .meta { font-size: 12px; opacity: .75; margin-left: auto; }
</style>
</head>
<body>
  <div class="bar">
    <strong>GitHub README Width Preview (896px)</strong>
    <button onclick="setTheme('dark')">Dark Mode</button>
    <button onclick="setTheme('light')">Light Mode</button>
    <button onclick="setExt('gif')">Animated GIFs</button>
    <button onclick="setExt('svg')">Static / CSS SVGs</button>
    <span class="meta" id="info">Mode: dark | Format: gif (${cardsMeta.length} cards)</span>
  </div>
  <main class="readme">
    ${row("Header", "header")}
    ${row("About", "about")}
    ${row("Stack", "stack")}
    <div class="pair">
      ${row("Stats", "stats", "49%")}
      ${row("Languages", "languages", "49%")}
    </div>
    ${row("Streak", "streak")}
    ${row("Projects Heading", "projects-heading")}
    <div class="pair">
      ${row("Project 1", "project-1", "49%")}
      ${row("Project 2", "project-2", "49%")}
    </div>
    <div class="pair">
      ${row("Project 3", "project-3", "49%")}
      ${row("Project 4", "project-4", "49%")}
    </div>
    <div class="links">
      ${row("Link 1", "links-1", "23.5%")}
      ${row("Link 2", "links-2", "23.5%")}
      ${row("Link 3", "links-3", "23.5%")}
      ${row("Link 4", "links-4", "23.5%")}
    </div>
    ${row("Footer", "footer")}
  </main>
  <script>
    let curTheme = 'dark', curExt = 'gif';
    function update() {
      for (const img of document.querySelectorAll('.card-img')) {
        const id = img.dataset.id;
        img.src = 'cards/' + id + '-' + curTheme + '.' + curExt;
      }
      document.body.className = curTheme === 'light' ? 'light' : '';
      document.getElementById('info').textContent = 'Mode: ' + curTheme + ' | Format: ' + curExt;
    }
    function setTheme(t) { curTheme = t; update(); }
    function setExt(e) { curExt = e; update(); }
  </script>
</body>
</html>`;
}

async function main() {
  const skipGifs = process.argv.includes("--svg-only");
  const onlyArg = process.argv.find((a) => a.startsWith("--only="))?.slice("--only=".length);
  const config = JSON.parse(await fsp.readFile(CONFIG_PATH, "utf8"));
  const data = await loadGitHubData(DATA_PATH, config.username);
  const fallbackPortrait = await extractPortraitGrid(path.join(ROOT, config.header.avatar));
  const portraits = {
    dark: config.header.avatarDark
      ? await loadPixelPortrait40(path.join(ROOT, config.header.avatarDark), config.palette.dark.empty)
      : fallbackPortrait,
    light: config.header.avatarLight
      ? await loadPixelPortrait40(path.join(ROOT, config.header.avatarLight), config.palette.light.empty)
      : fallbackPortrait,
  };
  const fonts = await initFontSystem(ROOT);

  await fsp.mkdir(CARDS_DIR, { recursive: true });

  const specs = [
    { id: "header", gif: true, make: (mode, t) => buildHeaderCard(config, portraits, mode, t) },
    { id: "about", gif: true, make: (mode, t) => buildAboutCard(config, mode, t) },
    { id: "stack", gif: true, make: (mode, t) => buildStackCard(config, mode, t) },
    { id: "stats", gif: true, make: (mode, t) => buildStatsCard(config, data, mode, t) },
    { id: "languages", gif: true, make: (mode, t) => buildLanguagesCard(config, data, mode, t) },
    { id: "streak", gif: true, make: (mode, t) => buildStreakCard(config, data, mode, t) },
    { id: "projects-heading", gif: true, make: (mode, t) => buildProjectsHeadingCard(config, mode, t) },
    ...config.projects.slice(0, 4).map((proj, idx) => ({
      id: `project-${idx + 1}`,
      gif: true,
      make: (mode, t) => buildProjectCard(config, proj, idx, mode, t),
    })),
    ...config.links.slice(0, 4).map((lnk, idx) => ({
      id: `links-${idx + 1}`,
      gif: true,
      make: (mode, t) => buildLinkCard(config, lnk, idx, mode, t),
    })),
    { id: "footer", gif: true, make: (mode, t) => buildFooterCard(config, mode, t) },
  ];

  const selectedSpecs = onlyArg ? specs.filter((s) => s.id.startsWith(onlyArg)) : specs;
  const report = [];
  for (const spec of selectedSpecs) {
    for (const mode of ["dark", "light"]) {
      const card = spec.make(mode, null);
      const fontCss = await fonts.getSubsetCss(card.textChars);
      const svg = card.build(fontCss);
      validateSvg(svg, `${spec.id}-${mode}.svg`);
      const svgPath = path.join(CARDS_DIR, `${spec.id}-${mode}.svg`);
      await fsp.writeFile(svgPath, svg, "utf8");

      let gifBytes = 0;
      if (spec.gif && !skipGifs) {
        const pal = config.palette[mode];
        const gifPath = path.join(CARDS_DIR, `${spec.id}-${mode}.gif`);
        await renderAnimatedGif({
          svgAt: (t) => spec.make(mode, t).build(""),
          width: card.width,
          height: card.height,
          fontFiles: fonts.fontFiles,
          outPath: gifPath,
          pinnedHexes: [
            pal.text,
            pal.secondary,
            pal.bodyMuted,
            pal.card,
            pal.tile,
            pal.border,
            pal.empty,
            pal.accent,
            pal.highlight,
          ],
        });
        gifBytes = (await fsp.stat(gifPath)).size;
      }

      report.push({
        file: `${spec.id}-${mode}`,
        svgKB: (Buffer.byteLength(svg) / 1024).toFixed(1),
        gifKB: gifBytes ? (gifBytes / 1024).toFixed(1) : "-",
      });
    }
  }

  await fsp.writeFile(PREVIEW_PATH, buildPreviewHtml(specs), "utf8");
  await fsp.writeFile(README_PATH, buildReadme(config), "utf8");
  console.log(`Rendered ${report.length} SVG variants${skipGifs ? "" : " + animated GIFs"} and updated README.md (sample=${data.sample}):`);
  for (const item of report) {
    console.log(`  ${item.file.padEnd(24)} SVG=${item.svgKB}KB  GIF=${item.gifKB}KB`);
  }
}

main().catch((err) => {
  console.error(`ERROR in profile/render.mjs: ${err.message}`);
  process.exitCode = 1;
});
