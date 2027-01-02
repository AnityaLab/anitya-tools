/**
 * MetaScrub Pro — Local Text / CSV / JSON / Log PII Scrubber & Format Converter
 * 100% offline deterministic detection with Luhn credit-card & CN-ID checksums.
 */

export function isValidLuhn(raw) {
  const digits = String(raw).replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function isValidCnId(raw) {
  const s = String(raw).toUpperCase();
  if (!/^[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dX]$/.test(s)) {
    return false;
  }
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = "10X98765432";
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += (s.charCodeAt(i) - 48) * weights[i];
  }
  return codes[sum % 11] === s[17];
}

function shortDeterministicHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).toUpperCase().padStart(8, "0").slice(0, 6);
}

function maskPartial(value, type) {
  if (type === "EMAIL") {
    const [user, domain] = value.split("@");
    return `${user.slice(0, 1)}***@${domain || "***"}`;
  }
  if (value.length <= 6) return "***";
  return `${value.slice(0, 2)}***${value.slice(-2)}`;
}

const DETECTORS = [
  {
    type: "SECRET",
    regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
  },
  {
    type: "EMAIL",
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    type: "SSN",
    regex: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g,
  },
  {
    type: "CARD",
    regex: /\b(?:\d[ -]?){13,19}\b/g,
    validate: (m) => isValidLuhn(m),
  },
  {
    type: "CN_ID",
    regex: /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g,
    validate: (m) => isValidCnId(m),
  },
  {
    type: "IPV4",
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
  },
  {
    type: "PHONE",
    regex: /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b|\b(?:\+?86[-.\s]?)?1[3-9]\d{9}\b/g,
  },
];

/**
 * Scrub PII and secrets from local text/CSV/JSON/Markdown/Log strings.
 * @param {string} inputText
 * @param {{ mode?: 'tag' | 'mask' | 'token', enabledTypes?: string[], customRegex?: string }} [options]
 */
export function scrubSensitiveText(inputText, options = {}) {
  const mode = options.mode || "tag";
  const enabled = new Set(
    options.enabledTypes || ["SECRET", "EMAIL", "SSN", "CARD", "CN_ID", "IPV4", "PHONE"]
  );

  let text = String(inputText || "");
  const counts = {};
  let totalRedacted = 0;

  const replaceMatch = (match, type) => {
    counts[type] = (counts[type] || 0) + 1;
    totalRedacted++;
    if (mode === "mask") return maskPartial(match, type);
    if (mode === "token") return `[${type}_${shortDeterministicHash(match)}]`;
    return `[REDACTED_${type}]`;
  };

  for (const det of DETECTORS) {
    if (!enabled.has(det.type)) continue;
    text = text.replace(det.regex, (match) => {
      if (det.validate && !det.validate(match)) return match;
      return replaceMatch(match, det.type);
    });
  }

  if (options.customRegex) {
    try {
      const customRe = new RegExp(options.customRegex, "g");
      text = text.replace(customRe, (match) => replaceMatch(match, "CUSTOM"));
    } catch {
      // Invalid custom regex ignored safely
    }
  }

  return {
    cleanedText: text,
    counts,
    totalRedacted,
  };
}

// --- Offline CSV / JSON / Markdown Table Helpers ---
export function parseCsv(csvText) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const s = String(csvText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

export function csvToJson(csvText) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) return "[]";
  const headers = rows[0].map((h, i) => h.trim() || `col_${i + 1}`);
  const objs = rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = r[i] !== undefined ? r[i] : "";
    });
    return obj;
  });
  return JSON.stringify(objs, null, 2);
}

export function csvToMarkdownTable(csvText) {
  const rows = parseCsv(csvText);
  if (rows.length === 0) return "";
  const esc = (c) => String(c || "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const header = `| ${rows[0].map(esc).join(" | ")} |`;
  const sep = `| ${rows[0].map(() => "---").join(" | ")} |`;
  const body = rows.slice(1).map((r) => `| ${rows[0].map((_, i) => esc(r[i] || "")).join(" | ")} |`);
  return [header, sep, ...body].join("\n");
}
