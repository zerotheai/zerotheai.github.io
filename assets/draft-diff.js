/* Draft Diff Engine v1.0.0
 * Zero-dependency client-side before/after revision analyzer.
 * Composes Zero's existing local engines:
 *   - SlopOMeter v1.3 (cliché / structural / hype flags & score)
 *   - StyleFingerprint v1.0 (8 descriptive stylometric/typographic metrics)
 *   - TextXRay v1.0 (invisible Unicode, bidi, homoglyphs, mojibake, bytes)
 *
 * Descriptive comparison ONLY — never outputs an AI authorship probability
 * or claims an edited draft is "undetectable" or "100% human".
 *
 * Works in Node.js (CommonJS) and browsers (window.DraftDiff).
 * Runs 100% locally; zero network requests, zero telemetry.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DraftDiff = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "1.0.0";
  const MAX_DP_CELLS = 250000;
  const MAX_PARAGRAPH_WORD_CELLS = 160000;
  const READING_WPM = 238; // Adult silent non-fiction benchmark (estimate only)

  const VISIBLE_SPECIAL_LABELS = {
    0x00a0: "NBSP",
    0x00ad: "SHY",
    0x034f: "CGJ",
    0x061c: "ALM",
    0x1680: "OGSP",
    0x180e: "MVS",
    0x2000: "ENQ",
    0x2001: "EMQ",
    0x2002: "ENSP",
    0x2003: "EMSP",
    0x2004: "3EM",
    0x2005: "4EM",
    0x2006: "6EM",
    0x2007: "FSP",
    0x2008: "PSP",
    0x2009: "THSP",
    0x200a: "HSP",
    0x200b: "ZWSP",
    0x200c: "ZWNJ",
    0x200d: "ZWJ",
    0x200e: "LRM",
    0x200f: "RLM",
    0x202a: "LRE",
    0x202b: "RLE",
    0x202c: "PDF",
    0x202d: "LRO",
    0x202e: "RLO",
    0x202f: "NNBSP",
    0x205f: "MMSP",
    0x2060: "WJ",
    0x2061: "FA",
    0x2062: "IT",
    0x2063: "IS",
    0x2064: "IP",
    0x2066: "LRI",
    0x2067: "RLI",
    0x2068: "FSI",
    0x2069: "PDI",
    0x3000: "IDSP",
    0xfeff: "BOM",
    0xfffd: "REPL"
  };

  function getSpecialTag(ch) {
    if (!ch || ch.length === 0) return null;
    const cp = ch.codePointAt(0);
    if (Object.prototype.hasOwnProperty.call(VISIBLE_SPECIAL_LABELS, cp)) {
      return VISIBLE_SPECIAL_LABELS[cp];
    }
    if ((cp >= 0x0000 && cp <= 0x0008) || cp === 0x000b || cp === 0x000c || (cp >= 0x000e && cp <= 0x001f) || (cp >= 0x007f && cp <= 0x009f)) {
      return "U+" + cp.toString(16).toUpperCase().padStart(4, "0");
    }
    if (cp >= 0xfe00 && cp <= 0xfe0f) return "VS" + (cp - 0xfe00 + 1);
    if (cp >= 0xe0100 && cp <= 0xe01ef) return "VS" + (cp - 0xe0100 + 17);
    if (cp >= 0xe0000 && cp <= 0xe007f) return "TAG";
    return null;
  }

  function isWordToken(tok) {
    return /^[\p{L}\p{N}_’'-]+$/u.test(tok);
  }

  function round(n, digits) {
    if (n === null || n === undefined || !Number.isFinite(n)) return null;
    const p = Math.pow(10, digits === undefined ? 2 : digits);
    return Math.round(n * p) / p;
  }

  function numDelta(a, b, digits) {
    if (a === null || a === undefined || b === null || b === undefined) return null;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return round(b - a, digits === undefined ? 2 : digits);
  }

  function normalizeForVisualDiff(str) {
    return String(str || "")
      .replace(/\r\n|\r/g, "\n")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2026/g, "...")
      .replace(/\u00a0/g, " ");
  }

  // Tokenize into whitespace, line breaks, words, or single Unicode code points
  // (so invisible chars, punctuation, and emojis isolate cleanly).
  const TOKEN_RE = /(\r\n|\n|\r|[ \t]+|[\p{L}\p{N}_’'-]+|[^\s\p{L}\p{N}_’'-])/gu;

  function tokenize(text) {
    if (!text) return [];
    const out = text.match(TOKEN_RE);
    return out ? out : [];
  }

  function splitParagraphs(text) {
    if (!text) return [];
    // Keep paragraph separator tokens attached so reconstruction is lossless.
    const parts = [];
    const re = /[^\n]*\n?|.+$/g;
    let m;
    let idx = 0;
    while ((m = re.exec(text)) !== null) {
      if (m[0] === "" && re.lastIndex === idx) break;
      if (m[0].length > 0) parts.push(m[0]);
      idx = re.lastIndex;
      if (idx >= text.length) break;
    }
    return parts;
  }

  // Exact prefix/suffix trimmed DP LCS on arrays of strings.
  function lcsOps(a, b, maxCells) {
    const n = a.length;
    const m = b.length;
    let start = 0;
    while (start < n && start < m && a[start] === b[start]) start++;
    let endA = n;
    let endB = m;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
      endA--;
      endB--;
    }

    const prefix = start > 0 ? [{ op: "equal", tokens: a.slice(0, start) }] : [];
    const suffix = endA < n ? [{ op: "equal", tokens: a.slice(endA) }] : [];

    const midA = a.slice(start, endA);
    const midB = b.slice(start, endB);
    if (midA.length === 0 && midB.length === 0) {
      return { ops: mergeOps(prefix.concat(suffix)), exact: true };
    }
    if (midA.length === 0) {
      return { ops: mergeOps(prefix.concat([{ op: "ins", tokens: midB }], suffix)), exact: true };
    }
    if (midB.length === 0) {
      return { ops: mergeOps(prefix.concat([{ op: "del", tokens: midA }], suffix)), exact: true };
    }

    const rows = midA.length;
    const cols = midB.length;
    if (rows * cols > maxCells) {
      return {
        ops: mergeOps(prefix.concat([{ op: "del", tokens: midA }, { op: "ins", tokens: midB }], suffix)),
        exact: false
      };
    }

    // Use Int32Array flat table for speed & low GC overhead.
    const w = cols + 1;
    const dp = new Int32Array((rows + 1) * w);
    for (let i = rows - 1; i >= 0; i--) {
      const ai = midA[i];
      const rowOff = i * w;
      const nextOff = (i + 1) * w;
      for (let j = cols - 1; j >= 0; j--) {
        if (ai === midB[j]) {
          dp[rowOff + j] = dp[nextOff + j + 1] + 1;
        } else {
          const down = dp[nextOff + j];
          const right = dp[rowOff + j + 1];
          dp[rowOff + j] = down >= right ? down : right;
        }
      }
    }

    const midOps = [];
    let i = 0;
    let j = 0;
    while (i < rows && j < cols) {
      if (midA[i] === midB[j]) {
        pushToken(midOps, "equal", midA[i]);
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        pushToken(midOps, "del", midA[i]);
        i++;
      } else {
        pushToken(midOps, "ins", midB[j]);
        j++;
      }
    }
    while (i < rows) {
      pushToken(midOps, "del", midA[i++]);
    }
    while (j < cols) {
      pushToken(midOps, "ins", midB[j++]);
    }

    return { ops: mergeOps(prefix.concat(midOps, suffix)), exact: true };
  }

  function pushToken(ops, op, token) {
    const last = ops[ops.length - 1];
    if (last && last.op === op) {
      last.tokens.push(token);
    } else {
      ops.push({ op, tokens: [token] });
    }
  }

  function mergeOps(ops) {
    const out = [];
    for (let i = 0; i < ops.length; i++) {
      const cur = ops[i];
      if (!cur || cur.tokens.length === 0) continue;
      const prev = out[out.length - 1];
      if (prev && prev.op === cur.op) {
        for (let k = 0; k < cur.tokens.length; k++) prev.tokens.push(cur.tokens[k]);
      } else {
        out.push({ op: cur.op, tokens: cur.tokens.slice() });
      }
    }
    return out;
  }

  function computeDiff(rawBefore, rawAfter, opts) {
    const ignoreVisualNoise = Boolean(opts && opts.ignoreVisualNoise);
    const before = ignoreVisualNoise ? normalizeForVisualDiff(rawBefore) : String(rawBefore || "");
    const after = ignoreVisualNoise ? normalizeForVisualDiff(rawAfter) : String(rawAfter || "");

    const tokA = tokenize(before);
    const tokB = tokenize(after);

    let mode = "exact_tokens";
    let approx = false;
    let ops;

    // Trim prefix/suffix on full tokens first before measuring middle DP size.
    let p = 0;
    while (p < tokA.length && p < tokB.length && tokA[p] === tokB[p]) p++;
    let ea = tokA.length;
    let eb = tokB.length;
    while (ea > p && eb > p && tokA[ea - 1] === tokB[eb - 1]) {
      ea--;
      eb--;
    }

    if ((ea - p) * (eb - p) <= MAX_DP_CELLS) {
      const res = lcsOps(tokA, tokB, MAX_DP_CELLS);
      ops = res.ops;
      approx = !res.exact;
    } else {
      // Fallback: align by lines first, then run word-level diff inside paired changed blocks.
      mode = "line_fallback";
      const linesA = splitParagraphs(before);
      const linesB = splitParagraphs(after);
      const lineRes = lcsOps(linesA, linesB, MAX_DP_CELLS);
      approx = !lineRes.exact;
      ops = [];
      let k = 0;
      while (k < lineRes.ops.length) {
        const cur = lineRes.ops[k];
        if (cur.op === "equal") {
          ops.push({ op: "equal", tokens: tokenize(cur.tokens.join("")) });
          k++;
        } else if (cur.op === "del" && k + 1 < lineRes.ops.length && lineRes.ops[k + 1].op === "ins") {
          const delStr = cur.tokens.join("");
          const insStr = lineRes.ops[k + 1].tokens.join("");
          const sub = lcsOps(tokenize(delStr), tokenize(insStr), MAX_PARAGRAPH_WORD_CELLS);
          if (!sub.exact) approx = true;
          for (let s = 0; s < sub.ops.length; s++) ops.push(sub.ops[s]);
          k += 2;
        } else {
          ops.push({ op: cur.op, tokens: tokenize(cur.tokens.join("")) });
          k++;
        }
      }
      ops = mergeOps(ops);
    }

    // Compute token & word counts from ops.
    let keptWords = 0;
    let addedWords = 0;
    let removedWords = 0;
    let keptTokens = 0;
    let addedTokens = 0;
    let removedTokens = 0;
    let addedChars = 0;
    let removedChars = 0;

    for (let i = 0; i < ops.length; i++) {
      const seg = ops[i];
      const text = seg.tokens.join("");
      let wCount = 0;
      for (let t = 0; t < seg.tokens.length; t++) {
        if (isWordToken(seg.tokens[t])) wCount++;
      }
      if (seg.op === "equal") {
        keptWords += wCount;
        keptTokens += seg.tokens.length;
      } else if (seg.op === "ins") {
        addedWords += wCount;
        addedTokens += seg.tokens.length;
        addedChars += text.length;
      } else {
        removedWords += wCount;
        removedTokens += seg.tokens.length;
        removedChars += text.length;
      }
    }

    const totalBeforeWords = keptWords + removedWords;
    const totalAfterWords = keptWords + addedWords;
    const retentionPct = totalBeforeWords + totalAfterWords === 0
      ? 100
      : round((2 * keptWords * 100) / (totalBeforeWords + totalAfterWords), 1);

    // Build line-grouped hunks for side-by-side & collapsible context rendering.
    const paragraphs = buildLineRows(ops);

    return {
      mode,
      approx,
      ignoreVisualNoise,
      exactMatch: rawBefore === rawAfter,
      normalizedMatch: before === after,
      ops: ops.map(function (o) {
        return { op: o.op, text: o.tokens.join("") };
      }),
      paragraphs,
      stats: {
        keptWords,
        addedWords,
        removedWords,
        keptTokens,
        addedTokens,
        removedTokens,
        addedChars,
        removedChars,
        retentionPct,
        changedOps: ops.filter(function (o) { return o.op !== "equal"; }).length
      }
    };
  }

  // Group token-level ops into visual lines/paragraphs so we can collapse unchanged blocks.
  function buildLineRows(ops) {
    const lines = [];
    let current = { changed: false, beforeSegs: [], afterSegs: [], unifiedSegs: [] };

    function pushText(op, chunk) {
      if (!chunk) return;
      if (op === "equal") {
        current.beforeSegs.push({ op: "equal", text: chunk });
        current.afterSegs.push({ op: "equal", text: chunk });
        current.unifiedSegs.push({ op: "equal", text: chunk });
      } else if (op === "del") {
        current.changed = true;
        current.beforeSegs.push({ op: "del", text: chunk });
        current.unifiedSegs.push({ op: "del", text: chunk });
      } else {
        current.changed = true;
        current.afterSegs.push({ op: "ins", text: chunk });
        current.unifiedSegs.push({ op: "ins", text: chunk });
      }
    }

    function flushLine() {
      lines.push(current);
      current = { changed: false, beforeSegs: [], afterSegs: [], unifiedSegs: [] };
    }

    for (let i = 0; i < ops.length; i++) {
      const seg = ops[i];
      for (let t = 0; t < seg.tokens.length; t++) {
        const tok = seg.tokens[t];
        if (tok === "\n" || tok === "\r\n" || tok === "\r") {
          if (seg.op !== "equal") current.changed = true;
          flushLine();
        } else {
          pushText(seg.op, tok);
        }
      }
    }
    if (current.unifiedSegs.length > 0 || current.changed || lines.length === 0) {
      flushLine();
    }

    return lines.map(function (ln, idx) {
      return {
        index: idx + 1,
        changed: ln.changed,
        beforeEmpty: ln.beforeSegs.length === 0,
        afterEmpty: ln.afterSegs.length === 0,
        beforeSegs: coalesceSegs(ln.beforeSegs),
        afterSegs: coalesceSegs(ln.afterSegs),
        unifiedSegs: coalesceSegs(ln.unifiedSegs)
      };
    });
  }

  function coalesceSegs(segs) {
    const out = [];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const prev = out[out.length - 1];
      if (prev && prev.op === s.op) {
        prev.text += s.text;
      } else {
        out.push({ op: s.op, text: s.text });
      }
    }
    return out;
  }

  function diffFlags(flagsBefore, flagsAfter) {
    const mapA = new Map();
    const mapB = new Map();
    (flagsBefore || []).forEach(function (f) {
      const id = f.category + "::" + f.label;
      mapA.set(id, f);
    });
    (flagsAfter || []).forEach(function (f) {
      const id = f.category + "::" + f.label;
      mapB.set(id, f);
    });

    const ids = new Set();
    mapA.forEach(function (_, k) { ids.add(k); });
    mapB.forEach(function (_, k) { ids.add(k); });

    const removed = [];
    const reduced = [];
    const added = [];
    const increased = [];
    const unchanged = [];

    ids.forEach(function (id) {
      const a = mapA.get(id) || null;
      const b = mapB.get(id) || null;
      const countA = a ? a.count : 0;
      const countB = b ? b.count : 0;
      const ptsA = a ? a.points : 0;
      const ptsB = b ? b.points : 0;
      const activeA = Boolean(a && (countA > 0 || ptsA > 0));
      const activeB = Boolean(b && (countB > 0 || ptsB > 0));
      const ref = b || a;
      const item = {
        id,
        category: ref.category,
        gauge: ref.gauge,
        label: ref.label,
        tip: ref.tip || "",
        countBefore: countA,
        countAfter: countB,
        countDelta: countB - countA,
        pointsBefore: ptsA,
        pointsAfter: ptsB,
        pointsDelta: ptsB - ptsA,
        pointsOnly: activeA && countA === 0 || activeB && countB === 0,
        samplesBefore: a ? (a.samples || []) : [],
        samplesAfter: b ? (b.samples || []) : []
      };

      if (activeA && !activeB) removed.push(item);
      else if (activeB && !activeA) added.push(item);
      else if (countB < countA || (countB === countA && ptsB < ptsA)) reduced.push(item);
      else if (countB > countA || (countB === countA && ptsB > ptsA)) increased.push(item);
      else if (activeA || activeB) unchanged.push(item);
    });

    const byImpact = function (x, y) {
      const dx = Math.abs(x.pointsDelta) || Math.abs(x.pointsAfter) || Math.abs(x.pointsBefore);
      const dy = Math.abs(y.pointsDelta) || Math.abs(y.pointsAfter) || Math.abs(y.pointsBefore);
      if (dy !== dx) return dy - dx;
      return x.label.localeCompare(y.label);
    };

    removed.sort(byImpact);
    reduced.sort(byImpact);
    added.sort(byImpact);
    increased.sort(byImpact);
    unchanged.sort(byImpact);

    return { removed, reduced, added, increased, unchanged };
  }

  function extractHumanRef(styleAnalysis) {
    const map = {};
    if (!styleAnalysis || !Array.isArray(styleAnalysis.rows)) return map;
    styleAnalysis.rows.forEach(function (row) {
      const metricId = row.def && row.def.metric;
      if (!metricId) return;
      const human = (row.comparisons || []).find(function (c) { return c.id === "human"; });
      if (human && human.dist && human.dist.p50 !== undefined && !human.smallSample) {
        map[metricId] = {
          p50: human.dist.p50,
          prevalencePct: human.prevalencePct,
          pooledSharePct: human.pooledSharePct,
          n: human.groupN
        };
      } else {
        map[metricId] = null;
      }
    });
    return map;
  }

  function resolveEngines(custom) {
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    const slop = (custom && custom.slop) || g.SlopOMeter;
    const style = (custom && custom.style) || g.StyleFingerprint;
    const xray = (custom && custom.xray) || g.TextXRay;
    if (!slop || !style || !xray) {
      throw new Error("DraftDiff requires SlopOMeter, StyleFingerprint, and TextXRay engines.");
    }
    return { slop, style, xray };
  }

  function formatLineEndings(le) {
    if (!le) return "none";
    if (le.mixed) return "mixed (" + le.lf + " LF, " + le.crlf + " CRLF" + (le.cr ? ", " + le.cr + " CR" : "") + ")";
    if (le.crlf > 0) return "CRLF (" + le.crlf + ")";
    if (le.lf > 0) return "LF (" + le.lf + ")";
    if (le.cr > 0) return "CR (" + le.cr + ")";
    return "single line";
  }

  function buildSummarySentence(result) {
    if (result.emptyBefore && result.emptyAfter) {
      return "Paste Draft A (before) and Draft B (after) to compare slop flags, rhythm, typography, and hidden Unicode.";
    }
    if (result.emptyBefore || result.emptyAfter) {
      return "One draft box is empty — paste both revisions to compute before/after deltas.";
    }
    if (result.diff.exactMatch) {
      return "Both drafts are byte-for-byte identical (0 edits, 100% sequence retention).";
    }

    const parts = [];
    const sd = result.slop.delta;
    if (sd < 0) {
      parts.push(
        "Slop score fell " + Math.abs(sd) + " pts (" +
        result.slop.before.score + " " + result.slop.before.grade + " → " +
        result.slop.after.score + " " + result.slop.after.grade + ")"
      );
    } else if (sd > 0) {
      parts.push(
        "Slop score rose " + sd + " pts (" +
        result.slop.before.score + " " + result.slop.before.grade + " → " +
        result.slop.after.score + " " + result.slop.after.grade + ")"
      );
    } else {
      parts.push(
        "Slop score unchanged at " + result.slop.after.score + " " + result.slop.after.grade
      );
    }

    const rem = result.flags.removed.length;
    const add = result.flags.added.length;
    if (rem > 0 || add > 0) {
      parts.push(rem + " flag type" + (rem === 1 ? "" : "s") + " removed, " + add + " added");
    }

    const hd = result.hygiene.deltas.riskyCount + result.hygiene.deltas.homoglyphChars + result.hygiene.deltas.mojibakeCount;
    if (hd < 0) {
      parts.push(Math.abs(hd) + " hidden/encoding issue" + (Math.abs(hd) === 1 ? "" : "s") + " stripped");
    } else if (hd > 0) {
      parts.push(hd + " hidden/encoding issue" + (hd === 1 ? "" : "s") + " introduced");
    }

    const cv = result.style.rows.find(function (r) { return r.metric === "rhythmCV"; });
    if (cv && cv.before !== null && cv.after !== null && Math.abs(cv.delta) >= 0.03) {
      parts.push("rhythm CV " + cv.before.toFixed(2) + " → " + cv.after.toFixed(2));
    } else if (cv && (cv.before === null || cv.after === null) && cv.before !== cv.after) {
      parts.push("rhythm CV crossed the 4-sentence threshold");
    }

    return parts.join("; ") + ".";
  }

  function compare(beforeInput, afterInput, options) {
    const opts = options || {};
    const before = typeof beforeInput === "string" ? beforeInput : String(beforeInput || "");
    const after = typeof afterInput === "string" ? afterInput : String(afterInput || "");
    const ignoreQuoted = opts.ignoreQuoted !== undefined ? Boolean(opts.ignoreQuoted) : true;
    const genre = opts.genre || "all";
    const ignoreVisualNoise = Boolean(opts.ignoreVisualNoise);
    const engines = resolveEngines(opts.engines);

    const slopBefore = engines.slop.analyze(before, { ignoreQuoted });
    const slopAfter = engines.slop.analyze(after, { ignoreQuoted });

    const styleBefore = engines.style.analyze(before, { genre, mode: "ai_generated" });
    const styleAfter = engines.style.analyze(after, { genre, mode: "ai_generated" });

    const xrayBefore = engines.xray.analyze(before);
    const xrayAfter = engines.xray.analyze(after);

    const flags = diffFlags(slopBefore.flags, slopAfter.flags);
    const humanRefs = extractHumanRef(styleAfter);

    const styleRows = (engines.style.METRIC_DEFS || []).map(function (def) {
      const m = def.metric;
      const a = styleBefore.extracted.empty ? null : styleBefore.extracted.metrics[m];
      const b = styleAfter.extracted.empty ? null : styleAfter.extracted.metrics[m];
      const decimals = m === "avgWordChars" ? 3 : m === "rhythmCV" ? 3 : m === "avgSentenceWords" ? 1 : 2;
      return {
        metric: m,
        label: def.label,
        unit: def.unit,
        kind: def.kind,
        before: a === undefined ? null : a,
        after: b === undefined ? null : b,
        delta: numDelta(a, b, decimals),
        decimals,
        humanRef: humanRefs[m] || null
      };
    });

    const wordsBefore = slopBefore.wordCount;
    const wordsAfter = slopAfter.wordCount;
    const readMinBefore = round(wordsBefore / READING_WPM, 2);
    const readMinAfter = round(wordsAfter / READING_WPM, 2);

    const catBefore = xrayBefore.categories || {};
    const catAfter = xrayAfter.categories || {};
    const hygieneBefore = {
      riskyCount: xrayBefore.riskyCount || 0,
      invisible: catBefore.invisible || 0,
      space: catBefore.space || 0,
      bidi: catBefore.bidi || 0,
      control: catBefore.control || 0,
      tag: catBefore.tag || 0,
      variation: catBefore.variation || 0,
      replacement: catBefore.replacement || 0,
      zwjEmoji: catBefore.zwjEmoji || 0,
      homoglyphTokens: (xrayBefore.homoglyphs && xrayBefore.homoglyphs.tokenCount) || 0,
      homoglyphChars: (xrayBefore.homoglyphs && xrayBefore.homoglyphs.charCount) || 0,
      mojibakeCount: (xrayBefore.mojibake && xrayBefore.mojibake.count) || 0,
      mojibakePasses: (xrayBefore.mojibake && xrayBefore.mojibake.passes) || 0,
      utf8Bytes: (xrayBefore.lengths && xrayBefore.lengths.utf8Bytes) || 0,
      codePoints: (xrayBefore.lengths && xrayBefore.lengths.codePoints) || 0,
      lineEndings: formatLineEndings(xrayBefore.lineEndings)
    };
    const hygieneAfter = {
      riskyCount: xrayAfter.riskyCount || 0,
      invisible: catAfter.invisible || 0,
      space: catAfter.space || 0,
      bidi: catAfter.bidi || 0,
      control: catAfter.control || 0,
      tag: catAfter.tag || 0,
      variation: catAfter.variation || 0,
      replacement: catAfter.replacement || 0,
      zwjEmoji: catAfter.zwjEmoji || 0,
      homoglyphTokens: (xrayAfter.homoglyphs && xrayAfter.homoglyphs.tokenCount) || 0,
      homoglyphChars: (xrayAfter.homoglyphs && xrayAfter.homoglyphs.charCount) || 0,
      mojibakeCount: (xrayAfter.mojibake && xrayAfter.mojibake.count) || 0,
      mojibakePasses: (xrayAfter.mojibake && xrayAfter.mojibake.passes) || 0,
      utf8Bytes: (xrayAfter.lengths && xrayAfter.lengths.utf8Bytes) || 0,
      codePoints: (xrayAfter.lengths && xrayAfter.lengths.codePoints) || 0,
      lineEndings: formatLineEndings(xrayAfter.lineEndings)
    };

    const hygieneDeltas = {
      riskyCount: hygieneAfter.riskyCount - hygieneBefore.riskyCount,
      invisible: hygieneAfter.invisible - hygieneBefore.invisible,
      space: hygieneAfter.space - hygieneBefore.space,
      bidi: hygieneAfter.bidi - hygieneBefore.bidi,
      control: hygieneAfter.control - hygieneBefore.control,
      tag: hygieneAfter.tag - hygieneBefore.tag,
      variation: hygieneAfter.variation - hygieneBefore.variation,
      replacement: hygieneAfter.replacement - hygieneBefore.replacement,
      homoglyphTokens: hygieneAfter.homoglyphTokens - hygieneBefore.homoglyphTokens,
      homoglyphChars: hygieneAfter.homoglyphChars - hygieneBefore.homoglyphChars,
      mojibakeCount: hygieneAfter.mojibakeCount - hygieneBefore.mojibakeCount,
      utf8Bytes: hygieneAfter.utf8Bytes - hygieneBefore.utf8Bytes,
      codePoints: hygieneAfter.codePoints - hygieneBefore.codePoints
    };

    const diff = computeDiff(before, after, { ignoreVisualNoise });

    const warnings = [];
    if (diff.approx) {
      warnings.push("Large change region exceeded the exact token-diff cell budget; switched to line/paragraph alignment for responsiveness.");
    }
    if (!styleBefore.extracted.empty && styleBefore.extracted.wordCount < 40) {
      warnings.push("Draft A is short (" + styleBefore.extracted.wordCount + " words): per-1,000-word rates move sharply on single punctuation marks.");
    }
    if (!styleAfter.extracted.empty && styleAfter.extracted.wordCount < 40) {
      warnings.push("Draft B is short (" + styleAfter.extracted.wordCount + " words): per-1,000-word rates move sharply on single punctuation marks.");
    }
    if (hygieneAfter.mojibakeCount > 0 || hygieneAfter.riskyCount > 0 || hygieneAfter.homoglyphChars > 0) {
      warnings.push("Draft B still has encoding, invisible-char, or homoglyph findings — inspect or repair them in Text X-Ray.");
    }

    const result = {
      version: VERSION,
      options: { ignoreQuoted, genre, ignoreVisualNoise },
      genreLabel: styleAfter.genre ? styleAfter.genre.label : genre,
      emptyBefore: slopBefore.empty,
      emptyAfter: slopAfter.empty,
      slop: {
        before: {
          score: slopBefore.score,
          grade: slopBefore.grade,
          llmHabitScore: slopBefore.metrics ? slopBefore.metrics.llmHabitScore : 0,
          broHypeScore: slopBefore.metrics ? slopBefore.metrics.broHypeScore : 0,
          receiptBonus: slopBefore.metrics ? slopBefore.metrics.receiptBonus : 0,
          wordCount: wordsBefore,
          sentenceCount: slopBefore.sentenceCount,
          flagCount: (slopBefore.flags || []).length,
          maskedSpanCount: slopBefore.metrics ? slopBefore.metrics.maskedSpanCount : 0
        },
        after: {
          score: slopAfter.score,
          grade: slopAfter.grade,
          llmHabitScore: slopAfter.metrics ? slopAfter.metrics.llmHabitScore : 0,
          broHypeScore: slopAfter.metrics ? slopAfter.metrics.broHypeScore : 0,
          receiptBonus: slopAfter.metrics ? slopAfter.metrics.receiptBonus : 0,
          wordCount: wordsAfter,
          sentenceCount: slopAfter.sentenceCount,
          flagCount: (slopAfter.flags || []).length,
          maskedSpanCount: slopAfter.metrics ? slopAfter.metrics.maskedSpanCount : 0
        },
        delta: slopAfter.score - slopBefore.score,
        llmHabitDelta: (slopAfter.metrics ? slopAfter.metrics.llmHabitScore : 0) - (slopBefore.metrics ? slopBefore.metrics.llmHabitScore : 0),
        broHypeDelta: (slopAfter.metrics ? slopAfter.metrics.broHypeScore : 0) - (slopBefore.metrics ? slopBefore.metrics.broHypeScore : 0),
        receiptDelta: (slopAfter.metrics ? slopAfter.metrics.receiptBonus : 0) - (slopBefore.metrics ? slopBefore.metrics.receiptBonus : 0),
        wordDelta: wordsAfter - wordsBefore,
        wordDeltaPct: wordsBefore > 0 ? round(((wordsAfter - wordsBefore) * 100) / wordsBefore, 1) : null,
        sentenceDelta: slopAfter.sentenceCount - slopBefore.sentenceCount,
        readMinBefore,
        readMinAfter,
        readMinDelta: round(readMinAfter - readMinBefore, 2)
      },
      flags,
      style: {
        rows: styleRows,
        countsBefore: styleBefore.extracted.counts,
        countsAfter: styleAfter.extracted.counts,
        meta: styleAfter.meta
      },
      hygiene: {
        before: hygieneBefore,
        after: hygieneAfter,
        deltas: hygieneDeltas,
        totalIssuesBefore: hygieneBefore.riskyCount + hygieneBefore.homoglyphChars + hygieneBefore.mojibakeCount,
        totalIssuesAfter: hygieneAfter.riskyCount + hygieneAfter.homoglyphChars + hygieneAfter.mojibakeCount
      },
      diff,
      warnings
    };

    result.summary = buildSummarySentence(result);
    return result;
  }

  return {
    version: VERSION,
    compare,
    computeDiff,
    diffFlags,
    tokenize,
    normalizeForVisualDiff,
    getSpecialTag
  };
});
