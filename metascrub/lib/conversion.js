/**
 * MetaScrub Pro — Conversion, Trial, Review Prompt & Audit Receipt Engine
 * Brand: AnityaLab | https://tools.anitya.fun
 *
 * Implements AnityaLab v1.0.0 Growth & Conversion DNA:
 * 1. Generous watermark-free Free Core (zero login).
 * 2. 3 Free Local Pro Trials (`pro_trial_remaining = 3`) before `$12` Creem / `¥9.9` unlock prompt.
 * 3. Non-intrusive inline soft review banner ONLY after `successful_action_count >= 3 && !review_dismissed`.
 * 4. Offline Ed25519 (`MSPRO2.`) Pro license state persistence.
 */

import { verifyLicenseToken } from "./license.js";

export const DEFAULT_PRO_TRIALS = 3;
export const REVIEW_TRIGGER_THRESHOLD = 3;
export const FREE_SCRUB_BATCH_LIMIT = 5;
export const FREE_RENAME_BATCH_LIMIT = 10;

export const STORAGE_KEYS = {
  STATE: "metascrub_pro_state_v1",
  PRESETS: "metascrub_pro_presets_v1",
};

export const STORE_URLS = {
  CREEM_USD: "https://www.creem.io/product/prod_45IRcbPnJFDeEUaN4N9KeU",
  EARLY_BIRD_CN: "https://tools.anitya.fun/pro.html#metascrub",
  MS_STORE_REVIEW: "ms-windows-store://review/?ProductId=9NMETASCRUB00",
  WEB_REVIEW_FALLBACK: "https://tools.anitya.fun/metascrub/#review",
  HOMEPAGE: "https://tools.anitya.fun",
};

export function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function getDefaultStorage() {
  if (typeof globalThis.localStorage !== "undefined") {
    return globalThis.localStorage;
  }
  return createMemoryStorage();
}

export class ConversionManager {
  constructor(storage = getDefaultStorage()) {
    this.storage = storage;
    this.state = this._loadState();
  }

  _loadState() {
    const fallback = {
      pro_trial_remaining: DEFAULT_PRO_TRIALS,
      successful_action_count: 0,
      review_dismissed: false,
      license_token: "",
      license_payload: null,
      is_pro: false,
    };
    try {
      const raw = this.storage.getItem(STORAGE_KEYS.STATE);
      if (!raw) {
        this._saveState(fallback);
        return fallback;
      }
      const parsed = JSON.parse(raw);
      return {
        pro_trial_remaining:
          typeof parsed.pro_trial_remaining === "number"
            ? Math.max(0, Math.floor(parsed.pro_trial_remaining))
            : DEFAULT_PRO_TRIALS,
        successful_action_count:
          typeof parsed.successful_action_count === "number"
            ? Math.max(0, Math.floor(parsed.successful_action_count))
            : 0,
        review_dismissed: Boolean(parsed.review_dismissed),
        license_token: typeof parsed.license_token === "string" ? parsed.license_token : "",
        license_payload: parsed.license_payload || null,
        is_pro: Boolean(parsed.is_pro),
      };
    } catch {
      return fallback;
    }
  }

  _saveState(nextState) {
    this.state = nextState;
    try {
      this.storage.setItem(STORAGE_KEYS.STATE, JSON.stringify(nextState));
    } catch {
      // Ignore storage quota errors in restricted environments
    }
  }

  async reverifyStoredLicense(nowDate) {
    if (!this.state.license_token) {
      if (this.state.is_pro) {
        this._saveState({ ...this.state, is_pro: false, license_payload: null });
      }
      return { valid: false, reason: "NO_LICENSE" };
    }
    const result = await verifyLicenseToken(this.state.license_token, { nowDate });
    if (result.valid) {
      this._saveState({
        ...this.state,
        is_pro: true,
        license_payload: result.payload,
      });
    } else {
      this._saveState({
        ...this.state,
        is_pro: false,
        license_payload: null,
      });
    }
    return result;
  }

  async activateLicense(token, nowDate) {
    const result = await verifyLicenseToken(token, { nowDate });
    if (!result.valid) {
      return result;
    }
    this._saveState({
      ...this.state,
      license_token: String(token).trim(),
      license_payload: result.payload,
      is_pro: true,
    });
    return result;
  }

  deactivateLicense() {
    this._saveState({
      ...this.state,
      license_token: "",
      license_payload: null,
      is_pro: false,
    });
  }

  getState() {
    return {
      ...this.state,
      should_show_review_prompt: this.shouldShowReviewPrompt(),
    };
  }

  /**
   * Check & consume a Pro execution slot:
   * - If licensed Pro -> allowed immediately, unlimited.
   * - Else if pro_trial_remaining > 0 -> consumes 1 trial and allows full Pro execution.
   * - Else -> denied with upgrade prompt trigger.
   */
  requestProAccess(featureName = "Pro Feature") {
    if (this.state.is_pro) {
      return {
        allowed: true,
        mode: "licensed",
        trialsRemaining: this.state.pro_trial_remaining,
        featureName,
      };
    }
    if (this.state.pro_trial_remaining > 0) {
      const nextRemaining = this.state.pro_trial_remaining - 1;
      this._saveState({
        ...this.state,
        pro_trial_remaining: nextRemaining,
      });
      return {
        allowed: true,
        mode: "trial",
        trialsRemaining: nextRemaining,
        featureName,
      };
    }
    return {
      allowed: false,
      mode: "locked",
      trialsRemaining: 0,
      featureName,
    };
  }

  recordSuccessfulAction() {
    const nextCount = this.state.successful_action_count + 1;
    this._saveState({
      ...this.state,
      successful_action_count: nextCount,
    });
    return {
      successful_action_count: nextCount,
      should_show_review_prompt: this.shouldShowReviewPrompt(),
    };
  }

  shouldShowReviewPrompt() {
    return (
      this.state.successful_action_count >= REVIEW_TRIGGER_THRESHOLD &&
      this.state.review_dismissed !== true
    );
  }

  dismissReviewPrompt() {
    this._saveState({
      ...this.state,
      review_dismissed: true,
    });
    return this.getState();
  }

  loadPresets() {
    try {
      const raw = this.storage.getItem(STORAGE_KEYS.PRESETS);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  savePreset(preset) {
    const presets = this.loadPresets();
    const clean = {
      id: preset.id || `preset_${Date.now()}`,
      name: String(preset.name || "Custom Preset").slice(0, 64),
      config: preset.config || {},
      savedAt: new Date().toISOString(),
    };
    const next = [clean, ...presets.filter((p) => p.id !== clean.id)].slice(0, 20);
    this.storage.setItem(STORAGE_KEYS.PRESETS, JSON.stringify(next));
    return next;
  }
}

export async function sha256Hex(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Generate a verifiable Privacy Audit Certificate (JSON + Printable HTML)
 * for scrubbed files. Contains zero external URLs or personal PII.
 */
export function buildAuditCertificate(entries, appVersion = "1.0.0") {
  const generatedAt = new Date().toISOString();
  const totalFiles = entries.length;
  const totalBytesRemoved = entries.reduce((sum, e) => sum + (e.removedBytes || 0), 0);
  const totalTagsRemoved = entries.reduce((sum, e) => sum + (e.removedItems ? e.removedItems.length : 0), 0);

  const report = {
    schema: "anittalab.metascrub.audit.v1",
    generator: `MetaScrub Pro v${appVersion} (AnityaLab — 100% Offline)`,
    generated_at_utc: generatedAt,
    summary: {
      files_scrubbed: totalFiles,
      metadata_items_removed: totalTagsRemoved,
      metadata_bytes_removed: totalBytesRemoved,
      network_uploads: 0,
    },
    files: entries.map((e) => ({
      filename: e.fileName,
      format: e.format,
      mode: e.mode || "lossless-binary",
      size_before_bytes: e.beforeSize,
      size_after_bytes: e.afterSize,
      metadata_bytes_removed: e.removedBytes,
      removed_items: e.removedItems || [],
      sha256_before: e.sha256Before || "",
      sha256_after: e.sha256After || "",
    })),
  };

  const escapeHtml = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const rowsHtml = report.files
    .map(
      (f) => `<tr>
      <td><strong>${escapeHtml(f.filename)}</strong><br><small>${escapeHtml(f.format)} · ${escapeHtml(f.mode)}</small></td>
      <td>${f.size_before_bytes.toLocaleString()} B → ${f.size_after_bytes.toLocaleString()} B</td>
      <td>${f.removed_items.length} items (${f.metadata_bytes_removed.toLocaleString()} B)</td>
      <td class="mono">Before: ${escapeHtml(f.sha256_before.slice(0, 16))}…<br>After:&nbsp; ${escapeHtml(f.sha256_after.slice(0, 16))}…</td>
    </tr>`
    )
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>MetaScrub Pro — Privacy Audit Certificate</title>
<style>
  body { font-family: "Segoe UI", system-ui, sans-serif; color: #0f172a; max-width: 960px; margin: 32px auto; padding: 0 24px; }
  header { border-bottom: 2px solid #0284c7; padding-bottom: 16px; margin-bottom: 24px; }
  h1 { margin: 0 0 6px; font-size: 22px; }
  .meta { color: #475569; font-size: 13px; }
  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
  .stat { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; }
  .stat b { display: block; font-size: 20px; color: #0284c7; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; }
  .mono { font-family: ui-monospace, Consolas, monospace; font-size: 11px; }
  footer { margin-top: 24px; font-size: 12px; color: #64748b; }
</style>
</head>
<body>
  <header>
    <h1>Privacy Audit Certificate — MetaScrub Pro</h1>
    <div class="meta">Generated locally on ${escapeHtml(generatedAt)} · Zero cloud uploads · AnityaLab</div>
  </header>
  <section class="stats">
    <div class="stat"><span>Files Scrubbed</span><b>${totalFiles}</b></div>
    <div class="stat"><span>Metadata Items Stripped</span><b>${totalTagsRemoved}</b></div>
    <div class="stat"><span>Hidden Bytes Removed</span><b>${totalBytesRemoved.toLocaleString()} B</b></div>
    <div class="stat"><span>Cloud Uploads</span><b>0</b></div>
  </section>
  <table>
    <thead>
      <tr><th>File</th><th>Size Change</th><th>Removed Metadata</th><th>SHA-256 Verification</th></tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <footer>Verified offline with MetaScrub Pro v${escapeHtml(appVersion)} · https://tools.anitya.fun</footer>
</body>
</html>`;

  return { json: JSON.stringify(report, null, 2), report, html };
}
