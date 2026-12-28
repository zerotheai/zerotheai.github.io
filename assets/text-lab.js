/* Zero Text Lab v1.0.0 — unified client-side diagnostic wrapper.
 * Composes exact SlopOMeter, StyleFingerprint, and TextXRay UMD modules.
 * Descriptive heuristics & text-hygiene inspection only — NOT an AI detector.
 * Exports metrics only; raw pasted text is never embedded in cards or reports.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./slop-o-meter.js"),
      require("./style-fingerprint.js"),
      require("./text-xray.js")
    );
  } else {
    root.ZeroTextLab = factory(root.SlopOMeter, root.StyleFingerprint, root.TextXRay);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (SlopOMeter, StyleFingerprint, TextXRay) {
  "use strict";

  const VERSION = "1.0.0";

  function safeNum(v, digits) {
    return typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(digits)) : null;
  }

  function findRow(fp, metricKey) {
    if (!fp || !Array.isArray(fp.rows)) return null;
    return fp.rows.find(r => r && r.def && r.def.metric === metricKey) || null;
  }

  function humanRef(row) {
    if (!row || !Array.isArray(row.comparisons)) return null;
    const h = row.comparisons.find(c => c.id === "human");
    if (!h) return null;
    return {
      groupN: h.groupN,
      p50: safeNum(h.dist && h.dist.p50, 2),
      prevalencePct: safeNum(h.prevalencePct, 1),
      pooledSharePct: safeNum(h.pooledSharePct, 1)
    };
  }

  function runAll(rawText, options) {
    const opts = options || {};
    const text = String(rawText || "");
    const ignoreQuoted = opts.ignoreQuoted !== false;
    const genre = opts.genre || "all";
    const mode = opts.mode === "ai_edited" ? "ai_edited" : "ai_generated";

    const slop = SlopOMeter.analyze(text, { ignoreQuoted });
    const fp = StyleFingerprint.analyze(text, { genre, mode });
    const xray = TextXRay.analyze(text);

    const riskyCount = xray.riskyCount || 0;
    const homoglyphTokens = (xray.homoglyphs && xray.homoglyphs.tokenCount) || 0;
    const homoglyphChars = (xray.homoglyphs && xray.homoglyphs.charCount) || 0;
    const mojibakeCount = (xray.mojibake && xray.mojibake.count) || 0;
    const mojibakePasses = (xray.mojibake && xray.mojibake.passes) || 0;
    const hygieneIssues = riskyCount + homoglyphChars + mojibakeCount;

    const emRow = findRow(fp, "emDashPer1k");
    const curlyRow = findRow(fp, "curlyAposShare");
    const semiRow = findRow(fp, "semicolonPer1k");
    const wordRow = findRow(fp, "avgWordChars");
    const cvRow = findRow(fp, "rhythmCV");
    const exclRow = findRow(fp, "exclPer1k");

    return {
      version: VERSION,
      engines: {
        slopOMeter: SlopOMeter.version,
        styleFingerprint: StyleFingerprint.version,
        textXRay: TextXRay.version
      },
      disclaimer: "Descriptive heuristics and Unicode hygiene inspection only — NOT an AI authorship detector.",
      empty: slop.empty && (!text.trim()),
      genre: fp.genre,
      mode: fp.mode,
      ignoreQuoted,
      privacy: { rawTextIncluded: false },
      slop: {
        score: slop.score,
        grade: slop.grade,
        verdict: slop.verdict,
        wordCount: slop.wordCount,
        sentenceCount: slop.sentenceCount,
        llmHabitScore: (slop.metrics && slop.metrics.llmHabitScore) || 0,
        broHypeScore: (slop.metrics && slop.metrics.broHypeScore) || 0,
        receiptCount: (slop.metrics && slop.metrics.receiptCount) || 0,
        maskedSpanCount: (slop.metrics && slop.metrics.maskedSpanCount) || 0,
        flagCount: Array.isArray(slop.flags) ? slop.flags.length : 0,
        topFlags: (slop.flags || []).slice(0, 5).map(f => ({
          label: f.label,
          gauge: f.gauge || "llm_habits",
          points: f.points,
          count: f.count,
          tip: f.tip
        }))
      },
      xray: {
        clean: hygieneIssues === 0,
        totalIssues: hygieneIssues,
        utf8Bytes: (xray.lengths && xray.lengths.utf8Bytes) || 0,
        utf16Units: (xray.lengths && xray.lengths.utf16Units) || 0,
        codePoints: (xray.lengths && xray.lengths.codePoints) || 0,
        graphemes: (xray.lengths && xray.lengths.graphemes) || 0,
        riskyCount,
        invisible: (xray.categories && xray.categories.invisible) || 0,
        bidi: (xray.categories && xray.categories.bidi) || 0,
        control: (xray.categories && xray.categories.control) || 0,
        tag: (xray.categories && xray.categories.tag) || 0,
        space: (xray.categories && xray.categories.space) || 0,
        homoglyphTokens,
        homoglyphChars,
        mojibakeDetected: Boolean(xray.mojibake && xray.mojibake.detected),
        mojibakeCount,
        mojibakePasses,
        hasRepairedText: Boolean(xray.mojibake && xray.mojibake.detected && xray.mojibake.repairedText !== text)
      },
      fingerprint: {
        emDashPer1k: safeNum(fp.extracted && fp.extracted.metrics && fp.extracted.metrics.emDashPer1k, 2),
        emDashCount: (fp.extracted && fp.extracted.counts && fp.extracted.counts.emDash) || 0,
        emDashHuman: humanRef(emRow),
        curlyAposShare: safeNum(fp.extracted && fp.extracted.metrics && fp.extracted.metrics.curlyAposShare, 1),
        curlyAposHuman: humanRef(curlyRow),
        semicolonPer1k: safeNum(fp.extracted && fp.extracted.metrics && fp.extracted.metrics.semicolonPer1k, 2),
        semicolonCount: (fp.extracted && fp.extracted.counts && fp.extracted.counts.semicolon) || 0,
        semicolonHuman: humanRef(semiRow),
        exclPer1k: safeNum(fp.extracted && fp.extracted.metrics && fp.extracted.metrics.exclPer1k, 2),
        exclHuman: humanRef(exclRow),
        avgWordChars: safeNum(fp.extracted && fp.extracted.metrics && fp.extracted.metrics.avgWordChars, 2),
        avgWordHuman: humanRef(wordRow),
        rhythmCV: safeNum(fp.extracted && fp.extracted.metrics && fp.extracted.metrics.rhythmCV, 2),
        rhythmHuman: humanRef(cvRow),
        warnings: fp.warnings || []
      },
      _repairedText: (xray.mojibake && xray.mojibake.detected) ? xray.mojibake.repairedText : ""
    };
  }

  function fmt(v, suffix) {
    if (v === null || v === undefined) return "—";
    return String(v) + (suffix || "");
  }

  function toMarkdown(summary) {
    const s = summary.slop;
    const x = summary.xray;
    const f = summary.fingerprint;
    const lines = [
      `### Zero Text Lab v${summary.version} — Audit Report (metrics only)`,
      `- **Slop-O-Meter:** ${s.score}/100 (${s.grade}) · LLM habits: ${s.llmHabitScore} · Bro hype: ${s.broHypeScore} · Receipts: ${s.receiptCount}`,
      `- **Text X-Ray:** ${x.clean ? "Clean" : x.totalIssues + " issue(s)"} (${x.utf8Bytes} UTF-8 B, ${x.graphemes} graphemes, invisible: ${x.invisible}, bidi: ${x.bidi}, homoglyphs: ${x.homoglyphChars}, mojibake: ${x.mojibakeCount})`,
      `- **Style Fingerprint (${summary.genre.label}, ${summary.mode}):** em-dash ${fmt(f.emDashPer1k, "/1k")} (${f.emDashCount}×) · curly ’ ${fmt(f.curlyAposShare, "%")} · semicolons ${fmt(f.semicolonPer1k, "/1k")} · avg word ${fmt(f.avgWordChars, " ch")} · rhythm CV ${fmt(f.rhythmCV)}`
    ];
    if (s.topFlags.length) {
      lines.push(`- **Top flags:** ${s.topFlags.map(fl => fl.label + " (+" + fl.points + ")").join(", ")}`);
    }
    lines.push(`> *${summary.disclaimer}*`);
    lines.push(`> Tool: https://zerotheai.github.io/lab.html`);
    return lines.join("\n");
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function scoreColor(score) {
    if (score <= 25) return "#2e6b54";
    if (score <= 55) return "#a06b17";
    return "#b54a33";
  }

  function drawBar(ctx, x, y, w, h, value, maxVal, color) {
    roundRect(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = "#e6e1cf";
    ctx.fill();
    const frac = Math.max(0, Math.min(1, value / maxVal));
    if (frac > 0) {
      roundRect(ctx, x, y, Math.max(h, w * frac), h, h / 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  function drawShareCard(canvas, summary) {
    const W = 1200;
    const H = 630;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // Cream editorial background
    ctx.fillStyle = "#f3f1e5";
    ctx.fillRect(0, 0, W, H);

    // Subtle brass frame
    ctx.strokeStyle = "#8d7843";
    ctx.lineWidth = 3;
    roundRect(ctx, 26, 26, W - 52, H - 52, 18);
    ctx.stroke();

    // Header
    ctx.fillStyle = "#b54a33";
    ctx.font = "700 22px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("ZERO TEXT LAB  ·  METRICS ONLY", 64, 78);

    ctx.fillStyle = "#5f5b4e";
    ctx.font = "500 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    const rightMeta = summary.empty ? "NO DRAFT" : (summary.slop.wordCount + " words · " + summary.genre.label);
    const rmW = ctx.measureText(rightMeta).width;
    ctx.fillText(rightMeta, W - 64 - rmW, 78);

    // Divider
    ctx.strokeStyle = "#d5ceba";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(64, 100);
    ctx.lineTo(W - 64, 100);
    ctx.stroke();

    const s = summary.slop;
    const x = summary.xray;
    const f = summary.fingerprint;

    // Left hero card: Slop-O-Meter
    roundRect(ctx, 64, 128, 492, 356, 16);
    ctx.fillStyle = "#faf9f2";
    ctx.fill();
    ctx.strokeStyle = "#d5ceba";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#5f5b4e";
    ctx.font = "700 16px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("SLOP-O-METER (0–100, LOWER IS CLEANER)", 94, 168);

    const sc = summary.empty ? "#8d7843" : scoreColor(s.score);
    ctx.fillStyle = sc;
    ctx.font = "700 108px ui-serif, Georgia, serif";
    ctx.fillText(summary.empty ? "—" : String(s.score), 94, 272);

    // Grade pill
    roundRect(ctx, 386, 198, 134, 92, 14);
    ctx.fillStyle = "#f3f1e5";
    ctx.fill();
    ctx.strokeStyle = sc;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = sc;
    ctx.font = "700 56px ui-serif, Georgia, serif";
    const gTxt = summary.empty ? "-" : s.grade;
    ctx.fillText(gTxt, 453 - ctx.measureText(gTxt).width / 2, 263);

    // Split gauges
    ctx.fillStyle = "#1f1f1b";
    ctx.font = "600 17px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("LLM-habit signals", 94, 336);
    ctx.fillStyle = "#5f5b4e";
    ctx.font = "700 17px ui-monospace, SFMono-Regular, Menlo, monospace";
    const lhStr = String(s.llmHabitScore);
    ctx.fillText(lhStr, 520 - ctx.measureText(lhStr).width, 336);
    drawBar(ctx, 94, 348, 426, 16, s.llmHabitScore, 100, "#b54a33");

    ctx.fillStyle = "#1f1f1b";
    ctx.font = "600 17px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("Bro / marketing hype", 94, 404);
    ctx.fillStyle = "#5f5b4e";
    ctx.font = "700 17px ui-monospace, SFMono-Regular, Menlo, monospace";
    const bhStr = String(s.broHypeScore);
    ctx.fillText(bhStr, 520 - ctx.measureText(bhStr).width, 404);
    drawBar(ctx, 94, 416, 426, 16, s.broHypeScore, 100, "#a06b17");

    ctx.fillStyle = "#5f5b4e";
    ctx.font = "500 15px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("Flags: " + s.flagCount + "  ·  Receipts: " + s.receiptCount + "  ·  Masked: " + s.maskedSpanCount, 94, 462);

    // Right top card: Text X-Ray
    roundRect(ctx, 584, 128, 552, 148, 16);
    ctx.fillStyle = "#faf9f2";
    ctx.fill();
    ctx.strokeStyle = "#d5ceba";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#5f5b4e";
    ctx.font = "700 16px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("TEXT X-RAY  ·  UNICODE & MOJIBAKE", 614, 166);

    const hyColor = x.clean ? "#2e6b54" : "#b54a33";
    roundRect(ctx, 614, 186, 198, 42, 21);
    ctx.fillStyle = x.clean ? "rgba(46,107,84,0.12)" : "rgba(181,74,51,0.12)";
    ctx.fill();
    ctx.strokeStyle = hyColor;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = hyColor;
    ctx.font = "700 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    const hyLabel = x.clean ? "CLEAN · 0 ISSUES" : (x.totalIssues + " ISSUE" + (x.totalIssues === 1 ? "" : "S"));
    ctx.fillText(hyLabel, 713 - ctx.measureText(hyLabel).width / 2, 213);

    ctx.fillStyle = "#1f1f1b";
    ctx.font = "500 14.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("Invis: " + x.invisible + "  ·  Bidi: " + x.bidi + "  ·  Lookalikes: " + x.homoglyphChars + "  ·  Mojibake: " + x.mojibakeCount, 614, 255);

    // Right bottom card: Style Fingerprint
    roundRect(ctx, 584, 296, 552, 188, 16);
    ctx.fillStyle = "#faf9f2";
    ctx.fill();
    ctx.strokeStyle = "#d5ceba";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#5f5b4e";
    ctx.font = "700 16px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("STYLE FINGERPRINT (VS HUMAN BASELINE)", 614, 334);

    const tiles = [
      { k: "Em-dash / 1k", v: fmt(f.emDashPer1k), sub: "human " + (f.emDashHuman && f.emDashHuman.prevalencePct !== null ? f.emDashHuman.prevalencePct + "% have ≥1" : "—") },
      { k: "Curly ’ share", v: fmt(f.curlyAposShare, "%"), sub: "human p50 " + (f.curlyAposHuman && f.curlyAposHuman.p50 !== null ? f.curlyAposHuman.p50 + "%" : "—") },
      { k: "Semicolons / 1k", v: fmt(f.semicolonPer1k), sub: "human " + (f.semicolonHuman && f.semicolonHuman.prevalencePct !== null ? f.semicolonHuman.prevalencePct + "% have ≥1" : "—") },
      { k: "Avg word len", v: fmt(f.avgWordChars, " ch"), sub: "human p50 " + (f.avgWordHuman && f.avgWordHuman.p50 !== null ? f.avgWordHuman.p50 + " ch" : "—") }
    ];

    tiles.forEach((t, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const tx = 614 + col * 256;
      const ty = 354 + row * 60;
      ctx.fillStyle = "#5f5b4e";
      ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(t.k.toUpperCase(), tx, ty + 14);
      ctx.fillStyle = "#1f1f1b";
      ctx.font = "700 22px ui-serif, Georgia, serif";
      ctx.fillText(t.v, tx, ty + 40);
      ctx.fillStyle = "#745f2f";
      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      const vW = ctx.measureText(t.v).width;
      ctx.fillText(t.sub, tx + Math.max(96, vW + 10), ty + 38);
    });

    // Footer disclaimer & brand
    ctx.strokeStyle = "#d5ceba";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(64, 514);
    ctx.lineTo(W - 64, 514);
    ctx.stroke();

    ctx.fillStyle = "#1f1f1b";
    ctx.font = "700 22px ui-serif, Georgia, serif";
    ctx.fillText("zerotheai.github.io/lab.html", 64, 558);

    ctx.fillStyle = "#5f5b4e";
    ctx.font = "500 16px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("Descriptive heuristics & Unicode hygiene — NOT an AI detector. Zero uploads; raw text omitted.", 64, 584);

    // Mini brass emblem mark on bottom-right
    ctx.strokeStyle = "#745f2f";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(W - 92, 560, 26, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#b54a33";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(W - 110, 578);
    ctx.lineTo(W - 74, 542);
    ctx.stroke();
  }

  return {
    version: VERSION,
    genres: StyleFingerprint.BASELINES.genres,
    runAll,
    toMarkdown,
    drawShareCard
  };
});
