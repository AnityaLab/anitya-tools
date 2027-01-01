# AnityaLab Offline Engineering & Research Toolkit / 无常工程与科研离线工具箱

> **Live Site / 在线访问**: [https://anityalab.github.io/anitya-tools/](https://anityalab.github.io/anitya-tools/)
>
> **Author / 作者**: 无常 / AnityaLab · [anitya.fun](https://anitya.fun) · [Mianbaoduo Store / 面包多小店](https://mbd.pub/o/anityalab) · [GitHub](https://github.com/AnityaLab)

A free, 100% client-side, zero-backend static web toolkit designed for hardware engineers, clinical researchers, DevSecOps engineers, and AppSec teams. Every formula calculation, YAML security audit, and SARIF report parser executes strictly inside your local browser — zero telemetry, zero CDN dependencies, and zero data uploads.

一套永久免费、100% 浏览器本地离线运行的硬核工程与科研计算工具箱，专为硬件工程师、临床科研人员、私有化部署运维与安全研发打造。所有公式求解、Docker Compose 静态体检与 SARIF 报告解析均在本地浏览器瞬间完成，零后端、零外部 CDN、零数据上传。

---

## Included Tools / 内置四合一工具

| # | Tool / 工具 | Live Link / 直达链接 | Highlights / 核心能力 |
|---|---|---|---|
| 1 | **PCB Differential Impedance & IPC-2152 Solver**<br>PCB 差分阻抗 & IPC-2152 载流温升计算器 | [pcb-calc.html](https://anityalab.github.io/anitya-tools/pcb-calc.html) | Hammerstad-Jensen surface microstrip & centered stripline single-ended/differential impedance solver (`Z0`, `Zdiff`, `Zodd/Zeven`, `Er_eff`, propagation delay) with live cross-section SVG, plus IPC-2152 trace width, current capacity, resistance, voltage drop & power loss.<br>内置 Hammerstad-Jensen 微带线/带状线单端与差分阻抗模型（附实时叠层截面图）及 IPC-2152 载流温升、线宽与直流压降计算。 |
| 2 | **Clinical Biostatistics Calculator**<br>临床医学统计速算器 | [clinical-stat.html](https://anityalab.github.io/anitya-tools/clinical-stat.html) | Two-proportion & two-mean sample size estimation (`α`, power, allocation ratio, dropout), plus 2×2 contingency table Pearson Chi-square, Yates correction, exact two-sided Fisher's test, OR/RR with 95% CI, and diagnostic accuracy metrics.<br>支持两组率/两组均数样本量估算（含脱落率与分配比），以及 2×2 四格表 Pearson 卡方、Yates 校正、精确双侧 Fisher 检验、OR/RR 及 95% CI 与敏感度/特异度。 |
| 3 | **Docker Compose Security Auditor**<br>Docker Compose 私有化安全配置体检器 | [docker-audit.html](https://anityalab.github.io/anitya-tools/docker-audit.html) | Instant local static audit for `docker-compose.yml`: detects `0.0.0.0` exposed DB/Redis ports, hardcoded secrets & weak passwords, privileged containers, missing `internal` network isolation, and missing memory limits, with remediation snippets & Markdown export.<br>粘贴 `docker-compose.yml` 即可本地静态体检：检测暴露公网的数据库/Redis 端口、弱口令与硬编码密钥、特权容器、缺少 `internal` 隔离网络与内存限额，并支持导出 Markdown 报告。 |
| 4 | **SARIF 2.1.0 Offline Viewer**<br>SARIF 2.1.0 漏洞报告浏览器离线查看器 | [sarif-viewer.html](https://anityalab.github.io/anitya-tools/sarif-viewer.html) | Drag-and-drop or paste `.sarif` JSON reports from Semgrep, CodeQL, Trivy, or `sarif_audit` for instant severity summaries, rule/keyword filtering, file/line & code-flow inspection, and one-click BOM CSV / Markdown export.<br>支持拖拽或粘贴 Semgrep / CodeQL / Trivy / `sarif_audit` 生成的 `.sarif` 文件，本地解析严重等级仪表盘、规则筛选与代码流追踪，一键导出 BOM CSV 与 Markdown。 |

---

## Features / 设计特性

- **100% Offline & Private / 纯离线隐私安全**: Pure HTML + CSS + vanilla JavaScript with zero third-party CDNs, zero trackers, and zero network requests during computation.
- **Bilingual UI (中文 / EN) / 双语切换**: Instant Chinese/English toggle persisted in `localStorage` (also supports `?lang=en` / `?lang=zh`).
- **Light & Dark Themes / 浅色与深色模式**: Respects system `prefers-color-scheme` with manual override.
- **Zero-Build Static Hosting / 零构建静态部署**: Open `index.html` directly or serve from any static web server / GitHub Pages.

## Local Preview / 本地运行

```bash
git clone https://github.com/AnityaLab/anitya-tools.git
cd anitya-tools
python3 -m http.server 8080
# Open http://localhost:8080/
```

## Ecosystem & Related Projects / 相关开源与工具生态

- **Homepage / 官方主站**: [https://anitya.fun](https://anitya.fun)
- **AnityaLab Store / 面包多工具小店**: [https://mbd.pub/o/anityalab](https://mbd.pub/o/anityalab)
- **TableCleaner Pro Browser Extension**: [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/tablecleaner-pro/) · [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/biiplociipanncckflhokfbiofndlcdn) · [Pro Offline License](https://mbd.pub/o/bread/YZaZm59xZA==)
- **Free MIT Starter Kits on GitHub / 免费 MIT 开源模板仓库**:
  - [agent-rag-eval-starter](https://github.com/AnityaLab/agent-rag-eval-starter) — Offline deterministic Python guardrails & evaluation for AI Agents & RAG
  - [dify-n8n-enterprise-workflows-starter](https://github.com/AnityaLab/dify-n8n-enterprise-workflows-starter) — Enterprise Dify (DSL 0.1.5) + n8n automation workflows starter
  - [clinical-sci-plots-starter](https://github.com/AnityaLab/clinical-sci-plots-starter) — 300 DPI Python/Matplotlib clinical SCI plots (Table 1, Kaplan-Meier, Cox forest)
  - [excel-pdf-offline-toolbox-starter](https://github.com/AnityaLab/excel-pdf-offline-toolbox-starter) — 100% offline local Python Excel & PDF office automation toolbox
  - [playwright-e2e-scaffolds-starter](https://github.com/AnityaLab/playwright-e2e-scaffolds-starter) — Production-grade Python + Playwright E2E testing & QA scaffolds
  - [sci-plot-templates-starter](https://github.com/AnityaLab/sci-plot-templates-starter) — 300 DPI Nature/Science/Cell Python & Matplotlib plotting templates
- **GitHub Organization**: [https://github.com/AnityaLab](https://github.com/AnityaLab) (`sarif_audit`, `eprj3-dfm-lint`, and more)

## License / 开源协议

[MIT License](LICENSE) © 2026 Zhiyang Guo / AnityaLab
