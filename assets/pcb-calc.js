/**
 * PCB Differential Impedance (Hammerstad-Jensen 1980 + Stripline) & IPC-2152 Solver
 * Public Brand: AnityaLab (无常) | https://anitya.fun
 */

(() => {
  const ETA0 = 376.730313461; // Free-space wave impedance (Ohms)
  const C0 = 299792458; // Speed of light (m/s)

  /**
   * Hammerstad-Jensen (1980) microstrip single-ended + edge-coupled differential solver.
   */
  function solveMicrostrip(W, S, H, T, Er) {
    const u = W / H;
    const th = T / H;
    const cothSq = Math.pow(1 / Math.tanh(Math.sqrt(6.517 * u)), 2);
    const du1 = (th / Math.PI) * Math.log(1 + (4 * Math.E) / (th * cothSq));
    const dur = 0.5 * (1 + 1 / Math.cosh(Math.sqrt(Er - 1))) * du1;
    const ur = u + dur;

    const a =
      1 +
      (1 / 49) * Math.log((Math.pow(ur, 4) + Math.pow(ur / 52, 2)) / (Math.pow(ur, 4) + 0.432)) +
      (1 / 18.7) * Math.log(1 + Math.pow(ur / 18.1, 3));
    const b = 0.564 * Math.pow((Er - 0.9) / (Er + 3), 0.053);
    const eEff = (Er + 1) / 2 + ((Er - 1) / 2) * Math.pow(1 + 10 / ur, -a * b);

    const fu = 6 + (2 * Math.PI - 6) * Math.exp(-Math.pow(30.666 / ur, 0.7528));
    const z01 = (ETA0 / (2 * Math.PI)) * Math.log(fu / ur + Math.sqrt(1 + Math.pow(2 / ur, 2)));
    const z0 = z01 / Math.sqrt(eEff);

    // Edge-coupled microstrip differential impedance (IPC-2141 / Kirschning approximation)
    const coupling = 0.48 * Math.exp(-0.96 * (S / H));
    const zDiff = 2 * z0 * (1 - coupling);
    const zOdd = zDiff / 2;
    const zEven = (z0 * z0) / zOdd;
    const tpdPsPerMm = (Math.sqrt(eEff) / C0) * 1e9; // ps/mm

    return { z0, zDiff, zOdd, zEven, eEff, tpdPsPerMm };
  }

  /**
   * Centered Stripline single-ended (IPC-2141A / Cohn) & edge-coupled differential solver.
   */
  function solveStripline(W, S, H, T, Er) {
    const B = 2 * H + T; // Total dielectric spacing between ground planes
    const denom = 0.8 * W + T;
    const ratio = (1.9 * B) / denom;
    const z0 = (60 / Math.sqrt(Er)) * Math.log(Math.max(1.05, ratio));

    const coupling = 0.347 * Math.exp(-2.9 * (S / B));
    const zDiff = 2 * z0 * (1 - coupling);
    const zOdd = zDiff / 2;
    const zEven = (z0 * z0) / zOdd;
    const eEff = Er;
    const tpdPsPerMm = (Math.sqrt(eEff) / C0) * 1e9;

    return { z0, zDiff, zOdd, zEven, eEff, tpdPsPerMm, B };
  }

  function renderCrossSectionSvg(topo, W, S, H, T, unit) {
    const isStrip = topo === 'stripline';
    const topPlane = isStrip
      ? '<rect x="20" y="14" width="380" height="14" rx="2" fill="#d97706" opacity="0.85"/><text x="210" y="25" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">GND Plane (Top)</text>'
      : '';
    const traceY = isStrip ? 62 : 42;
    return `
      <svg viewBox="0 0 420 132" width="100%" height="132" role="img" aria-label="PCB Cross Section Diagram" style="display:block;border:1px solid var(--border);border-radius:10px;background:var(--surface-alt);">
        ${topPlane}
        <rect x="20" y="${isStrip ? 28 : 54}" width="380" height="${isStrip ? 74 : 52}" fill="#10b981" opacity="0.18"/>
        <rect x="112" y="${traceY}" width="78" height="14" rx="2" fill="#f59e0b" stroke="#b45309" stroke-width="1"/>
        <rect x="230" y="${traceY}" width="78" height="14" rx="2" fill="#f59e0b" stroke="#b45309" stroke-width="1"/>
        <text x="151" y="${traceY + 11}" text-anchor="middle" fill="#111827" font-size="10" font-weight="700">D+ (W=${W})</text>
        <text x="269" y="${traceY + 11}" text-anchor="middle" fill="#111827" font-size="10" font-weight="700">D- (W=${W})</text>
        <line x1="192" y1="${traceY + 7}" x2="228" y2="${traceY + 7}" stroke="#2563eb" stroke-width="1.5" stroke-dasharray="3 2"/>
        <text x="210" y="${traceY - 4}" text-anchor="middle" fill="#2563eb" font-size="10" font-weight="700">S=${S} ${unit}</text>
        <text x="346" y="${traceY + 26}" text-anchor="middle" fill="var(--muted)" font-size="10">H=${H} ${unit}, T=${T}</text>
        <rect x="20" y="104" width="380" height="16" rx="2" fill="#d97706" opacity="0.85"/>
        <text x="210" y="116" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">Reference GND Plane (Bottom)</text>
      </svg>`;
  }

  function updateImpedance() {
    const topo = document.getElementById('imp-topo').value;
    const unit = document.getElementById('imp-unit').value;
    const Er = Math.max(1.1, parseFloat(document.getElementById('imp-er').value) || 4.2);
    const W = Math.max(0.01, parseFloat(document.getElementById('imp-w').value) || 7.0);
    const S = Math.max(0.01, parseFloat(document.getElementById('imp-s').value) || 6.0);
    const H = Math.max(0.01, parseFloat(document.getElementById('imp-h').value) || 4.0);
    const T = Math.max(0.005, parseFloat(document.getElementById('imp-t').value) || 1.38);

    const res = topo === 'microstrip'
      ? solveMicrostrip(W, S, H, T, Er)
      : solveStripline(W, S, H, T, Er);

    document.getElementById('out-z0').textContent = res.z0.toFixed(2);
    document.getElementById('out-zdiff').textContent = res.zDiff.toFixed(2);
    document.getElementById('out-zoe').textContent = `${res.zOdd.toFixed(1)} / ${res.zEven.toFixed(1)}`;
    document.getElementById('out-eeff').textContent = res.eEff.toFixed(3);
    document.getElementById('out-tpd').textContent = `${res.tpdPsPerMm.toFixed(2)} ps/mm`;
    document.getElementById('pcb-svg-wrap').innerHTML = renderCrossSectionSvg(topo, W, S, H, T, unit);

    const modelName = topo === 'microstrip' ? 'Surface Microstrip (Hammerstad-Jensen 1980)' : 'Centered Stripline (IPC-2141A)';
    document.getElementById('imp-summary').textContent = [
      `Model: ${modelName}`,
      `Geometry: W=${W} ${unit}, S=${S} ${unit}, H=${H} ${unit}, T=${T} ${unit}, Er=${Er}`,
      `Single-Ended Z0   = ${res.z0.toFixed(2)} Ω`,
      `Differential Zdiff= ${res.zDiff.toFixed(2)} Ω  (Zodd=${res.zOdd.toFixed(2)} Ω, Zeven=${res.zEven.toFixed(2)} Ω)`,
      `Effective Er      = ${res.eEff.toFixed(3)}  |  Propagation Delay = ${res.tpdPsPerMm.toFixed(2)} ps/mm`,
    ].join('\n');
  }

  /**
   * IPC-2152 trace width, resistance, voltage drop, and power loss solver.
   */
  function updateIpc2152() {
    const I = Math.max(0.01, parseFloat(document.getElementById('ipc-current').value) || 3.0);
    const dT = Math.max(0.5, parseFloat(document.getElementById('ipc-dt').value) || 10);
    const oz = parseFloat(document.getElementById('ipc-oz').value) || 1.0;
    const layer = document.getElementById('ipc-layer').value;
    const planeFactor = parseFloat(document.getElementById('ipc-plane').value) || 0.72;
    const lenMm = Math.max(0.1, parseFloat(document.getElementById('ipc-len').value) || 100);
    const tAmb = parseFloat(document.getElementById('ipc-tamb').value) || 25;

    // Base IPC conservative constants (k_ext=0.048, k_int=0.024) modulated by IPC-2152 plane thermal modifier
    const k = layer === 'external' ? 0.048 : 0.024;
    const baseAreaMil2 = Math.pow(I / (k * Math.pow(dT, 0.44)), 1 / 0.725);
    const areaMil2 = baseAreaMil2 * planeFactor;

    const thicknessMil = oz * 1.378; // 1 oz = 35 um = 1.378 mil
    const widthMil = areaMil2 / thicknessMil;
    const widthMm = widthMil * 0.0254;
    const areaMm2 = areaMil2 * 0.00064516;

    // Copper resistivity at operating temperature T_op = Tamb + dT
    const tOp = tAmb + dT;
    const rhoCu = 1.724e-8 * (1 + 0.00393 * (tOp - 20)); // Ohm*m
    const areaM2 = areaMm2 * 1e-6;
    const resistanceOhm = (rhoCu * (lenMm / 1000)) / areaM2;
    const vDrop = I * resistanceOhm;
    const powerW = I * I * resistanceOhm;

    document.getElementById('out-wmm').textContent = `${widthMm.toFixed(3)} mm`;
    document.getElementById('out-wmil').textContent = `${widthMil.toFixed(2)} mil`;
    document.getElementById('out-area').textContent = `${areaMil2.toFixed(1)} mil²`;
    document.getElementById('out-vdrop').textContent = `${(vDrop * 1000).toFixed(1)} mV`;
    document.getElementById('out-res').textContent = `R = ${(resistanceOhm * 1000).toFixed(2)} mΩ`;
    document.getElementById('out-pwr').textContent = `${powerW.toFixed(3)} W`;
    document.getElementById('out-top').textContent = `T_op = ${tOp.toFixed(1)} °C`;

    document.getElementById('ipc-summary').textContent = [
      `IPC-2152 Trace Capacity Report (${layer === 'external' ? 'External' : 'Internal'} Layer)`,
      `Inputs: I=${I} A, ΔT=${dT} °C, Copper=${oz} oz (${(oz * 35).toFixed(1)} µm), PlaneFactor=${planeFactor}, L=${lenMm} mm`,
      `Min Trace Width   = ${widthMm.toFixed(3)} mm (${widthMil.toFixed(2)} mil)`,
      `Cross-Section     = ${areaMil2.toFixed(2)} mil² (${areaMm2.toFixed(4)} mm²)`,
      `DC Resistance     = ${(resistanceOhm * 1000).toFixed(2)} mΩ @ ${tOp.toFixed(1)} °C`,
      `Voltage Drop      = ${(vDrop * 1000).toFixed(2)} mV  |  Power Loss = ${powerW.toFixed(3)} W`,
    ].join('\n');
  }

  function initTabs() {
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
  }

  document.addEventListener('DOMContentLoaded', () => {
    initTabs();

    ['imp-topo', 'imp-unit', 'imp-er', 'imp-w', 'imp-s', 'imp-h', 'imp-t'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateImpedance);
      document.getElementById(id).addEventListener('change', updateImpedance);
    });

    ['ipc-current', 'ipc-dt', 'ipc-oz', 'ipc-layer', 'ipc-plane', 'ipc-len', 'ipc-tamb'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateIpc2152);
      document.getElementById(id).addEventListener('change', updateIpc2152);
    });

    document.getElementById('preset-usb90').addEventListener('click', () => {
      document.getElementById('imp-topo').value = 'microstrip';
      document.getElementById('imp-unit').value = 'mil';
      document.getElementById('imp-er').value = '4.2';
      document.getElementById('imp-w').value = '7.0';
      document.getElementById('imp-s').value = '6.0';
      document.getElementById('imp-h').value = '4.0';
      document.getElementById('imp-t').value = '1.38';
      updateImpedance();
    });

    document.getElementById('preset-eth100').addEventListener('click', () => {
      document.getElementById('imp-topo').value = 'microstrip';
      document.getElementById('imp-unit').value = 'mil';
      document.getElementById('imp-er').value = '4.2';
      document.getElementById('imp-w').value = '5.5';
      document.getElementById('imp-s').value = '7.0';
      document.getElementById('imp-h').value = '4.0';
      document.getElementById('imp-t').value = '1.38';
      updateImpedance();
    });

    document.getElementById('preset-rf50').addEventListener('click', () => {
      document.getElementById('imp-topo').value = 'stripline';
      document.getElementById('imp-unit').value = 'mil';
      document.getElementById('imp-er').value = '4.2';
      document.getElementById('imp-w').value = '5.0';
      document.getElementById('imp-s').value = '8.0';
      document.getElementById('imp-h').value = '6.0';
      document.getElementById('imp-t').value = '0.69';
      updateImpedance();
    });

    updateImpedance();
    updateIpc2152();
  });
})();
