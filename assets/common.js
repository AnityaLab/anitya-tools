/**
 * AnityaLab Free Engineering Toolkit — Shared i18n, Theme & Copy Utilities
 * Brand: 无常 / AnityaLab | https://anitya.fun | https://mbd.pub/o/anityalab
 * 100% offline client-side JavaScript. Zero CDN, zero telemetry.
 */

window.AnityaCommon = (() => {
  const STORAGE_LANG = 'anitya_tools_lang';
  const STORAGE_THEME = 'anitya_tools_theme';
  let currentLang = 'zh';
  const listeners = new Set();

  function detectInitialLang() {
    const urlLang = new URLSearchParams(window.location.search).get('lang');
    if (urlLang === 'en' || urlLang === 'zh') return urlLang;
    const saved = localStorage.getItem(STORAGE_LANG);
    if (saved === 'en' || saved === 'zh') return saved;
    const browserLang = String(navigator.language || '').toLowerCase();
    return browserLang.startsWith('zh') ? 'zh' : 'en';
  }

  function applyTheme(mode) {
    if (mode === 'light' || mode === 'dark') {
      document.documentElement.setAttribute('data-theme', mode);
      localStorage.setItem(STORAGE_THEME, mode);
    } else {
      document.documentElement.removeAttribute('data-theme');
      localStorage.removeItem(STORAGE_THEME);
    }
    const btn = document.getElementById('theme-toggle');
    if (btn) {
      const effective =
        mode ||
        (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      btn.textContent = effective === 'dark' ? '☀' : '☾';
      btn.setAttribute('aria-label', effective === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    }
  }

  function applyI18n() {
    document.documentElement.lang = currentLang === 'zh' ? 'zh-CN' : 'en';
    const langBtn = document.getElementById('lang-toggle');
    if (langBtn) langBtn.textContent = currentLang === 'zh' ? 'EN' : '中文';

    document.querySelectorAll('[data-zh][data-en]').forEach((el) => {
      const val = el.getAttribute(currentLang === 'zh' ? 'data-zh' : 'data-en');
      if (val !== null) el.textContent = val;
    });
    document.querySelectorAll('[data-zh-placeholder][data-en-placeholder]').forEach((el) => {
      const val = el.getAttribute(
        currentLang === 'zh' ? 'data-zh-placeholder' : 'data-en-placeholder'
      );
      if (val !== null) el.setAttribute('placeholder', val);
    });
    listeners.forEach((fn) => fn(currentLang));
  }

  function getLang() {
    return currentLang;
  }

  function onLangChange(fn) {
    listeners.add(fn);
  }

  // Accessible copy button (supports Invoker Commands + click fallback + VoiceOver dedup)
  const copyTimers = new WeakMap();
  let lastCopiedMsg = '';

  function legacyCopy(text) {
    const prev = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    document.body.append(ta);
    ta.select();
    try {
      return document.execCommand('copy');
    } finally {
      ta.remove();
      prev?.focus?.({ preventScroll: true });
    }
  }

  async function copyText(button, text) {
    if (!text) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = legacyCopy(text);
    }
    const tip = button.nextElementSibling;
    clearTimeout(copyTimers.get(button));
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    let msg = ok
      ? currentLang === 'zh'
        ? '已复制'
        : 'Copied'
      : currentLang === 'zh'
        ? '复制失败'
        : 'Copy failed';
    if (msg === lastCopiedMsg) msg += '\u00A0';
    lastCopiedMsg = msg;
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    if (tip && tip.getAttribute('role') === 'status') {
      tip.textContent = '';
      requestAnimationFrame(() => {
        tip.textContent = msg;
      });
    }
    copyTimers.set(
      button,
      setTimeout(() => {
        button.removeAttribute('data-copied');
        button.removeAttribute('data-failed');
        if (tip && tip.getAttribute('role') === 'status') tip.textContent = '';
      }, 2000)
    );
  }

  function bindCopyHandlers() {
    const handleTargetCopy = (button, target) => {
      if (!target) return;
      const text = target.matches('input, textarea')
        ? target.value
        : target.innerText.trim();
      copyText(button, text);
    };

    if ('CommandEvent' in window) {
      document.addEventListener(
        'command',
        (event) => {
          if (event.command === '--copy') {
            handleTargetCopy(event.source, event.target);
          }
        },
        true
      );
    } else {
      document.addEventListener('click', (event) => {
        if (event.defaultPrevented) return;
        const button = event.target.closest('button[command="--copy"]');
        if (!button) return;
        const target = document.getElementById(button.getAttribute('commandfor'));
        handleTargetCopy(button, target);
      });
    }
  }

  function downloadText(content, filename, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function init() {
    currentLang = detectInitialLang();
    const savedTheme = localStorage.getItem(STORAGE_THEME);
    applyTheme(savedTheme);

    const langBtn = document.getElementById('lang-toggle');
    if (langBtn) {
      langBtn.addEventListener('click', () => {
        currentLang = currentLang === 'zh' ? 'en' : 'zh';
        localStorage.setItem(STORAGE_LANG, currentLang);
        applyI18n();
      });
    }

    const themeBtn = document.getElementById('theme-toggle');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme');
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const currentEffective = cur || (prefersDark ? 'dark' : 'light');
        applyTheme(currentEffective === 'dark' ? 'light' : 'dark');
      });
    }

    window
      .matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => {
        if (!localStorage.getItem(STORAGE_THEME)) applyTheme(null);
      });

    bindCopyHandlers();
    applyI18n();
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    getLang,
    onLangChange,
    copyText,
    downloadText,
  };
})();
