/**
 * MetaScrub Pro — Main Application Controller
 * Brand: AnityaLab | https://tools.anitya.fun
 * 100% Offline PWA + Windows 10/11 File Handlers + File System Access API
 */

import {
  ConversionManager,
  FREE_SCRUB_BATCH_LIMIT,
  FREE_RENAME_BATCH_LIMIT,
  buildAuditCertificate,
} from "./lib/conversion.js";
import { inspectFileMetadata, scrubFileLossless, crc32 } from "./lib/metadata-engine.js";
import { buildZipArchive } from "./lib/zip-builder.js";
import { previewBatchRename, buildPowerShellRenameScript } from "./lib/renamer-engine.js";
import { scrubSensitiveText, csvToJson, csvToMarkdownTable } from "./lib/text-scrubber.js";
import { applyRedactionRegionsToCanvas } from "./lib/redactor-engine.js";

const conversion = new ConversionManager();

const state = {
  activeTab: "scrub",
  scrubQueue: [], // [{ id, fileName, bytes, info, cleanedResult }]
  renameFiles: [], // [{ name, bytes, exifDate, camera }]
  redactImage: null,
  redactFileName: "redacted-image.png",
  redactRegions: [],
  dragStart: null,
  dragCurrent: null,
};

// --- DOM Helpers ---
const $ = (id) => document.getElementById(id);

function showStatus(msg, tone = "info") {
  const el = $("live-status");
  el.textContent = msg;
  el.className = `status-banner${tone === "error" ? " is-error" : tone === "ok" ? " is-ok" : ""}`;
  el.hidden = false;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function downloadBlob(bytesOrStr, fileName, mimeType = "application/octet-stream") {
  const blob =
    bytesOrStr instanceof Blob ? bytesOrStr : new Blob([bytesOrStr], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Conversion, Plan Badge & Review Prompt UI ---
function syncConversionUI() {
  const st = conversion.getState();
  const badgeBtn = $("btn-open-pro-modal");
  const badgeText = $("plan-badge-text");
  const trialNote = $("dialog-trial-note");
  const deactivateBtn = $("btn-deactivate-license");
  const reviewBar = $("soft-review-bar");

  if (st.is_pro) {
    badgeBtn.classList.add("is-pro");
    badgeText.textContent = "Pro Licensed · Offline";
    const ord = st.license_payload && st.license_payload.ord ? ` (${st.license_payload.ord})` : "";
    trialNote.textContent = `Active lifetime Pro license verified via Ed25519${ord}.`;
    deactivateBtn.hidden = false;
  } else {
    badgeBtn.classList.remove("is-pro");
    badgeText.textContent =
      st.pro_trial_remaining > 0
        ? `Free · ${st.pro_trial_remaining} Pro Trials Left`
        : "Free · Upgrade to Pro ($12)";
    trialNote.textContent =
      st.pro_trial_remaining > 0
        ? `${st.pro_trial_remaining} free local Pro trial${st.pro_trial_remaining === 1 ? "" : "s"} remaining.`
        : "Free Pro trials used. Unlock lifetime Pro ($12 one-time) with an offline key.";
    deactivateBtn.hidden = true;
  }

  reviewBar.hidden = !st.should_show_review_prompt;
}

function openProModal(reasonText) {
  const dialog = $("pro-dialog");
  if (reasonText) {
    $("pro-dialog-context").textContent = reasonText;
  }
  syncConversionUI();
  if (!dialog.open) dialog.showModal();
}

function gateProFeature(featureName) {
  const access = conversion.requestProAccess(featureName);
  syncConversionUI();
  if (!access.allowed) {
    openProModal(
      `${featureName} requires MetaScrub Pro. You have used all 3 free local Pro trials — unlock lifetime offline Pro once for $12 USD (or ¥9.9 early-bird).`
    );
    return false;
  }
  if (access.mode === "trial") {
    showStatus(
      `Running "${featureName}" using local Pro trial (${access.trialsRemaining} free Pro trial${access.trialsRemaining === 1 ? "" : "s"} left).`,
      "info"
    );
  }
  return true;
}

// --- Tab Navigation (Accessible Roving Tabs) ---
function switchTab(tabKey) {
  state.activeTab = tabKey;
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    const active = btn.dataset.tab === tabKey;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.hidden = panel.id !== `panel-${tabKey}`;
  });
  if (tabKey === "redact" && !state.redactImage) {
    renderSampleRedactCanvas();
  }
}

// --- Panel 1: EXIF & Metadata Scrubber ---
function renderScrubTable() {
  const tbody = $("scrub-table-body");
  tbody.innerHTML = "";

  let highRisks = 0;
  let totalMetaBytes = 0;
  let cleanedCount = 0;

  for (const item of state.scrubQueue) {
    if (item.info.riskLevel === "HIGH") highRisks++;
    totalMetaBytes += item.info.removableBytes || 0;
    if (item.cleanedResult) cleanedCount++;
  }

  $("m-files").textContent = String(state.scrubQueue.length);
  $("m-risks").textContent = String(highRisks);
  $("m-bytes").textContent = formatBytes(totalMetaBytes);
  $("m-cleaned").textContent = String(cleanedCount);

  if (state.scrubQueue.length === 0) {
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    tr.innerHTML =
      '<td colspan="4">Drop photos above or click <strong>Load Sample Files</strong> to inspect hidden GPS, EXIF, and PNG metadata locally.</td>';
    tbody.appendChild(tr);
    return;
  }

  for (const item of state.scrubQueue) {
    const tr = document.createElement("tr");

    // Col 1: File
    const tdFile = document.createElement("td");
    const strong = document.createElement("strong");
    strong.textContent = item.fileName;
    const sub = document.createElement("div");
    sub.className = "hint-text";
    const dims = item.info.width ? ` · ${item.info.width}×${item.info.height}` : "";
    sub.textContent = `${item.info.format} · ${formatBytes(item.bytes.length)}${dims}`;
    tdFile.append(strong, sub);

    // Col 2: Risk
    const tdRisk = document.createElement("td");
    const badge = document.createElement("span");
    const cleaned = Boolean(item.cleanedResult);
    const risk = cleaned ? "CLEAN" : item.info.riskLevel;
    badge.className = `badge ${
      risk === "HIGH" ? "badge-high" : risk === "MEDIUM" ? "badge-medium" : "badge-clean"
    }`;
    badge.textContent = cleaned ? "SCRUBBED" : risk;
    tdRisk.appendChild(badge);

    // Col 3: Findings
    const tdFindings = document.createElement("td");
    if (cleaned) {
      const p = document.createElement("div");
      p.className = "text-ok";
      p.textContent = `Removed ${item.cleanedResult.removedItems.length} metadata items (${formatBytes(item.cleanedResult.removedBytes)}). SHA-256 verified.`;
      tdFindings.appendChild(p);
    } else if (item.info.findings.length === 0) {
      tdFindings.textContent = "No sensitive metadata detected.";
    } else {
      const ul = document.createElement("ul");
      ul.className = "finding-list";
      for (const f of item.info.findings.slice(0, 5)) {
        const li = document.createElement("li");
        li.textContent = `${f.label}: ${f.detail}`;
        ul.appendChild(li);
      }
      tdFindings.appendChild(ul);
    }

    // Col 4: Action
    const tdAct = document.createElement("td");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary btn-sm";
    if (cleaned) {
      btn.textContent = "Download Clean";
      btn.addEventListener("click", () => {
        const outName = item.cleanedResult.outFileName || `clean_${item.fileName}`;
        downloadBlob(item.cleanedResult.cleanedBytes, outName);
      });
    } else {
      btn.textContent = "Scrub Single";
      btn.addEventListener("click", async () => {
        await scrubSingleItem(item);
        conversion.recordSuccessfulAction();
        syncConversionUI();
        renderScrubTable();
        showStatus(`Scrubbed ${item.fileName} losslessly (${formatBytes(item.cleanedResult.removedBytes)} stripped).`, "ok");
      });
    }
    tdAct.appendChild(btn);

    tr.append(tdFile, tdRisk, tdFindings, tdAct);
    tbody.appendChild(tr);
  }
}

async function addFilesToQueue(fileList) {
  let added = 0;
  for (const file of fileList) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const info = inspectFileMetadata(buf, file.name);
    state.scrubQueue.push({
      id: `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
      fileName: file.name,
      bytes: buf,
      info,
      cleanedResult: null,
    });
    state.renameFiles.push({
      name: file.name,
      bytes: buf,
      exifDate: info.dateTaken,
      camera: info.camera,
    });
    added++;
  }
  renderScrubTable();
  renderRenameTable();
  if (added > 0) {
    showStatus(`Loaded ${added} local file${added === 1 ? "" : "s"} for offline inspection.`, "info");
  }
}

async function convertAndScrubViaCanvas(item, targetMime, maxEdge) {
  const blob = new Blob([item.bytes]);
  const bitmap = await createImageBitmap(blob);
  let w = bitmap.width;
  let h = bitmap.height;
  if (maxEdge > 0 && Math.max(w, h) > maxEdge) {
    const scale = maxEdge / Math.max(w, h);
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const outBlob = await new Promise((resolve) => canvas.toBlob(resolve, targetMime, 0.9));
  const outBytes = new Uint8Array(await outBlob.arrayBuffer());
  const ext = targetMime === "image/webp" ? ".webp" : targetMime === "image/jpeg" ? ".jpg" : ".png";
  const base = item.fileName.replace(/\.[^.]+$/, "");
  const losslessRef = await scrubFileLossless(item.bytes, item.fileName, { preserveColorProfile: false });
  return {
    ...losslessRef,
    mode: `canvas-${ext.slice(1)}`,
    cleanedBytes: outBytes,
    afterSize: outBytes.length,
    outFileName: `${base}_clean${ext}`,
  };
}

async function scrubSingleItem(item) {
  const preserveColorProfile = $("opt-preserve-icc").checked;
  const mode = $("opt-output-mode").value;
  const maxEdge = Number($("opt-max-edge").value || 0);

  if (mode === "lossless" && maxEdge === 0) {
    const res = await scrubFileLossless(item.bytes, item.fileName, { preserveColorProfile });
    item.cleanedResult = { ...res, outFileName: `clean_${item.fileName}` };
  } else {
    const mime =
      mode === "convert-webp"
        ? "image/webp"
        : mode === "convert-jpeg"
          ? "image/jpeg"
          : "image/png";
    item.cleanedResult = await convertAndScrubViaCanvas(item, mime, maxEdge);
  }
}

async function runBatchScrub() {
  if (state.scrubQueue.length === 0) {
    showStatus("Queue is empty. Drop images or click Load Sample Files first.", "error");
    return;
  }
  const mode = $("opt-output-mode").value;
  const maxEdge = Number($("opt-max-edge").value || 0);
  const needsPro =
    state.scrubQueue.length > FREE_SCRUB_BATCH_LIMIT || mode !== "lossless" || maxEdge > 0;

  if (needsPro) {
    const reason =
      mode !== "lossless" || maxEdge > 0
        ? "Batch Format Conversion & Resizer"
        : `Unlimited Batch Scrub (${state.scrubQueue.length} files > ${FREE_SCRUB_BATCH_LIMIT} free limit)`;
    if (!gateProFeature(reason)) return;
  }

  let totalStripped = 0;
  for (const item of state.scrubQueue) {
    await scrubSingleItem(item);
    totalStripped += item.cleanedResult.removedBytes || 0;
  }
  conversion.recordSuccessfulAction();
  syncConversionUI();
  renderScrubTable();
  showStatus(
    `Scrubbed ${state.scrubQueue.length} files offline — stripped ${formatBytes(totalStripped)} of hidden metadata.`,
    "ok"
  );
}

async function exportScrubbedZip() {
  if (state.scrubQueue.length === 0) {
    showStatus("Add and scrub files before exporting a clean ZIP bundle.", "error");
    return;
  }
  if (!gateProFeature("Batch Clean .ZIP Export")) return;

  for (const item of state.scrubQueue) {
    if (!item.cleanedResult) await scrubSingleItem(item);
  }
  const entries = state.scrubQueue.map((item) => ({
    name: item.cleanedResult.outFileName || `clean_${item.fileName}`,
    data: item.cleanedResult.cleanedBytes,
  }));
  const audit = buildAuditCertificate(state.scrubQueue.map((i) => i.cleanedResult));
  entries.push({ name: "privacy_audit_certificate.json", data: audit.json });

  const zipBytes = buildZipArchive(entries);
  downloadBlob(zipBytes, "metascrub_clean_bundle.zip", "application/zip");
  conversion.recordSuccessfulAction();
  syncConversionUI();
  renderScrubTable();
  showStatus(`Exported metascrub_clean_bundle.zip (${entries.length} files + SHA-256 audit JSON).`, "ok");
}

async function exportScrubbedToFolder() {
  if (state.scrubQueue.length === 0) {
    showStatus("Add files first before saving to a local Windows folder.", "error");
    return;
  }
  if (!gateProFeature("Direct Local Folder Export")) return;
  if (typeof window.showDirectoryPicker !== "function") {
    showStatus("Direct folder picker requires Chromium/Edge desktop runtime. Use Export Clean .ZIP instead.", "error");
    return;
  }
  try {
    const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    for (const item of state.scrubQueue) {
      if (!item.cleanedResult) await scrubSingleItem(item);
      const outName = item.cleanedResult.outFileName || `clean_${item.fileName}`;
      const fileHandle = await dirHandle.getFileHandle(outName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(item.cleanedResult.cleanedBytes);
      await writable.close();
    }
    conversion.recordSuccessfulAction();
    syncConversionUI();
    renderScrubTable();
    showStatus(`Saved ${state.scrubQueue.length} scrubbed files directly to selected local folder.`, "ok");
  } catch (err) {
    if (err && err.name !== "AbortError") {
      showStatus(`Folder save cancelled or failed: ${err.message}`, "error");
    }
  }
}

async function exportAuditCertificate() {
  if (state.scrubQueue.length === 0) {
    showStatus("Add files first to generate a Privacy Audit Certificate.", "error");
    return;
  }
  if (!gateProFeature("SHA-256 Privacy Audit Certificate")) return;
  for (const item of state.scrubQueue) {
    if (!item.cleanedResult) await scrubSingleItem(item);
  }
  const cert = buildAuditCertificate(state.scrubQueue.map((i) => i.cleanedResult));
  downloadBlob(cert.html, "metascrub_privacy_audit_certificate.html", "text/html");
  conversion.recordSuccessfulAction();
  syncConversionUI();
  renderScrubTable();
  showStatus("Downloaded verifiable SHA-256 Privacy Audit Certificate (HTML).", "ok");
}

// --- Panel 2: Destructive Pixel Redactor ---
function renderRedactCanvas() {
  const canvas = $("redact-canvas");
  const ctx = canvas.getContext("2d");
  if (!state.redactImage) return;

  canvas.width = state.redactImage.width;
  canvas.height = state.redactImage.height;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(state.redactImage, 0, 0);

  applyRedactionRegionsToCanvas(ctx, canvas.width, canvas.height, state.redactRegions);

  if (state.dragStart && state.dragCurrent) {
    ctx.save();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(
      state.dragStart.x,
      state.dragStart.y,
      state.dragCurrent.x - state.dragStart.x,
      state.dragCurrent.y - state.dragStart.y
    );
    ctx.restore();
  }

  $("redact-box-count").textContent = `${state.redactRegions.length} redaction region${
    state.redactRegions.length === 1 ? "" : "s"
  } · Click and drag on the canvas to redact`;
}

function renderSampleRedactCanvas() {
  const off = document.createElement("canvas");
  off.width = 860;
  off.height = 360;
  const ctx = off.getContext("2d");
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, 860, 360);
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(24, 22, 812, 316);
  ctx.fillStyle = "#38bdf8";
  ctx.font = '700 21px "Segoe UI", sans-serif';
  ctx.fillText("Sample Invoice / Support Screenshot (Drag to Redact)", 50, 66);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = '400 16px "Segoe UI", sans-serif';
  ctx.fillText("Customer Email:", 50, 118);
  ctx.fillText("alex.morgan@example-corp.test", 200, 118);
  ctx.fillText("Billing Account:", 50, 160);
  ctx.fillText("4532-0155-8821-9044", 200, 160);
  ctx.fillText("API Secret Key:", 50, 202);
  ctx.fillText("sk-live-98a7bc12df45e67890ab", 200, 202);
  ctx.fillText("Home Location:", 50, 244);
  ctx.fillText("37.7749 N, 122.4194 W", 200, 244);
  ctx.fillStyle = "#94a3b8";
  ctx.font = '400 13.5px "Segoe UI", sans-serif';
  ctx.fillText("Draw boxes with Solid Black, Mosaic Pixelate, or Double-Pass Blur, then click Export Clean PNG.", 50, 304);

  state.redactImage = off;
  state.redactFileName = "sample_invoice_redacted.png";
  state.redactRegions = [
    { x: 192, y: 98, w: 310, h: 30, style: "mosaic" },
    { x: 192, y: 140, w: 230, h: 30, style: "solid" },
    { x: 192, y: 182, w: 310, h: 30, style: "censored" },
  ];
  renderRedactCanvas();
}

function canvasPoint(canvas, evt) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((evt.clientX - rect.left) / rect.width) * canvas.width,
    y: ((evt.clientY - rect.top) / rect.height) * canvas.height,
  };
}

// --- Panel 3: Smart Batch Renamer ---
function getRenameRules() {
  return {
    template: $("rn-template").value,
    find: $("rn-find").value,
    replace: $("rn-replace").value,
    useRegex: $("rn-regex").checked,
    caseMode: $("rn-case").value,
    lowercaseExt: $("rn-lower-ext").checked,
    dedupeCollisions: $("rn-dedupe").checked,
  };
}

function renderRenameTable() {
  const tbody = $("rename-table-body");
  tbody.innerHTML = "";
  if (state.renameFiles.length === 0) {
    tbody.innerHTML =
      '<tr class="empty-row"><td colspan="4">Add files above or click <strong>Load Sample Files</strong> to preview batch renaming rules.</td></tr>';
    return;
  }

  const preview = previewBatchRename(state.renameFiles, getRenameRules());
  if (preview.regexError) {
    showStatus(`Regex error: ${preview.regexError}`, "error");
  }

  for (const row of preview.rows) {
    const tr = document.createElement("tr");
    const tdIdx = document.createElement("td");
    tdIdx.textContent = String(row.index + 1);

    const tdOrig = document.createElement("td");
    tdOrig.className = "mono";
    tdOrig.textContent = row.original;

    const tdNew = document.createElement("td");
    tdNew.className = "mono";
    tdNew.textContent = row.target;

    const tdStatus = document.createElement("td");
    const badge = document.createElement("span");
    if (row.collision) {
      badge.className = "badge badge-high";
      badge.textContent = "COLLISION";
    } else if (row.changed) {
      badge.className = "badge badge-clean";
      badge.textContent = "READY";
    } else {
      badge.className = "badge badge-medium";
      badge.textContent = "UNCHANGED";
    }
    tdStatus.appendChild(badge);
    tr.append(tdIdx, tdOrig, tdNew, tdStatus);
    tbody.appendChild(tr);
  }
}

// --- Panel 4: Text & CSV PII Scrubber ---
function runTextScrub() {
  const src = $("text-input").value;
  if (!src.trim()) {
    showStatus("Paste or load text/CSV/JSON content first.", "error");
    return;
  }
  const res = scrubSensitiveText(src, { mode: $("text-mode").value });
  $("text-output").value = res.cleanedText;
  const breakdown = Object.entries(res.counts)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ");
  $("text-scrub-summary").textContent = `Redacted ${res.totalRedacted} items${breakdown ? ` (${breakdown})` : ""}`;
  conversion.recordSuccessfulAction();
  syncConversionUI();
  showStatus(`Scrubbed ${res.totalRedacted} sensitive items locally.`, "ok");
}

// --- Built-In Synthetic Sample Files (Real JPEG EXIF/GPS + PNG tEXt chunks!) ---
function buildSyntheticJpegWithExifGps() {
  // Minimal valid JPEG with APP1 EXIF containing GPS + Make/Model + DateTime + COM
  const strBytes = (s) => Array.from(new TextEncoder().encode(s));
  const u16LE = (v) => [v & 0xff, (v >> 8) & 0xff];
  const u32LE = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];

  const tiff = [];
  // Header: II, 42, IFD0 at offset 8
  tiff.push(0x49, 0x49, 0x2a, 0x00, ...u32LE(8));

  // IFD0: 4 entries (Make, Model, DateTime, GPSInfoIFDPointer)
  const makeStr = strBytes("ContosoCam\0");
  const modelStr = strBytes("ProPhone 16\0");
  const dateStr = strBytes("2027:01:02 10:15:00\0");

  const ifd0Start = 8;
  const ifd0Size = 2 + 4 * 12 + 4; // 54
  const makeOff = ifd0Start + ifd0Size; // 62
  const modelOff = makeOff + makeStr.length;
  const dateOff = modelOff + modelStr.length;
  const gpsIfdOff = dateOff + dateStr.length;
  const gpsIfdSize = 2 + 4 * 12 + 4;
  const latOff = gpsIfdOff + gpsIfdSize;
  const lonOff = latOff + 24;

  tiff.push(...u16LE(4));
  tiff.push(...u16LE(0x010f), ...u16LE(2), ...u32LE(makeStr.length), ...u32LE(makeOff));
  tiff.push(...u16LE(0x0110), ...u16LE(2), ...u32LE(modelStr.length), ...u32LE(modelOff));
  tiff.push(...u16LE(0x0132), ...u16LE(2), ...u32LE(dateStr.length), ...u32LE(dateOff));
  tiff.push(...u16LE(0x8825), ...u16LE(4), ...u32LE(1), ...u32LE(gpsIfdOff));
  tiff.push(...u32LE(0)); // next IFD

  tiff.push(...makeStr, ...modelStr, ...dateStr);

  // GPS IFD: LatRef 'N', Lat 37d 46m 29s, LonRef 'W', Lon 122d 25m 10s
  tiff.push(...u16LE(4));
  tiff.push(...u16LE(0x0001), ...u16LE(2), ...u32LE(2), 0x4e, 0x00, 0x00, 0x00);
  tiff.push(...u16LE(0x0002), ...u16LE(5), ...u32LE(3), ...u32LE(latOff));
  tiff.push(...u16LE(0x0003), ...u16LE(2), ...u32LE(2), 0x57, 0x00, 0x00, 0x00);
  tiff.push(...u16LE(0x0004), ...u16LE(5), ...u32LE(3), ...u32LE(lonOff));
  tiff.push(...u32LE(0));

  tiff.push(...u32LE(37), ...u32LE(1), ...u32LE(46), ...u32LE(1), ...u32LE(29), ...u32LE(1));
  tiff.push(...u32LE(122), ...u32LE(1), ...u32LE(25), ...u32LE(1), ...u32LE(10), ...u32LE(1));

  const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const app1Len = exifHeader.length + 2;
  const comPayload = strBytes("Captured at private home office");
  const comLen = comPayload.length + 2;

  // Minimal SOF0 (1x1) + SOS + EOI
  const sof0 = [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9];

  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exifHeader,
    0xff, 0xfe, (comLen >> 8) & 0xff, comLen & 0xff, ...comPayload,
    ...sof0,
    ...sos,
  ]);
}

function makePngChunk(typeStr, dataBytes) {
  const typeBytes = new TextEncoder().encode(typeStr);
  const out = new Uint8Array(12 + dataBytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, dataBytes.length, false);
  out.set(typeBytes, 4);
  out.set(dataBytes, 8);
  const crc = crc32(out, 4, 8 + dataBytes.length);
  view.setUint32(8 + dataBytes.length, crc, false);
  return out;
}

function buildSyntheticPngWithMetadata() {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = makePngChunk("IHDR", new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
  const text1 = makePngChunk("tEXt", new TextEncoder().encode("Author\0Internal Finance Team"));
  const text2 = makePngChunk("tEXt", new TextEncoder().encode("Software\0Desktop Capture Studio 4.2"));
  const text3 = makePngChunk("tEXt", new TextEncoder().encode("parameters\0prompt: confidential product mockup v3"));
  const timeChunk = makePngChunk("tIME", new Uint8Array([0x07, 0xeb, 1, 2, 10, 30, 0]));
  const idat = makePngChunk("IDAT", new Uint8Array([0x78, 0x9c, 0x63, 0x60, 0x60, 0x60, 0x00, 0x00, 0x00, 0x04, 0x00, 0x01]));
  const iend = makePngChunk("IEND", new Uint8Array(0));
  const total = sig.length + ihdr.length + text1.length + text2.length + text3.length + timeChunk.length + idat.length + iend.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of [sig, ihdr, text1, text2, text3, timeChunk, idat, iend]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

function loadDemoWorkspace() {
  const jpgBytes = buildSyntheticJpegWithExifGps();
  const pngBytes = buildSyntheticPngWithMetadata();
  const demoSamples = [
    { fileName: "IMG_20270102_HomeOffice.jpg", bytes: jpgBytes },
    { fileName: "Screenshot_Q1_ProductMockup.png", bytes: pngBytes },
    { fileName: "IMG_20270102_ClientSite.jpg", bytes: jpgBytes },
  ];

  state.scrubQueue = demoSamples.map((s, idx) => ({
    id: `demo_${idx}`,
    fileName: s.fileName,
    bytes: s.bytes,
    info: inspectFileMetadata(s.bytes, s.fileName),
    cleanedResult: null,
  }));

  state.renameFiles = state.scrubQueue.map((item) => ({
    name: item.fileName,
    bytes: item.bytes,
    exifDate: item.info.dateTaken,
    camera: item.info.camera,
  }));

  $("text-input").value = [
    "name,email,phone,card,api_key,ip",
    "Alice Chen,alice.chen@example.com,415-555-0192,4242-4242-4242-4242,sk-live-98a7bc12df45e67890ab,192.168.1.42",
    "Bob Lin,bob.lin@corp-demo.org,+86 13800138000,4000-0000-0000-0002,ghp_1234567890abcdefghij12345678,10.0.4.18",
  ].join("\n");

  renderScrubTable();
  renderRenameTable();
  renderSampleRedactCanvas();
  showStatus("Loaded 3 sample binary photos (with real GPS/EXIF & PNG chunks) + sample CSV.", "info");
}

// --- Modern Web Guidance: closedby="any" fallback for browsers without native closedBy ---
function installDialogLightDismissFallback() {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

// --- Windows PWA File Handlers (launchQueue) & Service Worker ---
function registerPwaRuntime() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // File:// or non-SW test context
    });
  }
  if ("launchQueue" in window && typeof window.launchQueue.setConsumer === "function") {
    window.launchQueue.setConsumer(async (launchParams) => {
      if (!launchParams || !launchParams.files || launchParams.files.length === 0) return;
      const files = [];
      for (const handle of launchParams.files) {
        if (typeof handle.getFile === "function") {
          files.push(await handle.getFile());
        }
      }
      if (files.length > 0) await addFilesToQueue(files);
    });
  }
}

// --- Wire Up Events ---
async function init() {
  await conversion.reverifyStoredLicense();
  syncConversionUI();
  installDialogLightDismissFallback();
  registerPwaRuntime();

  // Tabs
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Header & Pro Modal
  $("btn-open-pro-modal").addEventListener("click", () => openProModal());
  $("btn-load-demo").addEventListener("click", loadDemoWorkspace);
  $("btn-scrub-demo-inline").addEventListener("click", loadDemoWorkspace);

  $("license-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = $("license-input").value.trim();
    const res = await conversion.activateLicense(token);
    const fb = $("license-feedback");
    if (res.valid) {
      fb.textContent = "License verified offline via Ed25519! Unlimited Pro unlocked.";
      fb.className = "license-feedback text-ok";
      $("license-input").value = "";
      syncConversionUI();
    } else {
      fb.textContent = `Invalid license key (${res.reason}). Check your MSPRO2. key and retry.`;
      fb.className = "license-feedback text-danger";
    }
  });

  $("btn-deactivate-license").addEventListener("click", () => {
    conversion.deactivateLicense();
    syncConversionUI();
    $("license-feedback").textContent = "License removed from this device.";
  });

  // Soft Review Prompt Dismiss
  $("btn-dismiss-review").addEventListener("click", () => {
    conversion.dismissReviewPrompt();
    syncConversionUI();
  });

  // Panel 1: Dropzone & Buttons
  const dz = $("scrub-dropzone");
  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("is-dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("is-dragover"));
  dz.addEventListener("drop", async (e) => {
    e.preventDefault();
    dz.classList.remove("is-dragover");
    if (e.dataTransfer && e.dataTransfer.files.length) {
      await addFilesToQueue(e.dataTransfer.files);
    }
  });
  $("scrub-file-input").addEventListener("change", async (e) => {
    if (e.target.files.length) await addFilesToQueue(e.target.files);
    e.target.value = "";
  });
  $("btn-scrub-clear").addEventListener("click", () => {
    state.scrubQueue = [];
    renderScrubTable();
    showStatus("Cleared scrub queue.", "info");
  });
  $("btn-scrub-run").addEventListener("click", runBatchScrub);
  $("btn-export-zip").addEventListener("click", exportScrubbedZip);
  $("btn-export-folder").addEventListener("click", exportScrubbedToFolder);
  $("btn-export-audit").addEventListener("click", exportAuditCertificate);

  // Panel 2: Redactor Canvas
  const canvas = $("redact-canvas");
  canvas.addEventListener("pointerdown", (e) => {
    if (!state.redactImage) return;
    canvas.setPointerCapture(e.pointerId);
    state.dragStart = canvasPoint(canvas, e);
    state.dragCurrent = state.dragStart;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!state.dragStart) return;
    state.dragCurrent = canvasPoint(canvas, e);
    renderRedactCanvas();
  });
  canvas.addEventListener("pointerup", (e) => {
    if (!state.dragStart) return;
    const end = canvasPoint(canvas, e);
    const w = end.x - state.dragStart.x;
    const h = end.y - state.dragStart.y;
    if (Math.abs(w) > 6 && Math.abs(h) > 6) {
      state.redactRegions.push({
        x: state.dragStart.x,
        y: state.dragStart.y,
        w,
        h,
        style: $("redact-style").value,
      });
    }
    state.dragStart = null;
    state.dragCurrent = null;
    renderRedactCanvas();
  });

  $("redact-file-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const bitmap = await createImageBitmap(file);
    state.redactImage = bitmap;
    state.redactFileName = `redacted_${file.name.replace(/\.[^.]+$/, "")}.png`;
    state.redactRegions = [];
    renderRedactCanvas();
    e.target.value = "";
  });
  $("btn-redact-undo").addEventListener("click", () => {
    state.redactRegions.pop();
    renderRedactCanvas();
  });
  $("btn-redact-clear").addEventListener("click", () => {
    state.redactRegions = [];
    renderRedactCanvas();
  });
  $("btn-redact-export").addEventListener("click", () => {
    const canvasEl = $("redact-canvas");
    canvasEl.toBlob((blob) => {
      if (!blob) return;
      downloadBlob(blob, state.redactFileName, "image/png");
      conversion.recordSuccessfulAction();
      syncConversionUI();
      showStatus(`Exported destructively redacted ${state.redactFileName} (0 EXIF, 0 watermarks).`, "ok");
    }, "image/png");
  });

  // Panel 3: Batch Renamer
  ["rn-template", "rn-find", "rn-replace", "rn-regex", "rn-case", "rn-lower-ext", "rn-dedupe"].forEach((id) => {
    $(id).addEventListener("input", renderRenameTable);
    $(id).addEventListener("change", renderRenameTable);
  });
  $("rename-file-input").addEventListener("change", async (e) => {
    if (e.target.files.length) await addFilesToQueue(e.target.files);
    e.target.value = "";
  });
  $("btn-rename-ps1").addEventListener("click", () => {
    if (state.renameFiles.length === 0) {
      showStatus("Add files first to generate a PowerShell rename script.", "error");
      return;
    }
    const preview = previewBatchRename(state.renameFiles, getRenameRules());
    if (state.renameFiles.length > FREE_RENAME_BATCH_LIMIT || preview.usesProTokens) {
      if (!gateProFeature("Pro Batch Renamer (EXIF/Regex or >10 files)")) return;
    }
    const script = buildPowerShellRenameScript(preview.rows);
    downloadBlob(script, "metascrub_rename.ps1", "text/plain");
    conversion.recordSuccessfulAction();
    syncConversionUI();
    showStatus("Downloaded reversible Windows PowerShell rename script (metascrub_rename.ps1).", "ok");
  });
  $("btn-rename-zip").addEventListener("click", () => {
    if (state.renameFiles.length === 0) {
      showStatus("Add files first to export a renamed ZIP bundle.", "error");
      return;
    }
    if (!gateProFeature("Batch Renamed .ZIP Export")) return;
    const preview = previewBatchRename(state.renameFiles, getRenameRules());
    const entries = preview.rows.map((r) => ({
      name: r.target,
      data: state.renameFiles[r.index].bytes,
    }));
    const zipBytes = buildZipArchive(entries);
    downloadBlob(zipBytes, "metascrub_renamed_files.zip", "application/zip");
    conversion.recordSuccessfulAction();
    syncConversionUI();
    showStatus(`Exported metascrub_renamed_files.zip (${entries.length} renamed files).`, "ok");
  });

  // Panel 4: Text Scrubber
  $("text-file-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    $("text-input").value = await file.text();
    showStatus(`Loaded ${file.name} locally.`, "info");
    e.target.value = "";
  });
  $("btn-text-scrub").addEventListener("click", runTextScrub);
  $("btn-text-csv-json").addEventListener("click", () => {
    const src = $("text-output").value.trim() || $("text-input").value;
    $("text-output").value = csvToJson(src);
    conversion.recordSuccessfulAction();
    syncConversionUI();
    showStatus("Converted CSV to JSON locally.", "ok");
  });
  $("btn-text-csv-md").addEventListener("click", () => {
    const src = $("text-output").value.trim() || $("text-input").value;
    $("text-output").value = csvToMarkdownTable(src);
    conversion.recordSuccessfulAction();
    syncConversionUI();
    showStatus("Converted CSV to Markdown table locally.", "ok");
  });
  $("btn-text-copy").addEventListener("click", async () => {
    if (!$("text-output").value) return;
    await navigator.clipboard.writeText($("text-output").value);
    showStatus("Copied scrubbed output to clipboard.", "ok");
  });
  $("btn-text-download").addEventListener("click", () => {
    if (!$("text-output").value) return;
    downloadBlob($("text-output").value, "metascrub_cleaned.txt", "text/plain");
    showStatus("Downloaded metascrub_cleaned.txt.", "ok");
  });

  // Support deep link / demo query parameter for automated inspection & screenshots
  const params = new URLSearchParams(window.location.search);
  if (params.get("demo") === "1") {
    loadDemoWorkspace();
  }
  const initialTab = params.get("tab");
  if (initialTab && ["scrub", "redact", "rename", "text"].includes(initialTab)) {
    switchTab(initialTab);
  }
}

init();
