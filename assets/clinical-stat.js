/**
 * Clinical Biostatistics Calculator — Exact Fisher's Test, Chi-Square, OR/RR & Sample Size
 * Public Brand: AnityaLab (无常) | https://anitya.fun
 */

(() => {
  // Acklam's high-precision inverse standard normal CDF (error < 1.15e-9)
  function normInv(p) {
    if (p <= 0 || p >= 1) return NaN;
    const a = [
      -3.969683028665376e1,
      2.209460984245205e2,
      -2.759285104469687e2,
      1.383577518672690e2,
      -3.066479806614716e1,
      2.506628277459239e0,
    ];
    const b = [
      -5.447609879822406e1,
      1.615858368580409e2,
      -1.556989798598866e2,
      6.680131188771972e1,
      -1.328068155288572e1,
    ];
    const c = [
      -7.784894002430293e-3,
      -3.223964580411365e-1,
      -2.400758277161838e0,
      -2.549732539343734e0,
      4.374664141464968e0,
      2.938163982698783e0,
    ];
    const d = [
      7.784695709041462e-3,
      3.224671290700398e-1,
      2.445134137142996e0,
      3.754408661907416e0,
    ];
    const plow = 0.02425;
    const phigh = 1 - plow;
    let q, r;
    if (p < plow) {
      q = Math.sqrt(-2 * Math.log(p));
      return (
        (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
      );
    }
    if (p <= phigh) {
      q = p - 0.5;
      r = q * q;
      return (
        ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
        (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
      );
    }
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }

  // Complementary error function erfc(x) (Abramowitz & Stegun 7.1.26)
  function erfc(x) {
    const z = Math.abs(x);
    const t = 1 / (1 + 0.5 * z);
    const r =
      t *
      Math.exp(
        -z * z -
          1.26551223 +
          t *
            (1.00002368 +
              t *
                (0.37409196 +
                  t *
                    (0.09678418 +
                      t *
                        (-0.18628806 +
                          t *
                            (0.27886807 +
                              t *
                                (-1.13520398 +
                                  t *
                                    (1.48851587 +
                                      t * (-0.82215223 + t * 0.17087277))))))))
      );
    return x >= 0 ? r : 2 - r;
  }

  // Chi-square df=1 right-tail p-value
  function chiSquareDf1P(chi2) {
    if (chi2 <= 0) return 1.0;
    return erfc(Math.sqrt(chi2 / 2));
  }

  // Log-factorial cache for exact hypergeometric / Fisher probabilities
  const logFactCache = [0, 0];
  function logFact(n) {
    for (let i = logFactCache.length; i <= n; i++) {
      logFactCache[i] = logFactCache[i - 1] + Math.log(i);
    }
    return logFactCache[n];
  }

  function hypergeomProb(a, b, c, d) {
    const r1 = a + b;
    const r2 = c + d;
    const c1 = a + c;
    const c2 = b + d;
    const N = r1 + r2;
    const logP =
      logFact(r1) +
      logFact(r2) +
      logFact(c1) +
      logFact(c2) -
      logFact(N) -
      logFact(a) -
      logFact(b) -
      logFact(c) -
      logFact(d);
    return Math.exp(logP);
  }

  function fisherExactTwoSided(a, b, c, d) {
    const r1 = a + b;
    const c1 = a + c;
    const N = a + b + c + d;
    if (N === 0) return 1.0;
    const minA = Math.max(0, r1 + c1 - N);
    const maxA = Math.min(r1, c1);
    const pObs = hypergeomProb(a, b, c, d);
    const tol = pObs * (1 + 1e-11);
    let pSum = 0;
    for (let x = minA; x <= maxA; x++) {
      const p = hypergeomProb(x, r1 - x, c1 - x, N - r1 - c1 + x);
      if (p <= tol) pSum += p;
    }
    return Math.min(1.0, pSum);
  }

  function formatP(p) {
    if (!Number.isFinite(p)) return '—';
    if (p < 0.0001) return '< 0.0001';
    return p.toFixed(4);
  }

  function update2x2() {
    const a = Math.max(0, Math.round(parseFloat(document.getElementById('cell-a').value) || 0));
    const b = Math.max(0, Math.round(parseFloat(document.getElementById('cell-b').value) || 0));
    const c = Math.max(0, Math.round(parseFloat(document.getElementById('cell-c').value) || 0));
    const d = Math.max(0, Math.round(parseFloat(document.getElementById('cell-d').value) || 0));

    const r1 = a + b;
    const r2 = c + d;
    const c1 = a + c;
    const c2 = b + d;
    const N = r1 + r2;

    if (N === 0 || r1 === 0 || r2 === 0 || c1 === 0 || c2 === 0) {
      document.getElementById('out-chi2').textContent = '—';
      document.getElementById('out-chi2-p').textContent = 'Empty marginal total';
      return;
    }

    const denom = r1 * r2 * c1 * c2;
    const diff = a * d - b * c;
    const chi2 = (N * diff * diff) / denom;
    const chi2P = chiSquareDf1P(chi2);

    const yatesNum = Math.max(0, Math.abs(diff) - N / 2);
    const yatesChi2 = (N * yatesNum * yatesNum) / denom;
    const yatesP = chiSquareDf1P(yatesChi2);

    const fisherP = N <= 50000 ? fisherExactTwoSided(a, b, c, d) : NaN;

    // OR & 95% CI (Haldane-Anscombe 0.5 correction if any cell is 0)
    const hasZero = a === 0 || b === 0 || c === 0 || d === 0;
    const aa = hasZero ? a + 0.5 : a;
    const bb = hasZero ? b + 0.5 : b;
    const cc = hasZero ? c + 0.5 : c;
    const dd = hasZero ? d + 0.5 : d;
    const orVal = (aa * dd) / (bb * cc);
    const seLogOr = Math.sqrt(1 / aa + 1 / bb + 1 / cc + 1 / dd);
    const orLow = Math.exp(Math.log(orVal) - 1.959964 * seLogOr);
    const orHigh = Math.exp(Math.log(orVal) + 1.959964 * seLogOr);

    // RR & 95% CI
    const pExp = aa / (aa + bb);
    const pCtrl = cc / (cc + dd);
    const rrVal = pExp / pCtrl;
    const seLogRr = Math.sqrt(1 / aa - 1 / (aa + bb) + 1 / cc - 1 / (cc + dd));
    const rrLow = Math.exp(Math.log(rrVal) - 1.959964 * seLogRr);
    const rrHigh = Math.exp(Math.log(rrVal) + 1.959964 * seLogRr);

    const minExpected = Math.min((r1 * c1) / N, (r1 * c2) / N, (r2 * c1) / N, (r2 * c2) / N);
    const sens = a / c1;
    const spec = d / c2;
    const ppv = a / r1;
    const npv = d / r2;

    document.getElementById('out-chi2').textContent = chi2.toFixed(3);
    document.getElementById('out-chi2-p').textContent = `p = ${formatP(chi2P)}`;
    document.getElementById('out-fisher-p').textContent = formatP(fisherP);
    document.getElementById('out-yates-p').textContent = `Yates χ²=${yatesChi2.toFixed(2)}, p=${formatP(yatesP)}`;
    document.getElementById('out-or').textContent = orVal.toFixed(3);
    document.getElementById('out-or-ci').textContent = `95% CI: ${orLow.toFixed(2)} – ${orHigh.toFixed(2)}${hasZero ? ' (+0.5)' : ''}`;
    document.getElementById('out-rr').textContent = rrVal.toFixed(3);
    document.getElementById('out-rr-ci').textContent = `95% CI: ${rrLow.toFixed(2)} – ${rrHigh.toFixed(2)}`;

    const tbody = document.getElementById('diag-tbody');
    const isZh = window.AnityaCommon?.getLang() !== 'en';
    const rows = [
      [isZh ? '暴露/治疗组事件率 (a / (a+b))' : 'Exposed Event Rate', `${((a / r1) * 100).toFixed(2)}%`, `${a} / ${r1}`],
      [isZh ? '对照组事件率 (c / (c+d))' : 'Control Event Rate', `${((c / r2) * 100).toFixed(2)}%`, `${c} / ${r2}`],
      [isZh ? '最小理论频数 (E_min)' : 'Min Expected Count', minExpected.toFixed(2), minExpected < 5 ? (isZh ? '建议优先报告 Fisher 精确检验' : 'Prefer Fisher exact test (E < 5)') : (isZh ? '满足 Pearson 卡方条件' : 'Pearson Chi-square valid')],
      [isZh ? '敏感度 Sensitivity / 特异度 Specificity' : 'Sensitivity / Specificity', `${(sens * 100).toFixed(1)}% / ${(spec * 100).toFixed(1)}%`, `a/(a+c) · d/(b+d)`],
      [isZh ? '阳性预测值 PPV / 阴性预测值 NPV' : 'PPV / NPV', `${(ppv * 100).toFixed(1)}% / ${(npv * 100).toFixed(1)}%`, `a/(a+b) · d/(c+d)`],
    ];
    tbody.innerHTML = rows
      .map(
        ([k, v, n]) =>
          `<tr><td>${k}</td><td class="mono"><strong>${v}</strong></td><td class="muted">${n}</td></tr>`
      )
      .join('');

    document.getElementById('stat-2x2-summary').textContent = [
      `2×2 Table: a=${a}, b=${b}, c=${c}, d=${d} (Total N=${N})`,
      `Event Rate: Group1=${a}/${r1} (${((a / r1) * 100).toFixed(1)}%) vs Group2=${c}/${r2} (${((c / r2) * 100).toFixed(1)}%)`,
      `Pearson χ² = ${chi2.toFixed(3)}, p = ${formatP(chi2P)} | Yates χ² = ${yatesChi2.toFixed(3)}, p = ${formatP(yatesP)}`,
      `Fisher's Exact Test (two-sided): p = ${formatP(fisherP)} (min expected count = ${minExpected.toFixed(2)})`,
      `OR = ${orVal.toFixed(3)} (95% CI: ${orLow.toFixed(2)}–${orHigh.toFixed(2)}) | RR = ${rrVal.toFixed(3)} (95% CI: ${rrLow.toFixed(2)}–${rrHigh.toFixed(2)})`,
    ].join('\n');
  }

  function updateSampleSize() {
    const mode = document.getElementById('ss-mode').value;
    document.getElementById('ss-prop-fields').hidden = mode !== 'proportion';
    document.getElementById('ss-mean-fields').hidden = mode !== 'mean';

    const alpha = parseFloat(document.getElementById('ss-alpha').value) || 0.05;
    const power = parseFloat(document.getElementById('ss-power').value) || 0.80;
    const kappa = Math.max(0.1, parseFloat(document.getElementById('ss-ratio').value) || 1.0);
    const dropout = Math.min(0.8, Math.max(0, (parseFloat(document.getElementById('ss-dropout').value) || 0) / 100));

    const zAlpha = normInv(1 - alpha / 2);
    const zBeta = normInv(power);

    let n1 = 0;
    let descLine = '';

    if (mode === 'proportion') {
      const p1 = Math.min(0.999, Math.max(0.001, parseFloat(document.getElementById('ss-p1').value) || 0.65));
      const p2 = Math.min(0.999, Math.max(0.001, parseFloat(document.getElementById('ss-p2').value) || 0.45));
      const delta = Math.abs(p1 - p2);
      if (delta < 1e-6) {
        document.getElementById('out-ss-groups').textContent = '∞';
        return;
      }
      const pBar = (p1 + kappa * p2) / (1 + kappa);
      const term1 = zAlpha * Math.sqrt((1 + 1 / kappa) * pBar * (1 - pBar));
      const term2 = zBeta * Math.sqrt(p1 * (1 - p1) + (p2 * (1 - p2)) / kappa);
      n1 = Math.ceil(Math.pow(term1 + term2, 2) / (delta * delta));
      descLine = `Two-Proportion Test: p1=${p1}, p2=${p2}, |Δp|=${delta.toFixed(3)}`;
    } else {
      const diff = Math.max(1e-6, parseFloat(document.getElementById('ss-diff').value) || 5.0);
      const sd = Math.max(1e-6, parseFloat(document.getElementById('ss-sd').value) || 10.0);
      n1 = Math.ceil(((1 + 1 / kappa) * sd * sd * Math.pow(zAlpha + zBeta, 2)) / (diff * diff));
      descLine = `Two-Mean Test: |μ1-μ2|=${diff}, σ=${sd}, Cohen's d=${(diff / sd).toFixed(3)}`;
    }

    const n2 = Math.ceil(kappa * n1);
    const total = n1 + n2;
    const adjN1 = Math.ceil(n1 / (1 - dropout));
    const adjN2 = Math.ceil(n2 / (1 - dropout));
    const adjTotal = adjN1 + adjN2;

    document.getElementById('out-ss-groups').textContent = `${n1} / ${n2}`;
    document.getElementById('out-ss-total').textContent = `${total}`;
    document.getElementById('out-ss-z').textContent = `Z(α/2)=${zAlpha.toFixed(3)}, Z(β)=${zBeta.toFixed(3)}`;
    document.getElementById('out-ss-adj').textContent = `${adjTotal}`;
    document.getElementById('out-ss-adj-split').textContent = `n1=${adjN1}, n2=${adjN2} (${(dropout * 100).toFixed(0)}% dropout)`;

    document.getElementById('ss-summary').textContent = [
      descLine,
      `Parameters: two-sided α=${alpha}, Power (1-β)=${(power * 100).toFixed(0)}%, Allocation κ=${kappa}`,
      `Baseline Required Sample Size: n1 = ${n1}, n2 = ${n2}, Total N = ${total}`,
      `Accounting for ${(dropout * 100).toFixed(0)}% dropout: n1 = ${adjN1}, n2 = ${adjN2}, Total Enrollment = ${adjTotal}`,
    ].join('\n');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const tabs = document.querySelectorAll('.tablist [role="tab"]');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const panelId = tab.getAttribute('data-panel');
        tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
        document.querySelectorAll('main [role="tabpanel"]').forEach((p) => {
          p.hidden = p.id !== panelId;
        });
      });
    });

    ['cell-a', 'cell-b', 'cell-c', 'cell-d'].forEach((id) => {
      document.getElementById(id).addEventListener('input', update2x2);
    });

    ['ss-mode', 'ss-p1', 'ss-p2', 'ss-diff', 'ss-sd', 'ss-alpha', 'ss-power', 'ss-ratio', 'ss-dropout'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateSampleSize);
      document.getElementById(id).addEventListener('change', updateSampleSize);
    });

    document.getElementById('preset-rct').addEventListener('click', () => {
      document.getElementById('cell-a').value = '32';
      document.getElementById('cell-b').value = '18';
      document.getElementById('cell-c').value = '15';
      document.getElementById('cell-d').value = '35';
      update2x2();
    });

    document.getElementById('preset-small').addEventListener('click', () => {
      document.getElementById('cell-a').value = '9';
      document.getElementById('cell-b').value = '1';
      document.getElementById('cell-c').value = '2';
      document.getElementById('cell-d').value = '8';
      update2x2();
    });

    window.AnityaCommon?.onLangChange(() => update2x2());
    update2x2();
    updateSampleSize();
  });
})();
