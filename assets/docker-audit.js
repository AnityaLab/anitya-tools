/**
 * Docker Compose Self-Hosted Security Configuration Auditor (100% Offline Client-Side)
 * Public Brand: AnityaLab (无常) | https://anitya.fun
 */

(() => {
  const SAMPLE_VULNERABLE = `services:
  web:
    image: langgenius/dify-api:latest
    ports:
      - "0.0.0.0:5001:5001"
    privileged: true
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      SECRET_KEY: difyai123456
      DB_PASSWORD: password123
      OPENAI_API_KEY: sk-hardcoded-demo-secret-key-9999

  db:
    image: postgres:15
    ports:
      - "5432:5432"
    environment:
      POSTGRES_PASSWORD: admin

  redis:
    image: redis:7
    ports:
      - "0.0.0.0:6379:6379"

networks:
  app_net:
    driver: bridge
`;

  const SAMPLE_HARDENED = `services:
  web:
    image: langgenius/dify-api:0.15.3
    user: "1000:1000"
    restart: unless-stopped
    ports:
      - "127.0.0.1:5001:5001"
    environment:
      SECRET_KEY: \${DIFY_SECRET_KEY:?required}
      DB_PASSWORD: \${POSTGRES_PASSWORD:?required}
    deploy:
      resources:
        limits:
          memory: 2G
          cpus: "2.0"
    networks:
      - edge_net
      - backend_internal

  db:
    image: postgres:15.10-alpine
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?required}
    deploy:
      resources:
        limits:
          memory: 1G
    networks:
      - backend_internal

  redis:
    image: redis:7.4-alpine
    restart: unless-stopped
    deploy:
      resources:
        limits:
          memory: 512M
    networks:
      - backend_internal

networks:
  edge_net:
    driver: bridge
  backend_internal:
    driver: bridge
    internal: true
`;

  const SENSITIVE_PORTS = new Set([
    '5432', // PostgreSQL
    '3306', // MySQL/MariaDB
    '6379', // Redis
    '27017', // MongoDB
    '9200', // Elasticsearch
    '9300',
    '5672', // RabbitMQ
    '11211', // Memcached
    '2375', // Docker unencrypted API
    '2379', // etcd
    '9000', // MinIO / ClickHouse
  ]);

  const WEAK_SECRET_VALUES = new Set([
    '123456',
    '12345678',
    'password',
    'password123',
    'admin',
    'root',
    'changeme',
    'postgres',
    'secret',
    'difyai123456',
    'redis',
    'test',
    'qwerty',
  ]);

  /**
   * Lightweight structure-aware Docker Compose YAML parser for top-level `services:` and `networks:`.
   */
  function parseComposeYaml(text) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const services = {};
    const networks = {};

    let section = null;
    let curSvc = null;
    let curNet = null;
    let curSvcKey = null;
    let svcIndent = 2;

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      const noComment = rawLine.replace(/(^|\s)#.*$/, '');
      if (!noComment.trim()) continue;

      const indent = noComment.match(/^(\s*)/)[1].length;
      const trimmed = noComment.trim();

      if (indent === 0) {
        if (/^services\s*:/i.test(trimmed)) {
          section = 'services';
          curSvc = null;
          continue;
        }
        if (/^networks\s*:/i.test(trimmed)) {
          section = 'networks';
          curNet = null;
          continue;
        }
        section = null;
        continue;
      }

      if (section === 'networks') {
        if (indent <= 2 && /^[A-Za-z0-9_.-]+\s*:/.test(trimmed)) {
          curNet = trimmed.split(':')[0].trim();
          networks[curNet] = { name: curNet, internal: false, line: i + 1 };
        } else if (curNet && /^internal\s*:\s*true\b/i.test(trimmed)) {
          networks[curNet].internal = true;
        }
        continue;
      }

      if (section === 'services') {
        // Service name line (typically 2 spaces)
        if (indent <= svcIndent && /^[A-Za-z0-9_.-]+\s*:/.test(trimmed) && !trimmed.startsWith('-')) {
          svcIndent = indent;
          curSvc = trimmed.split(':')[0].trim();
          curSvcKey = null;
          services[curSvc] = {
            name: curSvc,
            line: i + 1,
            image: '',
            ports: [],
            environment: [],
            volumes: [],
            capAdd: [],
            privileged: false,
            hasMemLimit: false,
            hasUser: false,
            hasRestart: false,
          };
          continue;
        }

        if (!curSvc) continue;
        const svc = services[curSvc];

        // Service property keys (indent = svcIndent + 2 typically)
        if (indent <= svcIndent + 2 && !trimmed.startsWith('-')) {
          const m = trimmed.match(/^([A-Za-z0-9_.-]+)\s*:(.*)$/);
          if (m) {
            curSvcKey = m[1];
            const val = m[2].trim().replace(/^["']|["']$/g, '');
            if (curSvcKey === 'image') svc.image = val;
            if (curSvcKey === 'privileged' && /^true$/i.test(val)) svc.privileged = true;
            if (curSvcKey === 'mem_limit' && val) svc.hasMemLimit = true;
            if (curSvcKey === 'user' && val) svc.hasUser = true;
            if (curSvcKey === 'restart' && val) svc.hasRestart = true;
          }
          continue;
        }

        // Nested values under current service key
        if (curSvcKey === 'ports' && trimmed.startsWith('-')) {
          const p = trimmed.slice(1).trim().replace(/^["']|["']$/g, '');
          svc.ports.push({ raw: p, line: i + 1 });
        } else if (curSvcKey === 'volumes' && trimmed.startsWith('-')) {
          const v = trimmed.slice(1).trim().replace(/^["']|["']$/g, '');
          svc.volumes.push({ raw: v, line: i + 1 });
        } else if (curSvcKey === 'cap_add' && trimmed.startsWith('-')) {
          const c = trimmed.slice(1).trim().replace(/^["']|["']$/g, '');
          svc.capAdd.push({ raw: c, line: i + 1 });
        } else if (curSvcKey === 'environment') {
          let entry = trimmed.startsWith('-') ? trimmed.slice(1).trim() : trimmed;
          entry = entry.replace(/^["']|["']$/g, '');
          const sepIdx = entry.includes('=') ? entry.indexOf('=') : entry.indexOf(':');
          if (sepIdx > 0) {
            const k = entry.slice(0, sepIdx).trim();
            const v = entry.slice(sepIdx + 1).trim().replace(/^["']|["']$/g, '');
            svc.environment.push({ key: k, value: v, line: i + 1 });
          }
        } else if (curSvcKey === 'deploy') {
          if (/^memory\s*:\s*\S+/i.test(trimmed)) {
            svc.hasMemLimit = true;
          }
        }
      }
    }

    return { services, networks };
  }

  function runAudit(yamlText) {
    const { services, networks } = parseComposeYaml(yamlText);
    const svcList = Object.values(services);
    const netList = Object.values(networks);
    const findings = [];

    for (const svc of svcList) {
      // DCK-001: Exposed DB/Redis/Sensitive ports on 0.0.0.0 or wildcard
      for (const p of svc.ports) {
        const parts = p.raw.split(':');
        let bindHost = '0.0.0.0';
        let containerPort = '';
        if (parts.length === 3) {
          bindHost = parts[0];
          containerPort = parts[2].split('/')[0];
        } else if (parts.length === 2) {
          bindHost = '0.0.0.0';
          containerPort = parts[1].split('/')[0];
        }
        const isLocalOnly = bindHost === '127.0.0.1' || bindHost === '::1' || bindHost === 'localhost';
        if (!isLocalOnly && SENSITIVE_PORTS.has(containerPort)) {
          findings.push({
            id: 'DCK-001',
            severity: 'CRITICAL',
            service: svc.name,
            line: p.line,
            titleZh: `数据库/中间件端口 (${containerPort}) 暴露在公网 0.0.0.0`,
            titleEn: `Sensitive DB/Cache port (${containerPort}) exposed on 0.0.0.0`,
            detailZh: `服务 "${svc.name}" 将敏感端口 ${p.raw} 绑定到了所有网卡，极易遭到公网扫描爆破或勒索加密。`,
            detailEn: `Service "${svc.name}" binds sensitive port ${p.raw} to all interfaces (0.0.0.0), exposing it to internet brute-force.`,
            fix: `ports:\n  - "127.0.0.1:${containerPort}:${containerPort}" # Or remove ports and use internal network`,
          });
        } else if (!isLocalOnly && bindHost === '0.0.0.0' && p.raw.startsWith('0.0.0.0:')) {
          findings.push({
            id: 'DCK-001B',
            severity: 'MEDIUM',
            service: svc.name,
            line: p.line,
            titleZh: `服务端口显式绑定 0.0.0.0 (${p.raw})`,
            titleEn: `Port explicitly bound to 0.0.0.0 (${p.raw})`,
            detailZh: `如前侧已有 Nginx/Caddy 反向代理，建议改为 127.0.0.1 绑定，避免绕过防火墙/WAF（Docker 默认会改写 iptables）。`,
            detailEn: `If fronted by Nginx/Caddy, bind to 127.0.0.1 because Docker bypasses UFW/host firewall rules by default.`,
            fix: `ports:\n  - "127.0.0.1:${parts[1]}:${parts[2]}"`,
          });
        }
      }

      // DCK-002: Privileged mode / Docker socket / dangerous capabilities
      if (svc.privileged) {
        findings.push({
          id: 'DCK-002',
          severity: 'CRITICAL',
          service: svc.name,
          line: svc.line,
          titleZh: `启用了 privileged: true 特权容器模式`,
          titleEn: `Container runs in privileged: true mode`,
          detailZh: `特权容器几乎等同宿主机 root 权限，一旦应用被 RCE 即可直接逃逸接管宿主机。`,
          detailEn: `Privileged containers grant near-full host root access, enabling trivial container escape.`,
          fix: `# Remove privileged: true and grant minimal cap_add only if strictly required\nsecurity_opt:\n  - no-new-privileges:true`,
        });
      }

      for (const v of svc.volumes) {
        if (v.raw.includes('/var/run/docker.sock')) {
          findings.push({
            id: 'DCK-002B',
            severity: 'CRITICAL',
            service: svc.name,
            line: v.line,
            titleZh: `挂载了宿主机 /var/run/docker.sock`,
            titleEn: `Mounts host Docker socket (/var/run/docker.sock)`,
            detailZh: `挂载 Docker Socket 等于把宿主机 root 权限交给容器，建议移除或通过只读 socket-proxy 隔离。`,
            detailEn: `Mounting docker.sock grants full host root control. Remove or isolate behind a read-only socket proxy.`,
            fix: `# Remove /var/run/docker.sock mount or use tecnativa/docker-socket-proxy`,
          });
        }
      }

      for (const cap of svc.capAdd) {
        if (/^(ALL|SYS_ADMIN|NET_ADMIN|SYS_PTRACE)$/i.test(cap.raw)) {
          findings.push({
            id: 'DCK-002C',
            severity: 'HIGH',
            service: svc.name,
            line: cap.line,
            titleZh: `授予了高危 Linux Capability (${cap.raw})`,
            titleEn: `Dangerous Linux capability granted (${cap.raw})`,
            detailZh: `能力 ${cap.raw} 显著扩大容器逃逸攻击面，建议按最小权限原则裁剪。`,
            detailEn: `Capability ${cap.raw} expands container escape surface. Drop unnecessary capabilities.`,
            fix: `cap_drop:\n  - ALL`,
          });
        }
      }

      // DCK-003: Hardcoded secrets / weak default passwords
      for (const env of svc.environment) {
        const isSecretKey = /(PASS|PWD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|ACCESS_KEY)/i.test(env.key);
        const val = env.value;
        const usesEnvSubstitution = /\$\{?[A-Za-z0-9_]+/.test(val);
        if (isSecretKey && val && !usesEnvSubstitution) {
          const isWeak = WEAK_SECRET_VALUES.has(val.toLowerCase()) || val.length < 10;
          findings.push({
            id: 'DCK-003',
            severity: isWeak ? 'CRITICAL' : 'HIGH',
            service: svc.name,
            line: env.line,
            titleZh: isWeak
              ? `硬编码弱口令/默认密钥 (${env.key})`
              : `明文硬编码敏感密钥 (${env.key})`,
            titleEn: isWeak
              ? `Hardcoded weak/default secret (${env.key})`
              : `Hardcoded plaintext secret (${env.key})`,
            detailZh: `环境变量 ${env.key} 直接在 compose 文件中写死明文值，易随 Git 泄露或被弱口令爆破。`,
            detailEn: `Environment variable ${env.key} contains a literal secret instead of referencing an external .env / Docker secret.`,
            fix: `environment:\n  ${env.key}: \${${env.key}:?must_be_set_in_env}`,
          });
        }
      }

      // DCK-005: Missing memory limits
      if (!svc.hasMemLimit) {
        findings.push({
          id: 'DCK-005',
          severity: 'MEDIUM',
          service: svc.name,
          line: svc.line,
          titleZh: `缺少内存资源上限 (deploy.resources.limits.memory)`,
          titleEn: `Missing memory limit (deploy.resources.limits.memory)`,
          detailZh: `服务 "${svc.name}" 未设置内存上限，单容器内存泄漏可触发宿主机 OOM Killer 拖垮整个节点。`,
          detailEn: `Service "${svc.name}" has no memory limit; a leak can OOM-kill the entire host.`,
          fix: `deploy:\n  resources:\n    limits:\n      memory: 1G`,
        });
      }

      // DCK-006: Unpinned :latest image tag
      if (svc.image && (svc.image.endsWith(':latest') || !svc.image.includes(':'))) {
        findings.push({
          id: 'DCK-006',
          severity: 'MEDIUM',
          service: svc.name,
          line: svc.line,
          titleZh: `镜像未锁定具体版本标签 (${svc.image})`,
          titleEn: `Unpinned image tag (${svc.image})`,
          detailZh: `使用 :latest 或省略 tag 会导致重启/重建时拉取未知上游破坏性变更，影响私有化生产稳定性。`,
          detailEn: `Using :latest or omitting a version tag causes non-reproducible deployments.`,
          fix: `image: ${svc.image.split(':')[0]}:<pinned-semver-tag>`,
        });
      }
    }

    // DCK-004: Missing internal: true network isolation when >=2 services exist
    const hasInternalNet = netList.some((n) => n.internal);
    if (svcList.length >= 2 && !hasInternalNet) {
      findings.push({
        id: 'DCK-004',
        severity: 'HIGH',
        service: 'networks',
        line: 1,
        titleZh: `缺少 internal: true 后端网络隔离`,
        titleEn: `Missing internal: true backend network isolation`,
        detailZh: `多服务栈未声明任何 internal: true 私有网络，数据库与缓存容器可直接出网通信，存在横向移动与数据外泄风险。`,
        detailEn: `Multi-service stack declares no internal: true network; DB/cache containers have unrestricted outbound internet access.`,
        fix: `networks:\n  backend_internal:\n    driver: bridge\n    internal: true`,
      });
    }

    // Score calculation (100 base minus weighted deductions)
    let score = 100;
    let crit = 0;
    let high = 0;
    let med = 0;
    for (const f of findings) {
      if (f.severity === 'CRITICAL') {
        crit++;
        score -= 22;
      } else if (f.severity === 'HIGH') {
        high++;
        score -= 14;
      } else {
        med++;
        score -= 6;
      }
    }
    score = Math.max(0, Math.min(100, score));
    const grade =
      score >= 90 ? 'A (Production Ready)' : score >= 75 ? 'B (Good)' : score >= 55 ? 'C (Needs Hardening)' : score >= 30 ? 'D (High Risk)' : 'F (Critical Risk)';

    return { findings, score, grade, crit, high, med, serviceCount: svcList.length };
  }

  let lastResult = null;

  function renderResult(res) {
    lastResult = res;
    const isZh = window.AnityaCommon?.getLang() !== 'en';

    const scoreEl = document.getElementById('audit-score');
    scoreEl.textContent = `${res.score} / 100`;
    scoreEl.style.color =
      res.score >= 85 ? 'var(--ok)' : res.score >= 55 ? 'var(--warn)' : 'var(--danger)';
    document.getElementById('audit-grade').textContent = res.grade;
    document.getElementById('audit-crit-high').textContent = `${res.crit} / ${res.high}`;
    document.getElementById('audit-med').textContent = `${res.med}`;
    document.getElementById('audit-svc-count').textContent = isZh
      ? `已解析 ${res.serviceCount} 个服务`
      : `Parsed ${res.serviceCount} services`;

    const container = document.getElementById('audit-findings');
    container.replaceChildren();

    if (res.findings.length === 0) {
      const okBox = document.createElement('div');
      okBox.className = 'card';
      okBox.style.borderColor = 'var(--ok)';
      okBox.innerHTML = `<span class="pill sev-ok">PASS</span> <strong style="margin-left:6px;">${
        isZh ? '未发现常见高危配置缺陷，符合私有化基础加固标准！' : 'No common high-risk misconfigurations detected!'
      }</strong>`;
      container.appendChild(okBox);
      return;
    }

    const order = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
    const sorted = [...res.findings].sort((a, b) => order[a.severity] - order[b.severity]);

    sorted.forEach((f, idx) => {
      const item = document.createElement('article');
      item.className = 'card';
      item.style.padding = '0.95rem 1.1rem';
      const sevClass =
        f.severity === 'CRITICAL' ? 'sev-critical' : f.severity === 'HIGH' ? 'sev-high' : 'sev-medium';
      const fixId = `fix-snip-${idx}`;
      item.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
          <div>
            <span class="pill ${sevClass}">${f.severity}</span>
            <span class="mono" style="margin-left:6px;color:var(--muted);">${f.id} · ${f.service} (L${f.line})</span>
          </div>
          <span class="copy-wrap">
            <button type="button" class="btn btn-sm" command="--copy" commandfor="${fixId}">${isZh ? '复制修复片段' : 'Copy Fix'}</button>
            <span class="copy-tip" role="status"></span>
          </span>
        </div>
        <div style="font-weight:700;margin-bottom:4px;">${isZh ? f.titleZh : f.titleEn}</div>
        <div style="font-size:0.86rem;color:var(--muted);">${isZh ? f.detailZh : f.detailEn}</div>
        <pre id="${fixId}" class="code-block">${f.fix.replace(/</g, '&lt;')}</pre>
      `;
      container.appendChild(item);
    });
  }

  function exportMarkdownReport() {
    if (!lastResult) return;
    const lines = [
      '# Docker Compose Security Audit Report (AnityaLab)',
      '',
      `- **Score:** ${lastResult.score}/100 (${lastResult.grade})`,
      `- **Services Parsed:** ${lastResult.serviceCount}`,
      `- **Findings:** ${lastResult.crit} Critical, ${lastResult.high} High, ${lastResult.med} Medium`,
      '',
      '| Rule | Severity | Service | Line | Finding |',
      '| --- | --- | --- | --- | --- |',
      ...lastResult.findings.map(
        (f) => `| ${f.id} | ${f.severity} | ${f.service} | L${f.line} | ${f.titleZh} / ${f.titleEn} |`
      ),
      '',
    ];
    window.AnityaCommon?.downloadText(
      lines.join('\n'),
      'docker-compose-security-audit.md',
      'text/markdown;charset=utf-8'
    );
  }

  document.addEventListener('DOMContentLoaded', () => {
    const ta = document.getElementById('compose-input');
    ta.value = SAMPLE_VULNERABLE;

    const execute = () => renderResult(runAudit(ta.value));

    document.getElementById('btn-run-audit').addEventListener('click', execute);
    document.getElementById('btn-sample-vuln').addEventListener('click', () => {
      ta.value = SAMPLE_VULNERABLE;
      execute();
    });
    document.getElementById('btn-sample-hardened').addEventListener('click', () => {
      ta.value = SAMPLE_HARDENED;
      execute();
    });
    document.getElementById('btn-export-md').addEventListener('click', exportMarkdownReport);
    ta.addEventListener('input', execute);

    window.AnityaCommon?.onLangChange(() => {
      if (lastResult) renderResult(lastResult);
    });

    execute();
  });
})();
