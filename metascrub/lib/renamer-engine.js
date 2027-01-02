/**
 * MetaScrub Pro — Smart Batch File Renamer Engine
 * Supports plain/regex find-replace, case transforms, EXIF/date/sequence tokens,
 * Windows filename sanitization, collision detection, and undoable PowerShell scripts.
 */

const WINDOWS_FORBIDDEN_RE = /[<>:"/\\|?*\x00-\x1f]/g;
const WINDOWS_RESERVED_NAMES = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

export function splitFileName(fileName) {
  const clean = String(fileName || "");
  const lastDot = clean.lastIndexOf(".");
  if (lastDot <= 0) return { stem: clean, ext: "" };
  return { stem: clean.slice(0, lastDot), ext: clean.slice(lastDot) };
}

export function sanitizeWindowsStem(stem) {
  let out = String(stem || "")
    .replace(WINDOWS_FORBIDDEN_RE, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!out) out = "file";
  if (WINDOWS_RESERVED_NAMES.has(out.toUpperCase())) {
    out = `${out}_safe`;
  }
  return out;
}

export function applyCaseTransform(text, mode = "keep") {
  if (!mode || mode === "keep") return text;
  if (mode === "lower") return text.toLowerCase();
  if (mode === "upper") return text.toUpperCase();
  if (mode === "kebab") {
    return text
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase();
  }
  if (mode === "snake") {
    return text
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .replace(/[\s-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .toLowerCase();
  }
  if (mode === "title") {
    return text.replace(/\b([a-zA-Z])([a-zA-Z0-9]*)/g, (_, a, b) => a.toUpperCase() + b.toLowerCase());
  }
  return text;
}

function normalizeExifDate(raw) {
  if (!raw) return "";
  const m = String(raw).match(/(\d{4})[:\-/](\d{2})[:\-/](\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

function slugToken(raw) {
  return String(raw || "")
    .trim()
    .replace(WINDOWS_FORBIDDEN_RE, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Preview batch rename rules against a list of files.
 * Each item: { name: string, exifDate?: string, camera?: string }
 */
export function previewBatchRename(items, rules = {}) {
  const {
    template = "{orig}",
    find = "",
    replace = "",
    useRegex = false,
    caseSensitive = false,
    prefix = "",
    suffix = "",
    caseMode = "keep",
    lowercaseExt = true,
    startIndex = 1,
    dedupeCollisions = false,
    today = new Date().toISOString().slice(0, 10),
  } = rules;

  let regexObj = null;
  let regexError = null;
  if (find && useRegex) {
    try {
      regexObj = new RegExp(find, caseSensitive ? "g" : "gi");
    } catch (err) {
      regexError = err.message || "Invalid regular expression";
    }
  }

  const rawTargets = items.map((item, idx) => {
    const { stem: origStem, ext: origExt } = splitFileName(item.name);
    let stem = origStem;

    if (find && !regexError) {
      if (regexObj) {
        stem = stem.replace(regexObj, replace);
      } else if (caseSensitive) {
        stem = stem.split(find).join(replace);
      } else {
        const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        stem = stem.replace(new RegExp(escaped, "gi"), replace);
      }
    }

    const seqNum = startIndex + idx;
    const exifDate = normalizeExifDate(item.exifDate) || today;
    const cameraSlug = slugToken(item.camera || "camera") || "camera";

    let rendered = String(template || "{orig}")
      .replace(/\{orig\}/g, stem)
      .replace(/\{date\}/g, today)
      .replace(/\{exif_date\}/g, exifDate)
      .replace(/\{camera\}/g, cameraSlug)
      .replace(/\{seq(?::(\d+))?\}/g, (_, pad) => {
        const width = pad ? Math.min(8, Math.max(1, Number(pad))) : 3;
        return String(seqNum).padStart(width, "0");
      });

    rendered = `${prefix || ""}${rendered}${suffix || ""}`;
    rendered = applyCaseTransform(rendered, caseMode);
    rendered = sanitizeWindowsStem(rendered);

    const finalExt = lowercaseExt ? origExt.toLowerCase() : origExt;
    const nextName = `${rendered}${finalExt}`;
    return {
      index: idx,
      original: item.name,
      target: nextName,
      changed: nextName !== item.name,
      collision: false,
    };
  });

  // Collision check (Windows NTFS is case-insensitive!)
  const seenCounts = new Map();
  for (const row of rawTargets) {
    const key = row.target.toLowerCase();
    seenCounts.set(key, (seenCounts.get(key) || 0) + 1);
  }

  let collisionCount = 0;
  if (dedupeCollisions) {
    const used = new Set();
    for (const row of rawTargets) {
      let candidate = row.target;
      if (used.has(candidate.toLowerCase())) {
        const { stem, ext } = splitFileName(candidate);
        let n = 1;
        while (used.has(`${stem}-${n}${ext}`.toLowerCase())) n++;
        candidate = `${stem}-${n}${ext}`;
        row.target = candidate;
        row.changed = row.target !== row.original;
      }
      used.add(candidate.toLowerCase());
    }
  } else {
    for (const row of rawTargets) {
      if ((seenCounts.get(row.target.toLowerCase()) || 0) > 1) {
        row.collision = true;
        collisionCount++;
      }
    }
  }

  return {
    rows: rawTargets,
    collisionCount,
    regexError,
    usesProTokens:
      /\{exif_date\}|\{camera\}/.test(String(template || "")) || Boolean(useRegex && find),
  };
}

/**
 * Generate a safe, reversible Windows PowerShell rename script (.ps1)
 * Supports: .\rename_batch.ps1 (apply) and .\rename_batch.ps1 -Rollback (undo)
 */
export function buildPowerShellRenameScript(rows) {
  const escPs = (s) => String(s).replace(/'/g, "''");
  const changed = rows.filter((r) => r.changed && !r.collision);
  const pairs = changed
    .map((r) => `  @{ Src = '${escPs(r.original)}'; Dst = '${escPs(r.target)}' }`)
    .join(",\n");

  return [
    "# MetaScrub Pro — Reversible Windows Batch Rename Script",
    "# Usage:  .\\metascrub_rename.ps1",
    "# Undo:   .\\metascrub_rename.ps1 -Rollback",
    "param([switch]$Rollback)",
    "$ErrorActionPreference = 'Stop'",
    "",
    "$Pairs = @(",
    pairs,
    ")",
    "",
    "if ($Rollback) {",
    "  [array]::Reverse($Pairs)",
    "  foreach ($p in $Pairs) {",
    "    if (Test-Path -LiteralPath $p.Dst) {",
    "      Rename-Item -LiteralPath $p.Dst -NewName $p.Src",
    "      Write-Host \"[UNDO] $($p.Dst) -> $($p.Src)\"",
    "    }",
    "  }",
    "} else {",
    "  foreach ($p in $Pairs) {",
    "    if (Test-Path -LiteralPath $p.Src) {",
    "      Rename-Item -LiteralPath $p.Src -NewName $p.Dst",
    "      Write-Host \"[OK]   $($p.Src) -> $($p.Dst)\"",
    "    } else {",
    "      Write-Warning \"Missing source file: $($p.Src)\"",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
}
