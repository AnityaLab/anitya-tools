/**
 * SARIF 2.1.0 Offline Security Report Viewer
 * Public Brand: AnityaLab (无常) | https://anitya.fun | https://github.com/AnityaLab/sarif_audit
 */

(() => {
  const SAMPLE_SARIF = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'AnityaLab-SAST-Demo',
            version: '2.1.0',
            rules: [
              {
                id: 'PY-SQLI-001',
                name: 'SQLInjection',
                shortDescription: { text: 'Unsanitized user input concatenated into SQL query (CWE-89)' },
                defaultConfiguration: { level: 'error' },
              },
              {
                id: 'SEC-JWT-002',
                name: 'WeakJWTSecret',
                shortDescription: { text: 'Hardcoded weak JWT signing secret (CWE-798)' },
                defaultConfiguration: { level: 'error' },
              },
              {
                id: 'WEB-SSRF-004',
                name: 'UnvalidatedRedirectSSRF',
                shortDescription: { text: 'Outbound HTTP fetch uses unvalidated user URL (CWE-918)' },
                defaultConfiguration: { level: 'warning' },
              },
              {
                id: 'OPS-LOG-009',
                name: 'SensitiveTokenLogged',
                shortDescription: { text: 'Authorization header written to debug logs (CWE-532)' },
                defaultConfiguration: { level: 'note' },
              },
            ],
          },
        },
        results: [
          {
            ruleId: 'PY-SQLI-001',
            level: 'error',
            message: { text: 'User-controlled parameter `order_id` is interpolated directly into cursor.execute() SQL string.' },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: 'src/api/orders.py' },
                  region: {
                    startLine: 84,
                    endLine: 85,
                    snippet: { text: 'cursor.execute(f"SELECT * FROM orders WHERE id = {order_id}")' },
                  },
                },
              },
            ],
            codeFlows: [
              {
                threadFlows: [
                  {
                    locations: [
                      {
                        location: {
                          physicalLocation: {
                            artifactLocation: { uri: 'src/api/orders.py' },
                            region: { startLine: 72 },
                          },
                          message: { text: 'Source: request.args.get("order_id")' },
                        },
                      },
                      {
                        location: {
                          physicalLocation: {
                            artifactLocation: { uri: 'src/api/orders.py' },
                            region: { startLine: 84 },
                          },
                          message: { text: 'Sink: cursor.execute(sql)' },
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            ruleId: 'SEC-JWT-002',
            level: 'error',
            message: { text: 'Fallback JWT signing key "dev-secret-123" is hardcoded in auth middleware.' },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: 'src/auth/jwt_guard.py' },
                  region: {
                    startLine: 19,
                    snippet: { text: 'JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret-123")' },
                  },
                },
              },
            ],
          },
          {
            ruleId: 'WEB-SSRF-004',
            level: 'warning',
            message: { text: 'Webhook preview fetches user-supplied URL without private-IP blocklist check.' },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: 'src/services/webhook.py' },
                  region: {
                    startLine: 112,
                    snippet: { text: 'resp = requests.get(payload["callback_url"], timeout=5)' },
                  },
                },
              },
            ],
          },
          {
            ruleId: 'OPS-LOG-009',
            level: 'note',
            message: { text: 'Full request headers including Bearer token are logged at DEBUG level.' },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: 'src/middleware/audit_log.py' },
                  region: {
                    startLine: 41,
                    snippet: { text: 'logger.debug("Incoming headers: %s", dict(request.headers))' },
                  },
                },
              },
            ],
          },
        ],
      },
    ],
  };

  let parsedFindings = [];
  let toolSummary = '';

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseSarif(obj) {
    if (!obj || !Array.isArray(obj.runs)) {
      throw new Error('Invalid SARIF 2.1.0 document: missing runs[] array');
    }
    const findings = [];
    const tools = [];

    for (const run of obj.runs) {
      const driver = run?.tool?.driver || {};
      const toolName = [driver.name || 'UnknownTool', driver.version || ''].filter(Boolean).join(' ');
      tools.push(toolName);

      const ruleMap = new Map();
      const rules = Array.isArray(driver.rules) ? driver.rules : [];
      rules.forEach((rule, idx) => {
        if (rule?.id) ruleMap.set(rule.id, rule);
        ruleMap.set(idx, rule);
      });

      const results = Array.isArray(run.results) ? run.results : [];
      for (const r of results) {
        const rule = ruleMap.get(r.ruleId) || ruleMap.get(r.ruleIndex) || {};
        const level = (
          r.level ||
          rule?.defaultConfiguration?.level ||
          'warning'
        ).toLowerCase();
        const ruleId = r.ruleId || rule.id || 'UNKNOWN-RULE';
        const loc = r.locations?.[0]?.physicalLocation || {};
        const file = loc.artifactLocation?.uri || '(unknown file)';
        const startLine = loc.region?.startLine ?? '';
        const endLine = loc.region?.endLine ?? '';
        const lineStr = startLine
          ? endLine && endLine !== startLine
            ? `${startLine}-${endLine}`
            : String(startLine)
          : '—';
        const snippet = loc.region?.snippet?.text || '';
        const msg = r.message?.text || r.message?.markdown || rule?.shortDescription?.text || '';

        const flowSteps = [];
        const threadLocs = r.codeFlows?.[0]?.threadFlows?.[0]?.locations || [];
        for (const tl of threadLocs) {
          const p = tl.location?.physicalLocation;
          const stepFile = p?.artifactLocation?.uri || '';
          const stepLine = p?.region?.startLine ? `:${p.region.startLine}` : '';
          const stepMsg = tl.location?.message?.text || '';
          flowSteps.push(`${stepFile}${stepLine}${stepMsg ? ' — ' + stepMsg : ''}`);
        }

        findings.push({
          tool: toolName,
          level: ['error', 'warning', 'note'].includes(level) ? level : 'note',
          ruleId,
          ruleDesc: rule?.shortDescription?.text || '',
          file,
          line: lineStr,
          message: msg,
          snippet,
          flowSteps,
        });
      }
    }

    return { findings, toolSummary: tools.join(', ') };
  }

  function getFiltered() {
    const sev = document.getElementById('filter-sev').value;
    const rule = document.getElementById('filter-rule').value;
    const q = document.getElementById('filter-query').value.trim().toLowerCase();

    return parsedFindings.filter((f) => {
      if (sev !== 'all' && f.level !== sev) return false;
      if (rule !== 'all' && f.ruleId !== rule) return false;
      if (q) {
        const hay = `${f.ruleId} ${f.file} ${f.message} ${f.snippet}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderTable() {
    const filtered = getFiltered();
    document.getElementById('kpi-total').textContent = String(parsedFindings.length);
    document.getElementById('kpi-error').textContent = String(
      parsedFindings.filter((f) => f.level === 'error').length
    );
    document.getElementById('kpi-warning').textContent = String(
      parsedFindings.filter((f) => f.level === 'warning').length
    );
    document.getElementById('kpi-note').textContent = String(
      parsedFindings.filter((f) => f.level === 'note').length
    );
    document.getElementById('kpi-filtered').textContent = `Showing ${filtered.length} / ${parsedFindings.length}`;
    document.getElementById('sarif-tool-meta').textContent = toolSummary
      ? `Scanner: ${toolSummary}`
      : '';

    const tbody = document.getElementById('sarif-tbody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted" style="text-align:center;padding:1.5rem;">No matching findings.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((f) => {
        const sevClass = `sev-${f.level}`;
        const snippetHtml = f.snippet
          ? `<pre class="code-block" style="margin-top:6px;">${escapeHtml(f.snippet)}</pre>`
          : '';
        const flowHtml = f.flowSteps.length
          ? `<details style="margin-top:6px;font-size:0.82rem;"><summary style="cursor:pointer;color:var(--accent);font-weight:600;">Code Flow (${f.flowSteps.length} steps)</summary><ol style="margin:4px 0 0 1.2rem;padding:0;">${f.flowSteps
              .map((s) => `<li class="mono">${escapeHtml(s)}</li>`)
              .join('')}</ol></details>`
          : '';
        return `
          <tr>
            <td><span class="pill ${sevClass}">${escapeHtml(f.level.toUpperCase())}</span></td>
            <td class="mono"><strong>${escapeHtml(f.ruleId)}</strong></td>
            <td class="mono">${escapeHtml(f.file)}:${escapeHtml(f.line)}</td>
            <td>
              <div>${escapeHtml(f.message)}</div>
              ${snippetHtml}
              ${flowHtml}
            </td>
          </tr>`;
      })
      .join('');
  }

  function loadSarifObject(obj) {
    const res = parseSarif(obj);
    parsedFindings = res.findings;
    toolSummary = res.toolSummary;

    const ruleSelect = document.getElementById('filter-rule');
    const uniqueRules = Array.from(new Set(parsedFindings.map((f) => f.ruleId))).sort();
    ruleSelect.innerHTML =
      '<option value="all">All Rules (全部规则)</option>' +
      uniqueRules.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join('');

    renderTable();
  }

  function exportCsv() {
    const rows = getFiltered();
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Level', 'RuleId', 'File', 'Line', 'Message', 'Snippet'].map(esc).join(','),
      ...rows.map((f) =>
        [f.level, f.ruleId, f.file, f.line, f.message, f.snippet].map(esc).join(',')
      ),
    ];
    window.AnityaCommon?.downloadText(
      '\uFEFF' + lines.join('\r\n') + '\r\n',
      'sarif-findings.csv',
      'text/csv;charset=utf-8'
    );
  }

  function exportMarkdown() {
    const rows = getFiltered();
    const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    const lines = [
      `# SARIF 2.1.0 Security Findings (${toolSummary || 'Report'})`,
      '',
      '| Level | Rule ID | Location | Message |',
      '| --- | --- | --- | --- |',
      ...rows.map((f) => `| ${f.level.toUpperCase()} | \`${esc(f.ruleId)}\` | \`${esc(f.file)}:${esc(f.line)}\` | ${esc(f.message)} |`),
      '',
    ];
    window.AnityaCommon?.downloadText(
      lines.join('\n'),
      'sarif-findings.md',
      'text/markdown;charset=utf-8'
    );
  }

  function readFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        loadSarifObject(JSON.parse(String(reader.result || '{}')));
      } catch (err) {
        alert(`Failed to parse SARIF JSON: ${err.message}`);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const dz = document.getElementById('sarif-dropzone');
    const fileInput = document.getElementById('sarif-file-input');

    dz.addEventListener('click', () => fileInput.click());
    dz.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    dz.addEventListener('dragover', (e) => {
      e.preventDefault();
      dz.classList.add('drag-over');
    });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) readFile(file);
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files?.[0]) readFile(fileInput.files[0]);
    });

    document.getElementById('btn-load-sample').addEventListener('click', () => {
      loadSarifObject(SAMPLE_SARIF);
    });
    document.getElementById('btn-toggle-paste').addEventListener('click', () => {
      const box = document.getElementById('paste-box');
      box.hidden = !box.hidden;
    });
    document.getElementById('btn-parse-paste').addEventListener('click', () => {
      try {
        const raw = document.getElementById('sarif-json-input').value;
        loadSarifObject(JSON.parse(raw));
      } catch (err) {
        alert(`Invalid JSON: ${err.message}`);
      }
    });

    document.getElementById('btn-export-csv').addEventListener('click', exportCsv);
    document.getElementById('btn-export-md').addEventListener('click', exportMarkdown);

    ['filter-sev', 'filter-rule', 'filter-query'].forEach((id) => {
      document.getElementById(id).addEventListener('input', renderTable);
      document.getElementById(id).addEventListener('change', renderTable);
    });

    // Load realistic sample by default so first-time visitors see live interactivity immediately
    loadSarifObject(SAMPLE_SARIF);
  });
})();
