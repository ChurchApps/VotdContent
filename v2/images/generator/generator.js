import { getVotd, renderVotd } from "../../votd.js";

const $ = (id) => document.getElementById(id);
const canvas = $("canvas");
const baseUrl = new URL("../../", location.href).href;

const round = (n) => Math.round(n * 1000) / 1000;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

const WEBSAFE_FONTS = [
  ["Georgia, serif", "Georgia"],
  ["Times New Roman, serif", "Times New Roman"],
  ["Arial, sans-serif", "Arial"],
  ["Helvetica, sans-serif", "Helvetica"],
  ["Verdana, sans-serif", "Verdana"],
  ["Trebuchet MS, sans-serif", "Trebuchet MS"],
  ["Courier New, monospace", "Courier New"],
  ["Impact, sans-serif", "Impact"],
];

const DEFAULT_VERSE = {
  x: 0.1, y: 0.18, width: 0.8, height: 0.52,
  style: "font-family: Georgia, serif; font-weight: 600; color: #ffffff; text-align: center; line-height: 1.38; text-shadow: rgba(0, 0, 0, 0.45); padding: 2%;",
};

const RESERVED_KEYS = new Set(["style", "x", "y", "width", "height"]);
const MANAGED_CSS_KEYS = new Set([
  "font-family", "font-weight", "text-align", "vertical-align", "color", "background",
  "border", "border-radius", "text-shadow", "padding", "line-height", "letter-spacing", "text-transform",
]);
const TAG_MANAGED_CSS_KEYS = new Set([
  "font-family", "font-weight", "font-size", "color", "background", "background-color",
  "text-shadow", "letter-spacing", "text-transform",
]);

let customFonts = [];
let votd = null;
let config = null;
let selected = null; // "verse" | "reference" | "image" | null
let selectedTag = null; // custom HTML tag name within selected item, or null for global
let tagHits = [];
let drag = null;
let rafId = 0;

async function loadCustomFonts() {
  const files = await fetch("../fonts/fonts.json").then((r) => (r.ok ? r.json() : [])).catch(() => []);
  customFonts = [];
  for (const file of files) {
    const name = file.replace(/\.[^.]+$/, "");
    try {
      const face = new FontFace(name, `url(../fonts/${encodeURIComponent(file)})`);
      await face.load();
      document.fonts.add(face);
      customFonts.push([name, name]);
    } catch (err) {
      console.warn(`Failed to load font "${file}":`, err);
    }
  }
  populateFontSelect();
}

function populateFontSelect(currentValue) {
  const groups = [];
  if (customFonts.length) {
    groups.push(`<optgroup label="Custom">${customFonts.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</optgroup>`);
  }
  groups.push(`<optgroup label="Web Safe">${WEBSAFE_FONTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</optgroup>`);
  $("sFont").innerHTML = groups.join("");
  if (currentValue) {
    if (![...$("sFont").options].some((o) => o.value === currentValue)) {
      $("sFont").insertAdjacentHTML("beforeend", `<option value="${currentValue}">${currentValue}</option>`);
    }
    $("sFont").value = currentValue;
  }
}

function scheduleDraw() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    draw();
  });
}

const SPLIT_RE = /<split\s*\/?>/i;

function normalizeConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return { aspects: {} };
  const renameVerseKeys = (obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const k of Object.keys(obj)) {
      const m = k.match(/^verse(\d*)$/);
      if (m) {
        const bk = `box${m[1]}`;
        if (!(bk in obj)) obj[bk] = obj[k];
        delete obj[k];
      }
    }
  };
  renameVerseKeys(cfg);
  for (const a of Object.values(cfg.aspects || {})) renameVerseKeys(a);
  return cfg;
}

function getVerseParts(votdData) {
  const html = votdData?.html || "";
  if (SPLIT_RE.test(html)) {
    const parts = html.split(/<split\s*\/?>/gi).map((p) => p.trim());
    if (parts.length > 1) {
      return parts.map((partHtml, i) => ({ key: i === 0 ? "box" : `box${i + 1}`, html: partHtml }));
    }
  }
  return [{ key: "box", html }];
}

function getTextKeys() {
  return [...getVerseParts(votd).map((p) => p.key), "reference"];
}

function isTextTarget(name) {
  return name === "reference" || Boolean(name && name.startsWith("box"));
}

function getTargetLabel(name) {
  if (name === "reference") return "Reference";
  if (name === "box") return "Box";
  const m = name && name.match(/^box(\d+)$/);
  return m ? `Box ${m[1]}` : name;
}

function ensureAspect(aspect) {
  config.aspects ||= {};
  config.aspects[aspect] ||= {
    crop: { x: 0.5, y: 0.5, zoom: 1 },
    box: { x: 0.1, y: 0.18, width: 0.8, height: 0.52 },
    reference: { x: 0.1, y: 0.74, width: 0.8, height: 0.1 },
  };
  const a = config.aspects[aspect];
  const parts = getVerseParts(votd);
  if (parts.length > 1) {
    const gap = 0.02;
    const partH = round((DEFAULT_VERSE.height - gap * (parts.length - 1)) / parts.length);
    parts.forEach((p, i) => {
      a[p.key] ||= {
        x: DEFAULT_VERSE.x,
        y: round(DEFAULT_VERSE.y + i * (partH + gap)),
        width: DEFAULT_VERSE.width,
        height: partH,
      };
    });
  }
  return a;
}

function parseCss(css) {
  const out = {};
  if (!css || typeof css !== "string") return out;
  for (const part of css.split(";")) {
    const i = part.indexOf(":");
    if (i === -1) continue;
    const k = part.slice(0, i).trim().toLowerCase();
    const v = part.slice(i + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function parseColor(str, fallbackHex = "#000000", fallbackAlpha = 0) {
  if (!str || str === "none" || str === "transparent") return { hex: fallbackHex, alpha: 0 };
  const s = str.trim();
  const rgba = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (rgba) {
    const toHex = (n) => Math.min(255, Math.max(0, +n)).toString(16).padStart(2, "0");
    return {
      hex: `#${toHex(rgba[1])}${toHex(rgba[2])}${toHex(rgba[3])}`,
      alpha: rgba[4] !== undefined ? parseFloat(rgba[4]) : 1,
    };
  }
  const hexMatch = s.match(/#([0-9a-f]{6}|[0-9a-f]{3})\b/i);
  if (hexMatch) {
    let h = hexMatch[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return { hex: `#${h.toLowerCase()}`, alpha: 1 };
  }
  return { hex: fallbackHex, alpha: fallbackAlpha };
}

function formatColor(hex, alpha) {
  const a = Math.round(alpha * 100) / 100;
  if (a <= 0) return "";
  if (a >= 1) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function parseBorder(str) {
  if (!str || str === "none") return { width: 0, hex: "#ffffff", alpha: 1 };
  const m = str.match(/([\d.]+)\s*px(?:\s+(?:solid|dashed|dotted))?\s+(.+)$/i);
  if (!m) return { width: 0, hex: "#ffffff", alpha: 1 };
  const col = parseColor(m[2], "#ffffff", 1);
  return { width: parseFloat(m[1]) || 0, hex: col.hex, alpha: col.alpha };
}

function formatBorder(width, hex, alpha) {
  const w = Math.max(0, round(+width || 0));
  if (w <= 0) return "";
  const col = formatColor(hex, alpha);
  return col ? `${w}px solid ${col}` : "";
}

function quoteFontFamily(font) {
  return String(font || "Georgia, serif")
    .split(",")
    .map((p) => {
      const t = p.trim().replace(/^["']|["']$/g, "");
      return /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(t) ? t : `"${t}"`;
    })
    .join(", ");
}

function applyTextTransform(str, transform) {
  if (transform === "uppercase") return str.toUpperCase();
  if (transform === "lowercase") return str.toLowerCase();
  if (transform === "capitalize") return str.replace(/\b\w/g, (c) => c.toUpperCase());
  return str;
}

function parsePadding(raw) {
  const v = String(raw || "").trim().split(/\s+/).filter(Boolean).map((s) => (s.endsWith("%") ? parseFloat(s) / 100 : parseFloat(s)) || 0);
  const [t = 0, r = t, b = t, l = r] = v;
  return { top: t, right: r, bottom: b, left: l };
}

function computeTagHitsForPart(ctx, html, targetKey, baseObj, aspectObj, defaultBox) {
  if (!html || !/<[a-zA-Z]/.test(html)) return [];

  const base = baseObj || {};
  const aspectVerse = aspectObj || {};
  const css = { ...parseCss(DEFAULT_VERSE.style), ...parseCss(base.style), ...parseCss(aspectVerse.style) };
  const padRaw = css["padding"];
  const tags = {};
  for (const src of [base, aspectVerse]) {
    for (const [k, v] of Object.entries(src || {})) {
      if (!RESERVED_KEYS.has(k) && typeof v === "string" && v.trim()) {
        tags[k.toLowerCase()] = { ...tags[k.toLowerCase()], ...parseCss(v) };
      }
    }
  }

  const cfg = {
    x: aspectVerse.x ?? defaultBox.x,
    y: aspectVerse.y ?? defaultBox.y,
    width: aspectVerse.width ?? defaultBox.width,
    height: aspectVerse.height ?? defaultBox.height,
    font: css["font-family"] || "Georgia, serif",
    weight: css["font-weight"] || 600,
    fontStyle: css["font-style"] || "",
    align: css["text-align"] || "center",
    valign: css["vertical-align"] || "center",
    lineHeight: parseFloat(css["line-height"]) || 1.35,
    textTransform: css["text-transform"] || "",
    padding: parsePadding(padRaw),
    tags,
  };

  const tokens = [];
  const stack = [];
  const isCentered = (cfg.align || "center") === "center";
  const parts = html.split(/(<\/?[a-zA-Z][a-zA-Z0-9-]*\s*\/?>)/g);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (/^<br\s*\/?>$/i.test(part)) { tokens.push({ br: true }); continue; }
    if (/^<right\s*\/?>$/i.test(part)) { if (!isCentered) tokens.push({ indent: true, flex: true, indentScale: 1e6 }); continue; }
    if (/^<indent\s*\/?>$/i.test(part)) {
      if (!isCentered) {
        const indentCss = cfg.tags.indent || {};
        const raw = indentCss["width"] || indentCss["padding-left"] || indentCss["margin-left"] || "2em";
        const indentScale = raw.endsWith("em") ? parseFloat(raw) || 2 : raw.endsWith("%") ? (parseFloat(raw) || 200) / 100 : 2;
        tokens.push({ indent: true, indentScale });
      }
      continue;
    }
    const open = part.match(/^<([a-zA-Z][a-zA-Z0-9-]*)>$/);
    if (open) { stack.push(open[1].toLowerCase()); continue; }
    const close = part.match(/^<\/([a-zA-Z][a-zA-Z0-9-]*)>$/);
    if (close) {
      const idx = stack.lastIndexOf(close[1].toLowerCase());
      if (idx !== -1) stack.splice(idx, 1);
      continue;
    }

    const activeCss = {};
    for (const t of stack) Object.assign(activeCss, cfg.tags[t] || {});
    const fsRaw = activeCss["font-size"] || "";
    const sizeScale = fsRaw.endsWith("em") ? parseFloat(fsRaw) || 1 : fsRaw.endsWith("%") ? (parseFloat(fsRaw) || 100) / 100 : 1;
    const tokCfg = {
      font: activeCss["font-family"] || cfg.font,
      weight: activeCss["font-weight"] || cfg.weight,
      fontStyle: activeCss["font-style"] ?? cfg.fontStyle,
      textTransform: activeCss["text-transform"] ?? cfg.textTransform,
      lineHeight: activeCss["line-height"] !== undefined ? parseFloat(activeCss["line-height"]) : null,
      sizeScale,
    };
    const activeTag = stack.length ? stack[stack.length - 1] : null;
    const cleaned = part.trim().replace(/\s+/g, " ");
    if (cleaned) {
      const chunks = stack.length ? [cleaned] : cleaned.split(" ");
      for (const word of chunks) {
        tokens.push({ word: applyTextTransform(word, tokCfg.textTransform), cfg: tokCfg, tag: activeTag });
      }
    }
    const trailing = !isCentered && part.match(/ +$/);
    if (trailing) {
      let nextIdx = i + 1;
      while (nextIdx < parts.length && (!parts[nextIdx] || /^<\/[a-zA-Z][a-zA-Z0-9-]*>$/.test(parts[nextIdx]))) nextIdx++;
      if (nextIdx >= parts.length || /^<br\s*\/?>$/i.test(parts[nextIdx])) {
        tokens.push({ indent: true, spaceCount: trailing[0].length, cfg: tokCfg });
      }
    }
  }
  if (!tokens.length) return [];

  const w = canvas.width;
  const h = canvas.height;
  const bx = cfg.x * w, by = cfg.y * h, bw = cfg.width * w, bh = cfg.height * h;
  const minDim = Math.min(w, h);
  const padT = (cfg.padding?.top ?? cfg.padding ?? 0) * minDim;
  const padR = (cfg.padding?.right ?? cfg.padding ?? 0) * minDim;
  const padB = (cfg.padding?.bottom ?? cfg.padding ?? 0) * minDim;
  const padL = (cfg.padding?.left ?? cfg.padding ?? 0) * minDim;
  const innerW = Math.max(10, bw - padL - padR);
  const innerH = Math.max(10, bh - padT - padB);
  const lineHeightRatio = cfg.lineHeight || 1.35;

  const fontFor = (t, baseSize) => {
    const s = Math.round(baseSize * t.cfg.sizeScale);
    const st = t.cfg.fontStyle ? `${t.cfg.fontStyle} ` : "";
    return `${st}${t.cfg.weight || 600} ${s}px ${quoteFontFamily(t.cfg.font)}`;
  };

  ctx.save();
  const layout = (baseSize, force = false) => {
    const lines = [];
    let cur = [], curW = 0, curMaxS = baseSize, curLh = null;
    const flushLine = () => {
      lines.push({ items: cur, width: curW, height: curMaxS * (curLh ?? lineHeightRatio), maxSize: curMaxS });
    };
    const trimIndent = (amount, flexOnly = false) => {
      let rem = amount;
      for (const it of cur) {
        if (!it.tok.indent || (flexOnly && !it.tok.flex) || rem <= 0) continue;
        const cut = Math.min(it.w, rem);
        it.w -= cut;
        curW -= cut;
        rem -= cut;
      }
    };
    for (const tok of tokens) {
      if (tok.br) {
        flushLine();
        cur = [];
        curW = 0;
        curMaxS = baseSize;
        curLh = null;
        continue;
      }
      if (tok.indent) {
        let want;
        if (tok.spaceCount) {
          ctx.font = fontFor(tok, baseSize);
          want = ctx.measureText(" ".repeat(tok.spaceCount)).width;
        } else {
          want = baseSize * (tok.indentScale || 2);
        }
        const avail = Math.max(0, innerW - curW);
        if (!tok.flex && want > avail) {
          const flexW = cur.reduce((acc, it) => acc + (it.tok.flex ? it.w : 0), 0);
          const cut = Math.min(want - avail, flexW);
          if (cut > 0) trimIndent(cut, true);
        }
        const iw = Math.min(want, Math.max(0, innerW - curW));
        cur.push({ tok, w: iw, space: 0 });
        curW += iw;
        continue;
      }
      ctx.font = fontFor(tok, baseSize);
      const ww = ctx.measureText(tok.word).width;
      const spaceW = cur.length && !cur[cur.length - 1].tok.indent ? ctx.measureText(" ").width : 0;
      const tokS = baseSize * tok.cfg.sizeScale;
      if (!force && ww > innerW) return null;
      if (cur.length && curW + spaceW + ww > innerW) {
        const indentW = cur.reduce((acc, it) => acc + (it.tok.indent ? it.w : 0), 0);
        const overflow = curW + spaceW + ww - innerW;
        if (indentW >= overflow) {
          trimIndent(overflow);
          cur.push({ tok, w: ww, space: spaceW });
          curW += spaceW + ww;
          curMaxS = Math.max(curMaxS, tokS);
          if (tok.cfg.lineHeight !== null && !Number.isNaN(tok.cfg.lineHeight)) curLh = tok.cfg.lineHeight;
        } else {
          flushLine();
          cur = [{ tok, w: ww, space: 0 }];
          curW = ww;
          curMaxS = tokS;
          curLh = tok.cfg.lineHeight !== null && !Number.isNaN(tok.cfg.lineHeight) ? tok.cfg.lineHeight : null;
        }
      } else {
        cur.push({ tok, w: ww, space: spaceW });
        curW += spaceW + ww;
        curMaxS = Math.max(curMaxS, tokS);
        if (tok.cfg.lineHeight !== null && !Number.isNaN(tok.cfg.lineHeight)) curLh = tok.cfg.lineHeight;
      }
    }
    if (cur.length) flushLine();
    const totalH = lines.reduce((acc, l) => acc + l.height, 0);
    return force || totalH <= innerH ? { lines, totalH } : null;
  };

  const minSize = 4;
  let lo = minSize, hi = Math.min(Math.max(w, h) * 2, Math.round(innerH / Math.min(1, lineHeightRatio))), bestSize = lo, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const res = layout(mid);
    if (res) { bestSize = mid; best = res; lo = mid + 1; }
    else hi = mid - 1;
  }
  if (!best) best = layout(minSize, true);
  ctx.restore();

  const hits = [];
  const align = cfg.align || "center";
  let y = cfg.valign === "top"
    ? by + padT
    : cfg.valign === "bottom"
      ? by + bh - padB - best.totalH
      : by + padT + (innerH - best.totalH) / 2;

  for (const line of best.lines) {
    let x = align === "left" ? bx + padL : align === "right" ? bx + bw - padR - line.width : bx + padL + (innerW - line.width) / 2;
    const baseline = y + line.maxSize * 0.85;
    for (const item of line.items) {
      x += item.space;
      const t = item.tok;
      if (t.indent) { x += item.w; continue; }
      if (t.tag) {
        const s = Math.round(bestSize * t.cfg.sizeScale);
        hits.push({
          target: targetKey,
          tag: t.tag,
          x: x / w,
          y: (baseline - s * 0.85) / h,
          width: item.w / w,
          height: (s * 1.05) / h,
        });
      }
      x += item.w;
    }
    y += line.height;
  }
  return hits;
}

function computeTagHits(ctx, votdData, aspect) {
  const parts = getVerseParts(votdData);
  const gap = 0.02;
  const partH = parts.length > 1 ? (DEFAULT_VERSE.height - gap * (parts.length - 1)) / parts.length : DEFAULT_VERSE.height;
  const all = [];
  parts.forEach((p, i) => {
    const defBox = parts.length > 1
      ? { ...DEFAULT_VERSE, y: DEFAULT_VERSE.y + i * (partH + gap), height: partH }
      : DEFAULT_VERSE;
    all.push(...computeTagHitsForPart(ctx, p.html, p.key, config?.[p.key] || config?.box, config?.aspects?.[aspect]?.[p.key], defBox));
  });
  return all;
}

function syncPanels() {
  const stylePanel = $("stylePanel");
  const imagePanel = $("imagePanel");
  const isText = isTextTarget(selected);

  stylePanel.hidden = !isText;
  imagePanel.hidden = isText;

  if (!isText) {
    const crop = ensureAspect($("aspect").value).crop || { x: 0.5, y: 0.5, zoom: 1 };
    $("cropZoom").value = crop.zoom ?? 1;
    const bgCss = parseCss(config.style);
    const cMatch = (bgCss.filter || "").match(/contrast\(([^)]+)\)/i);
    $("bgContrast").value = cMatch ? parseFloat(cMatch[1]) || 1 : 1;
    return;
  }

  const isTag = Boolean(selectedTag);
  const isVerse = selected !== "reference";
  const aspect = $("aspect").value;
  const isAspectOverride = aspect !== "16x9";
  $("sAlign").closest(".field").hidden = isTag;
  $("sValign").closest(".field").hidden = isTag;
  $("sBorderW").closest(".field").hidden = isTag;
  $("sRadius").closest(".field").hidden = isTag;
  $("sPadding").closest(".field").hidden = isTag;
  $("sLine").closest(".field").hidden = isTag;
  $("sScale").closest(".field").hidden = !isTag;
  const aspectSuffix = isAspectOverride ? ` (${aspect})` : "";
  $("styleTitle").textContent = isTag
    ? `${getTargetLabel(selected)} <${selectedTag}>${aspectSuffix}`
    : `${getTargetLabel(selected)} Style${aspectSuffix}`;

  const globalObj = config[selected] || (isVerse ? config.box : null);
  const aBox = ensureAspect(aspect)[selected];
  const baseCss = { ...parseCss(globalObj?.style), ...(isAspectOverride ? parseCss(aBox?.style) : {}) };
  const tagCss = isTag ? { ...parseCss(globalObj?.[selectedTag]), ...(isAspectOverride ? parseCss(aBox?.[selectedTag]) : {}) } : null;
  const css = isTag ? { ...baseCss, ...tagCss } : baseCss;

  populateFontSelect(css["font-family"] || "Georgia, serif");
  $("sWeight").value = css["font-weight"] || (isVerse ? 600 : 500);
  $("sAlign").value = css["text-align"] || "center";
  $("sValign").value = css["vertical-align"] || "center";
  const col = parseColor(css["color"], "#ffffff", isVerse ? 1 : 0.88);
  $("sColor").value = col.hex;
  $("sColorA").value = col.alpha;

  const bg = parseColor(isTag ? (tagCss["background"] || tagCss["background-color"]) : (css["background"] || css["background-color"]), "#000000", 0);
  $("sBg").value = bg.hex;
  $("sBgA").value = bg.alpha;

  const bd = parseBorder(css["border"]);
  $("sBorderW").value = bd.width;
  $("sBorder").value = bd.hex;
  $("sBorderA").value = bd.alpha;
  $("sRadius").value = round(parseFloat(css["border-radius"]) || 0);

  const sh = parseColor(css["text-shadow"], "#000000", 0.45);
  $("sShadow").value = sh.hex;
  $("sShadowA").value = sh.alpha;
  const padRaw = css["padding"] || "";
  const isMultiPad = /\s/.test(padRaw.trim());
  $("sPadding").value = isMultiPad
    ? ""
    : padRaw
      ? (padRaw.endsWith("%") ? parseFloat(padRaw) / 100 : parseFloat(padRaw))
      : (isVerse ? 0.02 : 0.015);
  const lh = round(parseFloat(css["line-height"]) || (isVerse ? 1.38 : 1.2));
  $("sLine").value = lh;
  $("sLineVal").textContent = lh;
  const ls = round(parseFloat(css["letter-spacing"]) || 0);
  $("sLetter").value = ls;
  $("sLetterVal").textContent = ls;
  $("sUpper").checked = css["text-transform"] === "uppercase";

  if (isTag) {
    const fsRaw = tagCss["font-size"] || "";
    const scale = fsRaw.endsWith("em") ? parseFloat(fsRaw) || 1 : fsRaw.endsWith("%") ? (parseFloat(fsRaw) || 100) / 100 : 1;
    $("sScale").value = scale;
    $("sScaleVal").textContent = `${round(scale)}x`;
  }

  const extraSource = isTag ? tagCss : css;
  const managedKeys = isTag ? TAG_MANAGED_CSS_KEYS : MANAGED_CSS_KEYS;
  const extra = Object.entries(extraSource)
    .filter(([k]) => !managedKeys.has(k) || (!isTag && k === "padding" && isMultiPad))
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
  $("sCustom").value = extra;
}

function applyStyleInputs() {
  if (!selected) return;
  const parts = [];
  const isVerse = selected !== "reference";
  const font = $("sFont").value.trim();
  const weight = $("sWeight").value.trim();
  const align = $("sAlign").value;
  const valign = $("sValign").value;
  const color = formatColor($("sColor").value, +$("sColorA").value);
  const bg = formatColor($("sBg").value, +$("sBgA").value);
  const border = formatBorder($("sBorderW").value, $("sBorder").value, +$("sBorderA").value);
  const radius = Math.max(0, round(+$("sRadius").value || 0));
  const shadow = formatColor($("sShadow").value, +$("sShadowA").value);
  const padVal = $("sPadding").value.trim();
  const pad = padVal !== "" ? (+padVal || 0) : null;
  const lh = round(+$("sLine").value || (isVerse ? 1.38 : 1.2));
  $("sLineVal").textContent = lh;
  const ls = round(+$("sLetter").value || 0);
  $("sLetterVal").textContent = ls;
  const upper = $("sUpper").checked;
  const custom = $("sCustom").value.trim().replace(/^;+|;+$/g, "");

  const aspect = $("aspect").value;
  const isAspectOverride = aspect !== "16x9";
  const globalObj = config[selected] || (isVerse ? config.box : null);
  const aBox = ensureAspect(aspect)[selected];

  if (selectedTag) {
    const baseCss = { ...parseCss(globalObj?.style), ...(isAspectOverride ? parseCss(aBox?.style) : {}) };
    const globalTagCss = isAspectOverride ? parseCss(globalObj?.[selectedTag]) : {};
    const refCss = { ...baseCss, ...globalTagCss };
    const refFont = refCss["font-family"] || "Georgia, serif";
    const refWeight = String(refCss["font-weight"] || (isVerse ? 600 : 500));
    const refCol = parseColor(refCss["color"], "#ffffff", isVerse ? 1 : 0.88);
    const refColor = formatColor(refCol.hex, refCol.alpha);
    const refBgCol = parseColor(globalTagCss["background"] || globalTagCss["background-color"], "#000000", 0);
    const refBg = formatColor(refBgCol.hex, refBgCol.alpha);
    const refSh = parseColor(refCss["text-shadow"], "#000000", 0.45);
    const refShadow = formatColor(refSh.hex, refSh.alpha) || "none";
    const refLs = round(parseFloat(refCss["letter-spacing"]) || 0);
    const refUpper = refCss["text-transform"] === "uppercase";
    const refFsRaw = globalTagCss["font-size"] || "";
    const refScale = round(refFsRaw.endsWith("em") ? parseFloat(refFsRaw) || 1 : refFsRaw.endsWith("%") ? (parseFloat(refFsRaw) || 100) / 100 : 1);

    const scale = round(+$("sScale").value || 1);
    $("sScaleVal").textContent = `${scale}x`;

    if (font && font !== refFont) parts.push(`font-family: ${font}`);
    if (weight && weight !== refWeight) parts.push(`font-weight: ${weight}`);
    if (scale !== refScale) parts.push(`font-size: ${scale}em`);
    if (color && color !== refColor) parts.push(`color: ${color}`);
    if (bg !== refBg) parts.push(`background: ${bg || "none"}`);
    if ((shadow || "none") !== refShadow) parts.push(`text-shadow: ${shadow || "none"}`);
    if (ls !== refLs) parts.push(`letter-spacing: ${ls}px`);
    if (upper !== refUpper) parts.push(`text-transform: ${upper ? "uppercase" : "none"}`);
    if (custom) parts.push(custom);

    if (isAspectOverride && aBox) {
      if (parts.length) aBox[selectedTag] = parts.join("; ") + ";";
      else delete aBox[selectedTag];
    } else {
      config[selected] = { ...(config[selected] || (isVerse && config.box ? { style: config.box.style } : {})) };
      if (parts.length) config[selected][selectedTag] = parts.join("; ") + ";";
      else delete config[selected][selectedTag];
    }
    return;
  }

  if (isAspectOverride && aBox) {
    const baseCss = parseCss(globalObj?.style);
    const baseFont = baseCss["font-family"] || "Georgia, serif";
    const baseWeight = String(baseCss["font-weight"] || (isVerse ? 600 : 500));
    const baseAlign = baseCss["text-align"] || "center";
    const baseValign = baseCss["vertical-align"] || "center";
    const baseCol = parseColor(baseCss["color"], "#ffffff", isVerse ? 1 : 0.88);
    const baseColor = formatColor(baseCol.hex, baseCol.alpha);
    const baseBgCol = parseColor(baseCss["background"] || baseCss["background-color"], "#000000", 0);
    const baseBg = formatColor(baseBgCol.hex, baseBgCol.alpha);
    const baseBd = parseBorder(baseCss["border"]);
    const baseBorder = formatBorder(baseBd.width, baseBd.hex, baseBd.alpha);
    const baseRadius = Math.max(0, round(parseFloat(baseCss["border-radius"]) || 0));
    const baseSh = parseColor(baseCss["text-shadow"], "#000000", 0.45);
    const baseShadow = formatColor(baseSh.hex, baseSh.alpha) || "none";
    const basePadRaw = baseCss["padding"];
    const basePad = round(basePadRaw ? (basePadRaw.endsWith("%") ? parseFloat(basePadRaw) / 100 : parseFloat(basePadRaw)) : (isVerse ? 0.02 : 0.015));
    const baseLh = round(parseFloat(baseCss["line-height"]) || (isVerse ? 1.38 : 1.2));
    const baseLs = round(parseFloat(baseCss["letter-spacing"]) || 0);
    const baseUpper = baseCss["text-transform"] === "uppercase";

    if (font && font !== baseFont) parts.push(`font-family: ${font}`);
    if (weight && weight !== baseWeight) parts.push(`font-weight: ${weight}`);
    if (align && align !== baseAlign) parts.push(`text-align: ${align}`);
    if (valign && valign !== baseValign) parts.push(`vertical-align: ${valign}`);
    if (color && color !== baseColor) parts.push(`color: ${color}`);
    if (bg !== baseBg) parts.push(`background: ${bg || "none"}`);
    if (border !== baseBorder) parts.push(`border: ${border || "none"}`);
    if (radius !== baseRadius) parts.push(`border-radius: ${radius}px`);
    if ((shadow || "none") !== baseShadow) parts.push(`text-shadow: ${shadow || "none"}`);
    if (pad !== null && round(pad) !== basePad) parts.push(`padding: ${round(pad * 100)}%`);
    if (lh !== baseLh) parts.push(`line-height: ${lh}`);
    if (ls !== baseLs) parts.push(`letter-spacing: ${ls}px`);
    if (upper !== baseUpper) parts.push(`text-transform: ${upper ? "uppercase" : "none"}`);
    if (custom) parts.push(custom);

    if (parts.length) aBox.style = parts.join("; ") + ";";
    else delete aBox.style;
    return;
  }

  if (font) parts.push(`font-family: ${font}`);
  if (weight) parts.push(`font-weight: ${weight}`);
  if (align) parts.push(`text-align: ${align}`);
  if (valign && valign !== "center") parts.push(`vertical-align: ${valign}`);
  if (color) parts.push(`color: ${color}`);
  if (bg) parts.push(`background: ${bg}`);
  if (border) parts.push(`border: ${border}`);
  if (radius) parts.push(`border-radius: ${radius}px`);
  parts.push(`text-shadow: ${shadow || "none"}`);
  if (pad) parts.push(`padding: ${round(pad * 100)}%`);
  if (lh) parts.push(`line-height: ${lh}`);
  if (ls) parts.push(`letter-spacing: ${ls}px`);
  if (upper) parts.push("text-transform: uppercase");
  if (custom) parts.push(custom);

  config[selected] = { ...(config[selected] || {}), style: parts.join("; ") + (parts.length ? ";" : "") };
}

function getCanvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / rect.width,
    y: (e.clientY - rect.top) / rect.height,
  };
}

function getHandles(box) {
  return {
    nw: [box.x, box.y],
    ne: [box.x + box.width, box.y],
    sw: [box.x, box.y + box.height],
    se: [box.x + box.width, box.y + box.height],
  };
}

function hitTest(pt) {
  const a = ensureAspect($("aspect").value);
  const tolX = 16 / canvas.getBoundingClientRect().width;
  const tolY = 16 / canvas.getBoundingClientRect().height;

  // Check selected box handles first
  if (isTextTarget(selected) && a[selected]) {
    for (const [handle, [hx, hy]] of Object.entries(getHandles(a[selected]))) {
      if (Math.abs(pt.x - hx) <= tolX && Math.abs(pt.y - hy) <= tolY) {
        return { target: selected, mode: handle };
      }
    }
  }

  // Check inside boxes (reference first since it's usually smaller)
  const hitOrder = ["reference", ...getVerseParts(votd).map((p) => p.key).reverse()];
  for (const name of hitOrder) {
    const b = a[name];
    if (b && pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height) {
      return { target: name, mode: "move" };
    }
  }
  return null;
}

function hitTestTag(pt, target) {
  for (const h of tagHits) {
    if (h.target === target && pt.x >= h.x && pt.x <= h.x + h.width && pt.y >= h.y && pt.y <= h.y + h.height) {
      return h.tag;
    }
  }
  return null;
}

async function draw() {
  const aspect = $("aspect").value;
  votd.imageConfig = config;
  await renderVotd(votd, { aspect, canvas });

  const ctx = canvas.getContext("2d");
  tagHits = computeTagHits(ctx, votd, aspect);

  const a = ensureAspect(aspect);
  const handleSize = Math.max(12, Math.round(Math.min(canvas.width, canvas.height) * 0.016));

  for (const name of getTextKeys()) {
    const b = a[name];
    if (!b) continue;
    const x = b.x * canvas.width;
    const y = b.y * canvas.height;
    const w = b.width * canvas.width;
    const h = b.height * canvas.height;
    const isSel = selected === name;

    ctx.save();
    ctx.lineWidth = isSel ? 4 : 2;
    ctx.setLineDash(isSel ? [] : [10, 6]);
    ctx.strokeStyle = "#000000";
    ctx.strokeRect(x, y, w, h);
    ctx.lineWidth = isSel ? 2 : 1;
    ctx.strokeStyle = "#ffffff";
    ctx.strokeRect(x, y, w, h);

    if (isSel) {
      for (const th of tagHits) {
        if (th.target !== name) continue;
        const active = selectedTag === th.tag;
        ctx.save();
        ctx.setLineDash(active ? [] : [4, 4]);
        ctx.lineWidth = active ? 3 : 1.5;
        ctx.strokeStyle = active ? "#38bdf8" : "rgba(56, 189, 248, 0.55)";
        ctx.strokeRect(th.x * canvas.width, th.y * canvas.height, th.width * canvas.width, th.height * canvas.height);
        ctx.restore();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 2;
      for (const [hx, hy] of Object.values(getHandles(b))) {
        const rx = hx * canvas.width - handleSize / 2;
        const ry = hy * canvas.height - handleSize / 2;
        ctx.fillRect(rx, ry, handleSize, handleSize);
        ctx.strokeRect(rx, ry, handleSize, handleSize);
      }
    }
    ctx.restore();
  }
}

async function loadDay(keepConfig = false) {
  const [lang, translation] = ($("translation").value || "").split("/");
  votd = await getVotd({ day: $("day").value, lang: lang || "en", translation: translation || undefined, baseUrl });

  if (!$("translation").options.length) {
    const opts = [];
    for (const [lCode, lInfo] of Object.entries(votd.data.locales || {})) {
      for (const [tCode, tName] of Object.entries(lInfo.translations || {})) {
        const short = tCode.toUpperCase();
        const full = `${lInfo.name || lCode} — ${tName} (${short})`;
        opts.push(`<option value="${lCode}/${tCode}" data-short="${short}" data-full="${full}"${`${lCode}/${tCode}` === `${votd.lang}/${votd.translation}` ? " selected" : ""}>${full}</option>`);
      }
    }
    $("translation").innerHTML = opts.join("");
    collapseTransLabel();
  }

  if (!keepConfig) {
    config = normalizeConfig(votd.imageConfig ? structuredClone(votd.imageConfig) : { aspects: {} });
    selectedTag = null;
  }
  syncPanels();
  await draw();
}

canvas.addEventListener("pointerdown", (e) => {
  const pt = getCanvasPoint(e);
  const hit = hitTest(pt);
  const a = ensureAspect($("aspect").value);

  if (!hit) {
    selected = "image";
    selectedTag = null;
    syncPanels();
    const crop = a.crop || { x: 0.5, y: 0.5, zoom: 1 };
    drag = { target: "image", mode: "pan", start: pt, orig: { x: crop.x ?? 0.5, y: crop.y ?? 0.5, zoom: crop.zoom ?? 1 } };
    canvas.setPointerCapture(e.pointerId);
    draw();
    return;
  }

  const wasSelected = selected === hit.target;
  if (!wasSelected) {
    selected = hit.target;
    selectedTag = null;
    syncPanels();
  }
  const box = a[selected];
  drag = {
    target: selected,
    mode: hit.mode,
    start: pt,
    startClient: { x: e.clientX, y: e.clientY },
    orig: { ...box },
    wasSelected,
    moved: false,
  };
  canvas.setPointerCapture(e.pointerId);
  draw();
});

canvas.addEventListener("pointermove", (e) => {
  const pt = getCanvasPoint(e);
  if (!drag) {
    const hit = hitTest(pt);
    if (hit && selected === hit.target && hit.mode === "move" && hitTestTag(pt, selected)) {
      canvas.style.cursor = "pointer";
    } else {
      canvas.style.cursor = !hit ? "grab" : hit.mode === "move" ? "move" : `${hit.mode}-resize`;
    }
    return;
  }

  if (drag.target !== "image" && !drag.moved) {
    if (Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y) < 4) return;
    drag.moved = true;
  }

  const dx = pt.x - drag.start.x;
  const dy = pt.y - drag.start.y;
  const a = ensureAspect($("aspect").value);

  if (drag.target === "image") {
    canvas.style.cursor = "grabbing";
    const [iw, ih] = canvas._imgSize || [canvas.width, canvas.height];
    const scale = Math.max(canvas.width / iw, canvas.height / ih) * Math.max(1, drag.orig.zoom);
    const overflowX = iw * scale - canvas.width;
    const overflowY = ih * scale - canvas.height;
    a.crop = {
      x: overflowX > 1 ? round(clamp(drag.orig.x - (dx * canvas.width) / overflowX, 0, 1)) : drag.orig.x,
      y: overflowY > 1 ? round(clamp(drag.orig.y - (dy * canvas.height) / overflowY, 0, 1)) : drag.orig.y,
      zoom: drag.orig.zoom,
    };
    scheduleDraw();
    return;
  }

  const o = drag.orig;
  const minS = 0.02;
  let { x, y, width, height } = o;

  if (drag.mode === "move") {
    x = clamp(o.x + dx, 0, 1 - o.width);
    y = clamp(o.y + dy, 0, 1 - o.height);
  } else {
    if (drag.mode.includes("w")) {
      const nx = clamp(o.x + dx, 0, o.x + o.width - minS);
      width = o.width + (o.x - nx);
      x = nx;
    }
    if (drag.mode.includes("e")) {
      width = clamp(o.width + dx, minS, 1 - o.x);
    }
    if (drag.mode.includes("n")) {
      const ny = clamp(o.y + dy, 0, o.y + o.height - minS);
      height = o.height + (o.y - ny);
      y = ny;
    }
    if (drag.mode.includes("s")) {
      height = clamp(o.height + dy, minS, 1 - o.y);
    }
  }

  a[drag.target] = {
    ...a[drag.target],
    x: round(x),
    y: round(y),
    width: round(width),
    height: round(height),
  };
  scheduleDraw();
});

canvas.addEventListener("pointerup", (e) => {
  if (drag && drag.wasSelected && !drag.moved && drag.mode === "move") {
    const pt = getCanvasPoint(e);
    selectedTag = hitTestTag(pt, selected);
    syncPanels();
    draw();
  }
  drag = null;
});

document.querySelector("main").addEventListener("pointerdown", (e) => {
  if (e.target !== canvas) {
    selected = null;
    selectedTag = null;
    syncPanels();
    draw();
  }
});

canvas.addEventListener("wheel", (e) => {
  if (selected !== "image") return;
  e.preventDefault();
  const a = ensureAspect($("aspect").value);
  const crop = a.crop || { x: 0.5, y: 0.5, zoom: 1 };
  const zoom = round(clamp((crop.zoom ?? 1) - e.deltaY * 0.001, 1, 3));
  a.crop = { x: crop.x ?? 0.5, y: crop.y ?? 0.5, zoom };
  $("cropZoom").value = zoom;
  scheduleDraw();
}, { passive: false });

const expandTransLabels = () => {
  for (const opt of $("translation").options) opt.textContent = opt.dataset.full;
};
const collapseTransLabel = () => {
  for (const opt of $("translation").options) {
    opt.textContent = opt.selected ? opt.dataset.short : opt.dataset.full;
  }
};
$("translation").addEventListener("mousedown", expandTransLabels);
$("translation").addEventListener("focus", expandTransLabels);
$("translation").addEventListener("blur", collapseTransLabel);

const COMPARE_MODES = ["off", "split", "overlay"];
let compareMode = "off";

function updateV1Compare() {
  const btn = $("compareV1");
  const img = $("v1Compare");
  const mainEl = document.querySelector("main");
  const stage = document.querySelector(".canvas-stage");

  btn.textContent = `Compare v1: ${compareMode[0].toUpperCase() + compareMode.slice(1)}`;
  mainEl.classList.toggle("split", compareMode === "split");

  if (compareMode === "off") {
    img.hidden = true;
    return;
  }

  if (compareMode === "split" && img.parentElement !== mainEl) {
    mainEl.insertBefore(img, stage);
  } else if (compareMode === "overlay" && img.parentElement !== stage) {
    stage.appendChild(img);
  }

  img.hidden = false;
  const day = $("day").value || 1;
  const aspect = $("aspect").value || "16x9";
  img.src = `../../../v1/${day}/720p/${aspect}.jpg`;
}

$("compareV1").onclick = () => {
  compareMode = COMPARE_MODES[(COMPARE_MODES.indexOf(compareMode) + 1) % COMPARE_MODES.length];
  updateV1Compare();
};

$("aspect").onchange = () => { syncPanels(); updateV1Compare(); draw(); };
$("day").onchange = () => {
  const p = new URLSearchParams(location.search);
  p.set("day", $("day").value || "1");
  history.replaceState(null, "", `?${p}`);
  updateV1Compare();
  loadDay(false);
};
$("translation").onchange = () => { collapseTransLabel(); loadDay(true); };

$("cropZoom").oninput = () => {
  const a = ensureAspect($("aspect").value);
  const crop = a.crop || { x: 0.5, y: 0.5, zoom: 1 };
  a.crop = { x: crop.x ?? 0.5, y: crop.y ?? 0.5, zoom: round(Math.max(1, +$("cropZoom").value || 1)) };
  scheduleDraw();
};

$("bgContrast").oninput = () => {
  const c = round(+$("bgContrast").value || 1);
  config.style = c !== 1 ? `filter: contrast(${c});` : "";
  scheduleDraw();
};

$("resetCropBtn").onclick = () => {
  ensureAspect($("aspect").value).crop = { x: 0.5, y: 0.5, zoom: 1 };
  config.style = "";
  syncPanels();
  draw();
};

for (const id of ["sFont", "sWeight", "sAlign", "sValign", "sUpper"]) {
  $(id).onchange = () => { applyStyleInputs(); scheduleDraw(); };
}
for (const id of ["sScale", "sLine", "sLetter", "sColor", "sColorA", "sBg", "sBgA", "sBorderW", "sBorder", "sBorderA", "sRadius", "sShadow", "sShadowA", "sPadding", "sCustom"]) {
  $(id).oninput = () => { applyStyleInputs(); scheduleDraw(); };
}

function inlineJson(val) {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(inlineJson).join(", ")}]`;
  const entries = Object.entries(val);
  if (!entries.length) return "{}";
  return `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${inlineJson(v)}`).join(", ")} }`;
}

function compactFormatJson(cfg) {
  const lines = ["{"];
  if (cfg.style !== undefined) lines.push(`  "style": ${JSON.stringify(cfg.style)},`);
  const boxKeys = Object.keys(cfg).filter((k) => /^box\d*$/.test(k)).sort((a, b) => (parseInt(a.slice(3), 10) || 1) - (parseInt(b.slice(3), 10) || 1));
  for (const k of boxKeys) {
    if (cfg[k]) lines.push(`  ${JSON.stringify(k)}: ${inlineJson(cfg[k])},`);
  }
  if (cfg.reference) lines.push(`  "reference": ${inlineJson(cfg.reference)},`);
  lines.push('  "aspects": {');
  const entries = Object.entries(cfg.aspects || {});
  entries.forEach(([k, v], i) => {
    lines.push(`    ${JSON.stringify(k)}: ${inlineJson(v)}${i < entries.length - 1 ? "," : ""}`);
  });
  lines.push("  }");
  lines.push("}");
  return lines.join("\n") + "\n";
}

$("copyBtn").onclick = async () => {
  await navigator.clipboard.writeText(compactFormatJson(config));
  $("copyBtn").textContent = "Copied!";
  setTimeout(() => ($("copyBtn").textContent = "Copy JSON"), 1500);
};

const initDay = new URLSearchParams(location.search).get("day");
if (initDay) $("day").value = initDay;
loadCustomFonts().then(() => loadDay());
