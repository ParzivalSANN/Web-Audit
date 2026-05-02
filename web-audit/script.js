/* ============================================================
   UX Audit — Bookmarklet / Console Script
   Bir siteyi gezerken eleman seç, not yaz, sonunda export et.
   ============================================================ */

(function () {
  'use strict';

  const STORAGE_KEY = 'uxAuditNotes_v1';
  const API_KEY_STORAGE = 'uxAuditApiKey_v1';
  const VERIFY_MODEL = 'claude-sonnet-4-5';

  // Singleton: ikinci kez çalıştırılırsa toggle et
  if (window.__uxAuditTool) {
    window.__uxAuditTool.toggle();
    return;
  }

  // ===== State =====
  let selectionMode = false;
  let highlightedEl = null;
  let savedFocus = null;
  let loadingH2C = false;
  let verifyingIds = new Set();

  // ===== Storage =====
  const loadNotes = () => {
    try {
      const arr = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      // Migration: eski notlara status ve verifyHistory ekle
      return arr.map(n => ({
        ...n,
        status: n.status || 'open',
        verifyHistory: n.verifyHistory || []
      }));
    } catch { return []; }
  };
  const saveNotes = (notes) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
      return true;
    } catch (e) {
      showToast('Storage doldu! Export edip temizle.', 3000);
      return false;
    }
  };
  const updateNote = (id, patch) => {
    const notes = loadNotes();
    const idx = notes.findIndex(n => n.id === id);
    if (idx === -1) return null;
    notes[idx] = { ...notes[idx], ...patch };
    saveNotes(notes);
    renderNotes();
    return notes[idx];
  };
  const getApiKey = () => localStorage.getItem(API_KEY_STORAGE) || '';
  const setApiKeyStored = (k) => localStorage.setItem(API_KEY_STORAGE, k);
  const generateId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  const getSelector = (el) => {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + el.id;
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 5 && cur.tagName !== 'BODY') {
      let part = cur.tagName.toLowerCase();
      if (cur.className && typeof cur.className === 'string') {
        const cls = cur.className.trim().split(/\s+/).slice(0, 2).join('.');
        if (cls) part += '.' + cls;
      }
      const parent = cur.parentNode;
      if (parent) {
        const sibs = Array.from(parent.children).filter(c => c.tagName === cur.tagName);
        if (sibs.length > 1) part += `:nth-of-type(${sibs.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = cur.parentNode;
    }
    return parts.join(' > ');
  };

  // ===== Source Detection (React / Vue / Angular dev mode) =====
  function detectSource(el) {
    try {
      return detectReactSource(el) || detectVueSource(el) || detectAngularSource(el);
    } catch (e) {
      console.warn('Source detection failed:', e);
      return null;
    }
  }

  function detectReactSource(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const fiberKey = Object.keys(cur).find(k =>
        k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
      );
      if (fiberKey) {
        let fiber = cur[fiberKey];
        let componentName = null;
        while (fiber) {
          if (!componentName && typeof fiber.type === 'function') {
            componentName = fiber.type.displayName || fiber.type.name || null;
          }
          if (fiber._debugSource && fiber._debugSource.fileName) {
            return {
              framework: 'react',
              fileName: fiber._debugSource.fileName,
              lineNumber: fiber._debugSource.lineNumber || 1,
              columnNumber: fiber._debugSource.columnNumber || 1,
              componentName: componentName
            };
          }
          fiber = fiber.return;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function detectVueSource(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      // Vue 3
      if (cur.__vueParentComponent) {
        let comp = cur.__vueParentComponent;
        while (comp) {
          const file = comp.type && comp.type.__file;
          if (file && file.includes('/')) {
            return {
              framework: 'vue',
              fileName: file,
              lineNumber: 1,
              columnNumber: 1,
              componentName: comp.type.name || comp.type.__name || null
            };
          }
          comp = comp.parent;
        }
      }
      // Vue 2
      if (cur.__vue__) {
        let vm = cur.__vue__;
        while (vm) {
          if (vm.$options && vm.$options.__file) {
            return {
              framework: 'vue',
              fileName: vm.$options.__file,
              lineNumber: 1,
              columnNumber: 1,
              componentName: vm.$options.name || vm.$options._componentTag || null
            };
          }
          vm = vm.$parent;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function detectAngularSource(el) {
    if (typeof window.ng !== 'object' || !window.ng || typeof window.ng.getComponent !== 'function') {
      return null;
    }
    let cur = el;
    while (cur && cur.nodeType === 1) {
      try {
        const comp = window.ng.getComponent(cur);
        if (comp && comp.constructor && comp.constructor.name) {
          // Angular dev modunda file path için source map gerekiyor — sadece component adını alabiliyoruz
          return {
            framework: 'angular',
            fileName: null,
            lineNumber: null,
            columnNumber: null,
            componentName: comp.constructor.name
          };
        }
      } catch (e) { }
      cur = cur.parentElement;
    }
    return null;
  }

  function shortenPath(p) {
    if (!p) return '';
    // file:// prefix temizle
    p = p.replace(/^file:\/\//, '');
    const markers = ['/src/', '/app/', '/pages/', '/components/', '/lib/'];
    for (const m of markers) {
      const idx = p.lastIndexOf(m);
      if (idx > -1) return p.substring(idx + 1);
    }
    const parts = p.split('/').filter(Boolean);
    return parts.length > 3 ? parts.slice(-3).join('/') : p;
  }

  function buildEditorLink(source) {
    if (!source || !source.fileName) return null;
    const line = source.lineNumber || 1;
    const col = source.columnNumber || 1;
    let path = source.fileName.replace(/^file:\/\//, '');
    // Windows drive letter handling
    if (!path.startsWith('/')) path = '/' + path;
    return `vscode://file${path}:${line}:${col}`;
  }

  // ===== html2canvas yükle =====
  const loadH2C = () => new Promise((resolve, reject) => {
    if (window.html2canvas) return resolve(window.html2canvas);
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
    s.onload = () => resolve(window.html2canvas);
    s.onerror = () => reject(new Error('html2canvas yüklenemedi (CSP engelliyor olabilir)'));
    document.head.appendChild(s);
  });

  // ===== Shadow DOM container =====
  const host = document.createElement('div');
  host.id = '__ux_audit_host__';
  host.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'closed' });

  shadow.innerHTML = `
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      :host { all: initial; }

      .panel {
        position: fixed;
        top: 20px;
        right: 20px;
        width: 340px;
        max-height: 82vh;
        background: #0a0a0a;
        color: #f5f5f4;
        border-radius: 10px;
        box-shadow: 0 24px 60px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.06);
        display: flex;
        flex-direction: column;
        font: 13px/1.4 ui-sans-serif, -apple-system, system-ui, sans-serif;
        overflow: hidden;
      }
      .panel.minimized .body, .panel.minimized .footer { display: none; }

      .header {
        padding: 10px 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        background: linear-gradient(180deg, #18181b, #0a0a0a);
        border-bottom: 1px solid rgba(255,255,255,.06);
        cursor: move;
        user-select: none;
      }
      .title {
        font-family: ui-monospace, 'SF Mono', monospace;
        font-size: 12px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        display: flex;
        align-items: center;
        gap: 8px;
        color: #fafaf9;
      }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: #84cc16; box-shadow: 0 0 8px #84cc16; }
      .dot.active { background: #fb923c; box-shadow: 0 0 8px #fb923c; animation: pulse 1.4s infinite; }
      @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:.4} }
      .count { color: #71717a; font-weight: 400; font-family: ui-monospace, monospace; }

      .icon-btn {
        width: 22px; height: 22px;
        background: transparent;
        border: none;
        color: #a1a1aa;
        cursor: pointer;
        border-radius: 4px;
        font-size: 14px;
        line-height: 1;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .icon-btn:hover { background: rgba(255,255,255,.08); color: #fff; }

      .body {
        padding: 12px 14px;
        overflow-y: auto;
        flex: 1;
        min-height: 100px;
      }

      .select-btn {
        width: 100%;
        padding: 10px 12px;
        background: #fafaf9;
        color: #0a0a0a;
        border: none;
        border-radius: 6px;
        font-weight: 600;
        font-size: 13px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        transition: transform .08s ease;
      }
      .select-btn:hover { background: #fff; }
      .select-btn:active { transform: scale(0.98); }
      .select-btn.active { background: #fb923c; color: #18181b; }
      .select-btn.active:hover { background: #f97316; }

      .shortcut-hint {
        text-align: center;
        font-size: 11px;
        color: #71717a;
        margin-top: 8px;
        font-family: ui-monospace, monospace;
      }
      .shortcut-hint kbd {
        margin: 0 1px;
      }

      .hint {
        background: rgba(251, 146, 60, .1);
        border: 1px solid rgba(251, 146, 60, .25);
        color: #fed7aa;
        padding: 8px 10px;
        border-radius: 6px;
        font-size: 11.5px;
        margin-top: 10px;
        line-height: 1.5;
      }
      kbd {
        background: #27272a;
        color: #fafaf9;
        padding: 1px 5px;
        border-radius: 3px;
        font-size: 10px;
        font-family: ui-monospace, monospace;
        border: 1px solid #3f3f46;
      }

      .notes {
        margin-top: 12px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .empty {
        color: #52525b;
        text-align: center;
        padding: 24px 10px;
        font-size: 12px;
        font-style: italic;
      }
      .note {
        background: #18181b;
        border: 1px solid rgba(255,255,255,.04);
        padding: 8px;
        border-radius: 6px;
        display: flex;
        gap: 9px;
        align-items: flex-start;
        transition: background .1s;
      }
      .note:hover { background: #1f1f23; }
      .note-thumb {
        width: 56px;
        height: 42px;
        background: #0a0a0a;
        border-radius: 3px;
        object-fit: cover;
        flex-shrink: 0;
        border: 1px solid rgba(255,255,255,.05);
      }
      .note-thumb.empty {
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 16px;
        color: #3f3f46;
      }
      .note-content { flex: 1; min-width: 0; }
      .note-meta {
        font-size: 10px;
        color: #71717a;
        font-family: ui-monospace, monospace;
        margin-bottom: 3px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .note-text {
        font-size: 12px;
        line-height: 1.45;
        word-wrap: break-word;
        color: #e4e4e7;
      }
      .note-source {
        font-size: 10px;
        color: #fb923c;
        font-family: ui-monospace, monospace;
        margin-top: 3px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .delete-btn {
        background: transparent;
        border: none;
        color: #52525b;
        cursor: pointer;
        font-size: 11px;
        padding: 2px 4px;
        flex-shrink: 0;
      }
      .delete-btn:hover { color: #ef4444; }

      /* Status badges */
      .status-badge {
        display: inline-block;
        font-size: 9px;
        font-family: ui-monospace, monospace;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        padding: 2px 6px;
        border-radius: 3px;
        font-weight: 600;
        margin-left: 6px;
        vertical-align: middle;
      }
      .status-open      { background: #27272a; color: #a1a1aa; }
      .status-fixed     { background: rgba(168,85,247,.15); color: #c084fc; border:1px solid rgba(168,85,247,.3); }
      .status-verifying { background: rgba(251,146,60,.15); color: #fb923c; border:1px solid rgba(251,146,60,.3); }
      .status-verified  { background: rgba(132,204,22,.15); color: #a3e635; border:1px solid rgba(132,204,22,.3); }
      .status-rejected  { background: rgba(239,68,68,.15); color: #f87171; border:1px solid rgba(239,68,68,.3); }
      .status-uncertain { background: rgba(234,179,8,.15); color: #fde047; border:1px solid rgba(234,179,8,.3); }
      .status-analyzing  { background: rgba(99,102,241,.15); color: #a5b4fc; border:1px solid rgba(99,102,241,.3); animation: pulse 1.4s infinite; }
      .status-clarifying { background: rgba(236,72,153,.15); color: #f9a8d4; border:1px solid rgba(236,72,153,.3); }
      .status-clarified  { background: rgba(20,184,166,.15); color: #5eead4; border:1px solid rgba(20,184,166,.3); }

      /* Clarification bubble */
      .clarify-bubble { margin-top:8px; background:#1a1a2e; border:1px solid rgba(236,72,153,.35); border-radius:6px; padding:9px 10px; font-size:11.5px; line-height:1.5; color:#f0abfc; }
      .clarify-question { font-weight:600; color:#fce7f3; margin-bottom:7px; font-size:12px; }
      .clarify-btns { display:flex; flex-wrap:wrap; gap:5px; margin-top:7px; }
      .clarify-opt { background:#2d1b69; border:1px solid rgba(167,139,250,.4); color:#c4b5fd; padding:4px 10px; border-radius:4px; font-size:11px; cursor:pointer; font-family:inherit; }
      .clarify-opt:hover { background:#3b2080; color:#fff; }
      .clarify-opt.confirm { background:#14532d; border-color:rgba(134,239,172,.4); color:#86efac; }
      .clarify-opt.confirm:hover { background:#166534; }
      .clarify-free { width:100%; margin-top:6px; background:#0f0f1a; border:1px solid #27272a; border-radius:4px; color:#e4e4e7; padding:5px 8px; font:11px ui-sans-serif,system-ui,sans-serif; resize:none; box-sizing:border-box; }
      .clarify-free:focus { outline:none; border-color:#a78bfa; }
      .clarify-send { width:100%; margin-top:5px; background:#6d28d9; border:none; border-radius:4px; color:#fff; padding:5px; font-size:11px; font-weight:600; cursor:pointer; font-family:inherit; }
      .clarify-send:hover { background:#5b21b6; }

      .note-actions {
        display: flex;
        gap: 4px;
        margin-top: 6px;
        flex-wrap: wrap;
      }
      .note-action-btn {
        background: #27272a;
        border: 1px solid rgba(255,255,255,.06);
        color: #d4d4d8;
        padding: 3px 8px;
        font-size: 10px;
        border-radius: 3px;
        cursor: pointer;
        font-family: inherit;
        font-weight: 500;
      }
      .note-action-btn:hover { background: #3f3f46; color: #fff; }
      .note-action-btn.primary { background: #fb923c; color: #0a0a0a; border-color: #fb923c; font-weight:600; }
      .note-action-btn.primary:hover { background: #f97316; }
      .note-action-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .note-reason {
        font-size: 11px;
        color: #a1a1aa;
        margin-top: 4px;
        padding: 5px 7px;
        background: rgba(0,0,0,.3);
        border-radius: 3px;
        border-left: 2px solid #52525b;
        line-height: 1.4;
      }
      .note-reason.verified  { border-left-color: #84cc16; }
      .note-reason.rejected  { border-left-color: #ef4444; }
      .note-reason.uncertain { border-left-color: #eab308; }

      /* API key inline */
      .apikey-section {
        display: none;
        margin-top: 12px;
        padding: 10px;
        background: #18181b;
        border: 1px solid rgba(251, 146, 60, .3);
        border-radius: 6px;
      }
      .apikey-section.show { display: block; }
      .apikey-section label {
        display: block;
        font-size: 10px;
        color: #fb923c;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        font-family: ui-monospace, monospace;
        margin-bottom: 6px;
      }
      .apikey-section input {
        width: 100%;
        background: #0a0a0a;
        border: 1px solid #27272a;
        border-radius: 4px;
        padding: 7px 9px;
        color: #fafaf9;
        font-size: 11px;
        font-family: ui-monospace, monospace;
      }
      .apikey-section input:focus { outline:none; border-color: #fb923c; }
      .apikey-section .row {
        display: flex;
        gap: 6px;
        margin-top: 8px;
      }
      .apikey-section button {
        flex: 1;
        padding: 7px;
        border-radius: 4px;
        font-size: 11px;
        cursor: pointer;
        border: none;
        font-family: inherit;
        font-weight: 600;
      }
      .apikey-section button.save { background: #fafaf9; color: #0a0a0a; }
      .apikey-section button.save:hover { background: #fff; }
      .apikey-section button.cancel { background: #27272a; color: #fafaf9; }
      .apikey-section .hint-tiny {
        font-size: 10px;
        color: #71717a;
        margin-top: 6px;
        line-height: 1.4;
      }
      .apikey-section .hint-tiny a { color: #fb923c; }

      .footer {
        padding: 10px 14px;
        border-top: 1px solid rgba(255,255,255,.06);
        display: flex;
        gap: 6px;
        background: #0a0a0a;
      }
      .footer button {
        flex: 1;
        padding: 8px;
        background: #18181b;
        color: #e4e4e7;
        border: 1px solid rgba(255,255,255,.08);
        border-radius: 5px;
        cursor: pointer;
        font-size: 12px;
        font-weight: 500;
        font-family: inherit;
      }
      .footer button:hover { background: #27272a; }
      .footer button.primary { background: #fafaf9; color: #0a0a0a; border-color: #fafaf9; }
      .footer button.primary:hover { background: #fff; }
      .footer button.danger:hover { background: #450a0a; border-color: #7f1d1d; color: #fecaca; }

      /* Popover */
      .popover {
        position: fixed;
        background: #0a0a0a;
        border: 1px solid #fafaf9;
        border-radius: 8px;
        padding: 10px;
        width: 300px;
        z-index: 2147483647;
        box-shadow: 0 20px 50px rgba(0,0,0,.6);
        font: 13px ui-sans-serif, system-ui, sans-serif;
      }
      .popover-label {
        font-size: 10px;
        font-family: ui-monospace, monospace;
        text-transform: uppercase;
        color: #71717a;
        letter-spacing: 0.05em;
        margin-bottom: 6px;
      }
      .popover textarea {
        width: 100%;
        min-height: 80px;
        background: #18181b;
        color: #fafaf9;
        border: 1px solid #27272a;
        border-radius: 4px;
        padding: 8px;
        font: 13px ui-sans-serif, system-ui, sans-serif;
        resize: vertical;
      }
      .popover textarea:focus {
        outline: none;
        border-color: #fafaf9;
      }
      .popover-actions {
        display: flex;
        gap: 6px;
        margin-top: 8px;
      }
      .popover-actions button {
        flex: 1;
        padding: 7px;
        border-radius: 4px;
        border: none;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        font-family: inherit;
      }
      .popover-save { background: #fafaf9; color: #0a0a0a; }
      .popover-save:hover { background: #fff; }
      .popover-cancel { background: #27272a; color: #fafaf9; }
      .popover-cancel:hover { background: #3f3f46; }
      .popover-tip {
        font-size: 10px;
        color: #52525b;
        margin-top: 6px;
        text-align: right;
        font-family: ui-monospace, monospace;
      }
      .popover-source {
        margin-top: 8px;
        padding: 6px 8px;
        background: #18181b;
        border: 1px solid #27272a;
        border-radius: 4px;
        font-size: 11px;
        font-family: ui-monospace, monospace;
        color: #a1a1aa;
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .popover-source .source-path { color: #fb923c; }
      .popover-source .source-comp { color: #84cc16; }
      .popover-source .source-note { color: #71717a; font-style: italic; }

      .toast {
        position: fixed;
        bottom: 24px;
        left: 50%;
        transform: translateX(-50%) translateY(8px);
        background: #0a0a0a;
        color: #fafaf9;
        padding: 9px 16px;
        border-radius: 6px;
        border: 1px solid rgba(255,255,255,.1);
        box-shadow: 0 10px 30px rgba(0,0,0,.5);
        font: 12px ui-sans-serif, system-ui, sans-serif;
        opacity: 0;
        transition: opacity .15s, transform .15s;
        pointer-events: none;
      }
      .toast.show {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }
    </style>

    <div class="panel" id="panel">
      <div class="header" id="header">
        <div class="title">
          <div class="dot" id="dot"></div>
          UX Audit
          <span class="count" id="count"></span>
        </div>
        <div style="display:flex;gap:4px;">
          <button class="icon-btn" id="settingsBtn" title="API Key Ayarları" style="font-size:12px;">⚙️</button>
          <button class="icon-btn" id="minimize" title="Küçült">−</button>
          <button class="icon-btn" id="close" title="Kapat">×</button>
        </div>
      </div>
      <div class="body">
        <button class="select-btn" id="selectBtn">
          <span id="selectIcon">◎</span>
          <span id="selectText">Eleman Seç</span>
        </button>
        <div class="shortcut-hint">veya <kbd>Alt</kbd>+<kbd>⇧</kbd>+<kbd>A</kbd></div>
        <div class="hint" id="hint" style="display:none;">
          Eleman üzerine gel ve tıkla. Çıkmak için <kbd>ESC</kbd> veya <kbd>Alt</kbd>+<kbd>⇧</kbd>+<kbd>A</kbd>.
        </div>
        <div class="apikey-section" id="apikeySection">
          <label>API Key (Gemini, Groq, Anthropic)</label>
          <input type="password" id="apikeyInput" placeholder="AIzaSy... / gsk_... / sk-ant-..." autocomplete="off">
          <div class="row">
            <button class="cancel" id="apikeyCancel">İptal</button>
            <button class="save" id="apikeySave">Kaydet</button>
          </div>
          <div class="hint-tiny">
            Gemini (AIzaSy...), Groq (gsk_...) veya Anthropic (sk-ant-...) anahtarı kullanabilirsiniz.
            <br><a href="https://console.anthropic.com/settings/keys" target="_blank">Key oluştur →</a>
          </div>
        </div>
        <div class="notes" id="notesList"></div>
      </div>
      <div class="footer">
        <button id="verifyAllBtn" title="Bu sayfadaki tüm not'ları doğrula">⟳ Verify</button>
        <button id="exportAgentBtn" style="background:#8b5cf6;color:white;border:none;">🤖 Agent.md</button>
        <button id="exportBtn" class="primary">↓ Export</button>
        <button id="clearBtn" class="danger">Temizle</button>
      </div>
    </div>

    <div class="toast" id="toast"></div>
  `;

  // Refs
  const $ = (id) => shadow.getElementById(id);
  const panel = $('panel'), header = $('header'), dot = $('dot'), countEl = $('count');
  const selectBtn = $('selectBtn'), selectIcon = $('selectIcon'), selectText = $('selectText');
  const hint = $('hint'), notesList = $('notesList'), toast = $('toast');

  // ===== Toast =====
  let toastTimer = null;
  function showToast(msg, duration = 2000) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), duration);
  }

  // ===== Render =====
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function statusLabel(s) {
    return ({
      open: 'Açık',
      fixed: 'Düzeltildi',
      verifying: 'Kontrol Ediliyor…',
      verified: '✓ Onaylandı',
      rejected: '✗ Reddedildi',
      uncertain: '? Belirsiz'
    })[s] || s;
  }

  function renderNotes() {
    const notes = loadNotes();
    countEl.textContent = notes.length ? `(${notes.length})` : '';
    if (notes.length === 0) {
      notesList.innerHTML = '<div class="empty">Henüz not yok.<br>Yukarıdaki butonla başla.</div>';
      return;
    }
    notesList.innerHTML = '';
    notes.forEach((n, i) => {
      const div = document.createElement('div');
      div.className = 'note';
      div.dataset.id = n.id;
      const path = (() => { try { return new URL(n.url).pathname; } catch { return '/'; } })();
      const thumbHtml = n.screenshot
        ? `<img class="note-thumb" src="${n.screenshot}" alt="">`
        : `<div class="note-thumb empty">◇</div>`;
      const sourceLine = n.source && (n.source.fileName || n.source.componentName)
        ? `<div class="note-source">${n.source.fileName ? '📎 ' + escapeHtml(shortenPath(n.source.fileName)) + (n.source.lineNumber ? ':' + n.source.lineNumber : '') : ''}${n.source.componentName ? ' &lt;' + escapeHtml(n.source.componentName) + '&gt;' : ''}</div>`
        : '';

      const status = n.status || 'open';
      const isVerifying = verifyingIds.has(n.id);
      const effectiveStatus = isVerifying ? 'verifying' : status;
      const lastVerify = (n.verifyHistory && n.verifyHistory.length)
        ? n.verifyHistory[n.verifyHistory.length - 1]
        : null;

      // Aksiyon butonları (status'a göre)
      let actions = '';
      if (effectiveStatus === 'verifying') {
        actions = `<button class="note-action-btn" disabled>Kontrol ediliyor…</button>`;
      } else if (status === 'verified') {
        actions = `<button class="note-action-btn" data-action="reverify" data-id="${n.id}">Tekrar Kontrol</button>`;
      } else {
        actions = `
          <button class="note-action-btn primary" data-action="verify" data-id="${n.id}">Verify</button>
          ${status === 'open' ? `<button class="note-action-btn" data-action="markfixed" data-id="${n.id}">Düzeltildi olarak işaretle</button>` : ''}
          ${status === 'rejected' || status === 'uncertain' ? `<button class="note-action-btn" data-action="markfixed" data-id="${n.id}">Tekrar fix yapıldı</button>` : ''}
        `;
      }

      const reasonHtml = lastVerify && lastVerify.reason && (status === 'verified' || status === 'rejected' || status === 'uncertain')
        ? `<div class="note-reason ${status}">${escapeHtml(lastVerify.reason)}</div>`
        : '';

      div.innerHTML = `
        ${thumbHtml}
        <div class="note-content">
          <div class="note-meta">#${i + 1} · ${escapeHtml(path)}<span class="status-badge status-${effectiveStatus}">${escapeHtml(statusLabel(effectiveStatus))}</span></div>
          <div class="note-text">${escapeHtml(n.note)}</div>
          ${sourceLine}
          ${reasonHtml}
          <div class="note-actions">${actions}</div>
        </div>
        <button class="delete-btn" data-id="${n.id}" title="Sil">✕</button>
      `;
      notesList.appendChild(div);
    });

    // Delete handlers
    notesList.querySelectorAll('.delete-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const updated = loadNotes().filter(n => n.id !== btn.dataset.id);
        saveNotes(updated);
        renderNotes();
      });
    });

    // Action handlers
    notesList.querySelectorAll('.note-action-btn[data-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id;
        const action = btn.dataset.action;
        if (action === 'verify' || action === 'reverify') verifyNote(id);
        else if (action === 'markfixed') markAsFixed(id);
      });
    });
  }

  // ===== Selection mode =====
  function enterSelectionMode() {
    selectionMode = true;
    selectBtn.classList.add('active');
    selectIcon.textContent = '✕';
    selectText.textContent = 'Seçim Modunu Kapat';
    hint.style.display = 'block';
    dot.classList.add('active');
    document.addEventListener('mouseover', onHover, true);
    document.addEventListener('mouseout', onLeave, true);
    document.addEventListener('click', onSelect, true);
    document.addEventListener('keydown', onKey, true);
    document.body.style.cursor = 'crosshair';
  }

  function exitSelectionMode() {
    selectionMode = false;
    selectBtn.classList.remove('active');
    selectIcon.textContent = '◎';
    selectText.textContent = 'Eleman Seç';
    hint.style.display = 'none';
    dot.classList.remove('active');
    document.removeEventListener('mouseover', onHover, true);
    document.removeEventListener('mouseout', onLeave, true);
    document.removeEventListener('click', onSelect, true);
    document.removeEventListener('keydown', onKey, true);
    document.body.style.cursor = '';
    clearHighlight();
  }

  function clearHighlight() {
    if (highlightedEl) {
      highlightedEl.style.outline = '';
      highlightedEl.style.outlineOffset = '';
      highlightedEl = null;
    }
  }

  function onHover(e) {
    if (e.target === host || host.contains(e.target)) return;
    clearHighlight();
    highlightedEl = e.target;
    highlightedEl.style.outline = '2px solid #fb923c';
    highlightedEl.style.outlineOffset = '2px';
  }

  function onLeave(e) {
    if (e.target === highlightedEl) {
      e.target.style.outline = '';
      e.target.style.outlineOffset = '';
    }
  }

  function onSelect(e) {
    if (e.target === host || host.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    captureAndPrompt(e.target);
  }

  function onKey(e) {
    if (e.key === 'Escape' && selectionMode) {
      exitSelectionMode();
      restoreFocus();
      e.preventDefault();
      e.stopPropagation();
    }
  }

  // ===== Focus management =====
  function saveFocus() {
    const ae = document.activeElement;
    savedFocus = (ae && ae !== document.body && ae !== document.documentElement && typeof ae.focus === 'function')
      ? ae : null;
  }

  function restoreFocus() {
    if (savedFocus && document.contains(savedFocus)) {
      try { savedFocus.focus({ preventScroll: true }); } catch (e) { }
    }
    savedFocus = null;
  }

  // ===== Selection mode başlatıcı (kısayol + buton ortak yol) =====
  function startSelectionFlow() {
    if (selectionMode || loadingH2C) return;
    saveFocus();
    loadingH2C = true;
    selectBtn.disabled = true;
    selectText.textContent = 'Yükleniyor…';
    loadH2C().then(() => {
      loadingH2C = false;
      selectBtn.disabled = false;
      enterSelectionMode();
    }).catch(err => {
      loadingH2C = false;
      selectBtn.disabled = false;
      selectText.textContent = 'Eleman Seç';
      showToast(err.message, 3500);
    });
  }

  function stopSelectionFlow() {
    if (!selectionMode) return;
    exitSelectionMode();
    restoreFocus();
  }

  // ===== Global kısayol: Alt+Shift+A =====
  function onGlobalHotkey(e) {
    // e.code === 'KeyA' fiziksel tuş pozisyonu (Mac'te Option+Shift+A
    // bazen ß gibi karakter üretir, bu yüzden key yerine code kullanıyoruz)
    if (e.altKey && e.shiftKey && e.code === 'KeyA') {
      e.preventDefault();
      e.stopPropagation();
      if (selectionMode) stopSelectionFlow();
      else startSelectionFlow();
    }
  }
  document.addEventListener('keydown', onGlobalHotkey, true);

  // ===== Capture (tüm sayfa + vurgu kutusu) =====
  // ===== Helper: Tüm sayfayı yakala + seçili elementi vurgula =====
  async function captureWithHighlight(el, noteNumber) {
    const rect = el.getBoundingClientRect();
    const docBounds = {
      x: rect.left + window.scrollX,
      y: rect.top + window.scrollY,
      width: rect.width,
      height: rect.height
    };

    const docW = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth, window.innerWidth);
    const docH = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, window.innerHeight);
    const scale = docH > 6000 ? 0.75 : 1;

    const canvas = await window.html2canvas(document.body, {
      backgroundColor: '#ffffff',
      scale: scale,
      logging: false,
      useCORS: true,
      allowTaint: true,
      ignoreElements: (node) => node.id === '__ux_audit_host__',
      width: docW,
      height: docH,
      windowWidth: docW,
      windowHeight: docH
    });

    const ctx = canvas.getContext('2d');
    const bx = docBounds.x * scale;
    const by = docBounds.y * scale;
    const bw = docBounds.width * scale;
    const bh = docBounds.height * scale;

    // Glow + frame
    ctx.save();
    ctx.shadowColor = '#fb923c';
    ctx.shadowBlur = 20 * scale;
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 4 * scale;
    ctx.strokeRect(bx, by, bw, bh);
    ctx.restore();
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 3 * scale;
    ctx.strokeRect(bx, by, bw, bh);

    // Numara badge
    const labelSize = 32 * scale;
    const labelX = Math.max(0, bx - labelSize / 2);
    const labelY = Math.max(0, by - labelSize / 2);
    ctx.save();
    ctx.fillStyle = '#fb923c';
    ctx.beginPath();
    ctx.arc(labelX + labelSize / 2, labelY + labelSize / 2, labelSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0a0a0a';
    ctx.font = `bold ${16 * scale}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('#' + noteNumber, labelX + labelSize / 2, labelY + labelSize / 2);
    ctx.restore();

    // Downscale
    let finalCanvas = canvas;
    const maxW = 1600, maxH = 4000;
    if (canvas.width > maxW || canvas.height > maxH) {
      const r = Math.min(maxW / canvas.width, maxH / canvas.height);
      const tmp = document.createElement('canvas');
      tmp.width = Math.round(canvas.width * r);
      tmp.height = Math.round(canvas.height * r);
      const tctx = tmp.getContext('2d');
      tctx.imageSmoothingEnabled = true;
      tctx.imageSmoothingQuality = 'high';
      tctx.drawImage(canvas, 0, 0, tmp.width, tmp.height);
      finalCanvas = tmp;
    }

    return {
      dataUrl: finalCanvas.toDataURL('image/jpeg', 0.8),
      docBounds
    };
  }

  // ===== NLU: Note Intent Analysis =====
      async function callAiAnalyze(apiKey, noteText, screenshotDataUrl) {
    const isAnthropic = apiKey.startsWith('sk-ant');
    const isGroq = apiKey.startsWith('gsk_');
    const isGemini = apiKey.startsWith('AIzaSy');

    const prompt = `Sen bir UX asistanisin. Bir kullanici web sayfasinda bir element isaretleyip asagidaki notu birakti. Bu notu sade, teknik terim KULLANMADAN yorumla ve kullaniciya anlamli sorular sor.

Not: "${noteText}"

JSON olarak dogrulama yap (SADECE JSON, baska metin ekleme):
{
  "understood": "Kullanicinin tam olarak ne istedigini sade Turkce ile 1 cumle",
  "question": "Kullaniciya sormak icin sade, teknik olmayan 1 soru (CSS/class adi kullanma)",
  "options": ["Secenek 1 (sade Turkce)", "Secenek 2 (sade Turkce)"],
  "confidence": 0.85
}`;

    const img = stripDataUrl(screenshotDataUrl);
    let rawResult = '';

    if (isAnthropic) {
      const contentParts = [];
      if (img) contentParts.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
      contentParts.push({ type: 'text', text: prompt });

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet-20241022',
          max_tokens: 512,
          messages: [{ role: 'user', content: contentParts }]
        })
      });
      if (!response.ok) {
         const err = await response.json().catch(()=>({}));
         throw new Error('Anthropic hatasi: ' + (err.error?.message || response.status));
      }
      const data = await response.json();
      const textBlock = (data.content || []).find(c => c.type === 'text');
      rawResult = textBlock ? textBlock.text : '';
    } else if (isGemini) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
      const parts = [{ text: prompt }];
      if (img) parts.push({ inlineData: { mimeType: img.mediaType, data: img.data } });

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: 'application/json' }
        })
      });
      if (!response.ok) {
         const err = await response.json().catch(()=>({}));
         throw new Error('Gemini hatasi: ' + (err.error?.message || response.status));
      }
      const data = await response.json();
      rawResult = data.candidates && data.candidates[0] && data.candidates[0].content.parts[0] ? data.candidates[0].content.parts[0].text : '';
    } else if (isGroq) {
      const url = 'https://api.groq.com/openai/v1/chat/completions';
      // Groq vision models decommissioned, use text-only model
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          messages: [{ role: 'user', content: prompt }],
          response_format: { type: 'json_object' }
        })
      });
      if (!response.ok) {
         const err = await response.json().catch(()=>({}));
         throw new Error('Groq hatasi: ' + (err.error?.message || response.status));
      }
      const data = await response.json();
      rawResult = data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
    } else {
      throw new Error("Desteklenmeyen API Key formati.");
    }

    rawResult = rawResult.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
    const m = rawResult.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('JSON bulunamadi');
    return JSON.parse(m[0]);
  }

  async function callAiVerify(apiKey, note, afterScreenshot) {
    const isAnthropic = apiKey.startsWith('sk-ant');
    const isGroq = apiKey.startsWith('gsk_');
    const isGemini = apiKey.startsWith('AIzaSy');

    const before = stripDataUrl(note.screenshot);
    const after = stripDataUrl(afterScreenshot);
    if (!before || !after) throw new Error('Geçersiz görüntü formatı');

    const sourceContext = note.source && note.source.fileName ? `Source: ${note.source.fileName}` : '';
    const prompt = `Bir UX/UI auditi yapiyorum. Bir kullanici (developer) web sayfasinda bir sorun tespit etti ve simdi duzeltme yapildiktan sonra sorunun cozulup cozulmedigini dogrulamami istiyor.

Kullanicinin raporladigi sorun: "${note.note}"
Etkilenen element:
- Selector: \`${note.selector}\`
${sourceContext}
- URL: ${note.url}

Goruntuler:
- Birinci goruntu: SORUN BILDIRILDIGI ANDAKI hali (BEFORE). Turuncu kutu icinde isaretli alan, sorunun oldugu yer.
- Ikinci goruntu: SU ANKI hali (AFTER). Ayni isaretlemeyle.

Iki goruntuyu karsilastirarak sorunun cozulup cozulmedigini degerlendir. SADECE JSON formatinda yanit ver:
{"status": "verified" | "rejected" | "uncertain", "reason": "Turkce, 1-2 cumle aciklama"}`;

    let rawResult = '';

    if (isAnthropic) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet-20241022',
          max_tokens: 512,
          messages: [{ role: 'user', content: [
            { type: 'image', source: { type: 'base64', media_type: before.mediaType, data: before.data } },
            { type: 'image', source: { type: 'base64', media_type: after.mediaType, data: after.data } },
            { type: 'text', text: prompt }
          ]}]
        })
      });
      if (!response.ok) throw new Error('Anthropic API hatasi: ' + response.status);
      const data = await response.json();
      const textBlock = (data.content || []).find(c => c.type === 'text');
      rawResult = textBlock ? textBlock.text : '';
    } else if (isGemini) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
      const parts = [
        { inlineData: { mimeType: before.mediaType, data: before.data } },
        { inlineData: { mimeType: after.mediaType, data: after.data } },
        { text: prompt }
      ];
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: 'application/json' }
        })
      });
      if (!response.ok) throw new Error('Gemini API hatasi: ' + response.status);
      const data = await response.json();
      rawResult = data.candidates && data.candidates[0] && data.candidates[0].content.parts[0] ? data.candidates[0].content.parts[0].text : '';
    } else if (isGroq) {
      const url = 'https://api.groq.com/openai/v1/chat/completions';
      const contentArr = [
        { type: 'image_url', image_url: { url: note.screenshot } },
        { type: 'image_url', image_url: { url: afterScreenshot } },
        { type: 'text', text: prompt }
      ];
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: 'llama-3.2-90b-vision-preview',
          messages: [{ role: 'user', content: contentArr }],
          response_format: { type: 'json_object' }
        })
      });
      if (!response.ok) throw new Error('Groq API hatasi: ' + response.status);
      const data = await response.json();
      rawResult = data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
    }

    rawResult = rawResult.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
    const m = rawResult.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('JSON bulunamadi');
    return JSON.parse(m[0]);
  }

  async function analyzeNoteIntent(noteId, noteText, screenshotDataUrl) {
    const apiKey = getApiKey();
    if (!apiKey) {
      // No key — skip analysis silently, keep as open
      updateNote(noteId, { status: 'open' });
      return;
    }
    try {
      const intent = await callAiAnalyze(apiKey, noteText, screenshotDataUrl);
      const confidence = typeof intent.confidence === 'number' ? intent.confidence : 0.7;
      if (confidence >= 0.90) {
        // High confidence — auto-clarify
        updateNote(noteId, { status: 'clarified', intent });
      } else {
        // Show clarification bubble
        updateNote(noteId, { status: 'clarifying', intent });
      }
    } catch (err) {
      console.warn('NLU analysis failed:', err);
      showToast(err.message, 4500);
      updateNote(noteId, { status: 'open' });
    }
  }

  // ===== Capture (initial — kullanıcı tıklayınca) =====
  async function captureAndPrompt(el) {
    const prevOutline = el.style.outline;
    const prevOffset = el.style.outlineOffset;
    el.style.outline = '';
    el.style.outlineOffset = '';

    const rect = el.getBoundingClientRect();
    const selector = getSelector(el);
    const source = detectSource(el);
    const noteNumber = loadNotes().length + 1;

    showToast('Tüm sayfa yakalanıyor…', 1500);

    let screenshot = '';
    let docBounds = null;
    try {
      const result = await captureWithHighlight(el, noteNumber);
      screenshot = result.dataUrl;
      docBounds = result.docBounds;
    } catch (err) {
      console.warn('Screenshot failed:', err);
      showToast('Görüntü alınamadı, sadece not kaydedilecek.', 2000);
    }

    el.style.outline = prevOutline;
    el.style.outlineOffset = prevOffset;

    showInputPopover(rect, selector, screenshot, docBounds, source);
  }

  // ===== API Key prompt (inline panel) =====
  let apikeyResolve = null;
  function promptApiKey() {
    return new Promise((resolve) => {
      const sec = $('apikeySection');
      const input = $('apikeyInput');
      const existing = getApiKey();
      if (existing) input.value = existing;
      sec.classList.add('show');
      // Body'i scroll et
      sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 100);
      apikeyResolve = resolve;
    });
  }
  function closeApiKeyPanel(value) {
    $('apikeySection').classList.remove('show');
    if (apikeyResolve) {
      apikeyResolve(value);
      apikeyResolve = null;
    }
  }

  // ===== Anthropic Vision API =====
  function stripDataUrl(dataUrl) {
    if (!dataUrl) return null;
    const m = dataUrl.match(/^data:(image\/[a-z]+);base64,(.+)$/);
    return m ? { mediaType: m[1], data: m[2] } : null;
  }

  async function callAiVerify(apiKey, note, afterScreenshot) {
    const before = stripDataUrl(note.screenshot);
    const after = stripDataUrl(afterScreenshot);
    if (!before || !after) throw new Error('Geçersiz görüntü formatı');

    const sourceContext = note.source && note.source.fileName
      ? `Source: ${note.source.fileName}${note.source.lineNumber ? ':' + note.source.lineNumber : ''}${note.source.componentName ? ' (<' + note.source.componentName + '>)' : ''}`
      : '';

    const userText = `Bir UX/UI auditi yapıyorum. Bir kullanıcı (developer) bir web sayfasında bir sorun tespit etti ve şimdi düzeltme yapıldıktan sonra sorunun çözülüp çözülmediğini doğrulamamı istiyor.
**Kullanıcının raporladığı sorun:**
"${note.note}"

**Etkilenen element:**
- Selector: \`${note.selector}\`
${sourceContext ? `- ${sourceContext}` : ''}
- URL: ${note.url}

**Görüntüler:**
- Birinci görüntü: SORUN BİLDİRİLDİĞİ ANDAKİ hali (BEFORE). Turuncu kutu içinde işaretli alan, sorunun olduğu yer.
- İkinci görüntü: ŞU ANKİ hali (AFTER). Aynı işaretlemeyle.

İki görüntüyü karşılaştırarak kullanıcının raporladığı sorunun çözülüp çözülmediğini değerlendir. Sadece bu spesifik soruna odaklan, başka değişikliklere takılma.

CEVABINI SADECE şu JSON formatında ver, başka hiçbir metin ekleme:
{"status": "verified" | "rejected" | "uncertain", "reason": "Türkçe, 1-2 cümle açıklama"}

- "verified": sorun çözülmüş
- "rejected": sorun aynen devam ediyor
- "uncertain": iki görüntüden net karar veremiyorum (örn. element artık görünmüyor, çok büyük değişiklik var, vs.)`;

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: VERIFY_MODEL,
        max_tokens: 512,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: before.mediaType, data: before.data } },
            { type: 'image', source: { type: 'base64', media_type: after.mediaType, data: after.data } },
            { type: 'text', text: userText }
          ]
        }]
      })
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      let msg = `API hatası (${response.status})`;
      try {
        const j = JSON.parse(errText);
        if (j.error && j.error.message) msg = j.error.message;
      } catch { }
      throw new Error(msg);
    }

    const data = await response.json();
    const textBlock = (data.content || []).find(c => c.type === 'text');
    if (!textBlock) throw new Error('Boş yanıt');

    let raw = textBlock.text.trim();
    // Code fence varsa temizle
    raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Yanıt JSON değil: ' + raw.slice(0, 100));

    const parsed = JSON.parse(jsonMatch[0]);
    const status = ['verified', 'rejected', 'uncertain'].includes(parsed.status) ? parsed.status : 'uncertain';
    const reason = String(parsed.reason || '').trim() || 'Açıklama yok.';
    return { status, reason };
  }

  // ===== Verify =====
  async function verifyNote(noteId) {
    const notes = loadNotes();
    const note = notes.find(n => n.id === noteId);
    if (!note) return;

    if (verifyingIds.has(noteId)) return;

    // Same URL kontrolü
    if (note.url !== window.location.href) {
      const targetPath = (() => { try { return new URL(note.url).pathname + (new URL(note.url).search || ''); } catch { return note.url; } })();
      showToast(`Bu not farklı bir sayfada: ${targetPath} — önce o sayfaya git`, 4500);
      return;
    }

    // API key
    let apiKey = getApiKey();
    if (!apiKey) {
      apiKey = await promptApiKey();
      if (!apiKey) {
        showToast('Verify için API key gerekli.', 2500);
        return;
      }
    }

    // html2canvas yüklü mü?
    if (!window.html2canvas) {
      try {
        await loadH2C();
      } catch (e) {
        showToast('html2canvas yüklenemedi.', 3000);
        return;
      }
    }

    // Element bul
    let el;
    try {
      el = document.querySelector(note.selector);
    } catch (e) {
      el = null;
    }

    if (!el) {
      const newHistory = [...(note.verifyHistory || []), {
        timestamp: new Date().toISOString(),
        status: 'uncertain',
        reason: 'Element bulunamadı (selector eşleşmedi). DOM yapısı değişmiş olabilir.',
        afterScreenshot: null
      }];
      updateNote(noteId, { status: 'uncertain', verifyHistory: newHistory });
      showToast('Eleman bulunamadı. DOM değişmiş.', 3500);
      return;
    }

    // UI: verifying state
    verifyingIds.add(noteId);
    renderNotes();
    showToast('Kontrol ediliyor: yeni görüntü alınıyor...', 1500);

    // Yeni screenshot al
    let afterScreenshot;
    try {
      const noteIndex = notes.findIndex(n => n.id === noteId);
      const result = await captureWithHighlight(el, noteIndex + 1);
      afterScreenshot = result.dataUrl;
    } catch (e) {
      verifyingIds.delete(noteId);
      renderNotes();
      showToast('Görüntü alınamadı: ' + e.message, 3000);
      return;
    }

    // Claude'a sor
    showToast('Claude değerlendiriyor...', 2000);
    try {
      const verdict = await callAiVerify(apiKey, note, afterScreenshot);
      const newHistory = [...(note.verifyHistory || []), {
        timestamp: new Date().toISOString(),
        status: verdict.status,
        reason: verdict.reason,
        afterScreenshot
      }];
      verifyingIds.delete(noteId);
      updateNote(noteId, { status: verdict.status, verifyHistory: newHistory });
      const icon = verdict.status === 'verified' ? '✓ Düzeldi'
        : verdict.status === 'rejected' ? '✗ Hâlâ var'
          : '? Belirsiz';
      showToast(icon, 2500);
    } catch (e) {
      verifyingIds.delete(noteId);
      renderNotes();
      showToast('Verify hatası: ' + e.message, 4500);
      console.error('[UX Audit] Verify error:', e);
    }
  }

  // ===== Mark as fixed (manuel) =====
  function markAsFixed(noteId) {
    updateNote(noteId, { status: 'fixed' });
    showToast('Düzeltildi olarak işaretlendi.', 1800);
  }

  // ===== Verify all (bu sayfadakileri) =====
  async function verifyAllOnThisPage() {
    const notes = loadNotes().filter(n =>
      n.url === window.location.href &&
      n.status !== 'verified' &&
      !verifyingIds.has(n.id)
    );
    if (notes.length === 0) {
      showToast('Bu sayfada doğrulanacak not yok.', 2200);
      return;
    }
    if (!getApiKey()) {
      const k = await promptApiKey();
      if (!k) return;
    }
    showToast(`${notes.length} not sırayla doğrulanacak...`, 2500);
    for (const n of notes) {
      await verifyNote(n.id);
      // Hafif bekleme — rate limit'e takılmayalım
      await new Promise(r => setTimeout(r, 600));
    }
    showToast('Tümü tamamlandı.', 2000);
  }

  function showInputPopover(rect, selector, screenshot, docBounds, source) {
    document.removeEventListener('click', onSelect, true);
    document.removeEventListener('mouseover', onHover, true);
    document.removeEventListener('mouseout', onLeave, true);

    const pop = document.createElement('div');
    pop.className = 'popover';

    let top = rect.bottom + 8;
    let left = rect.left;
    if (top + 220 > window.innerHeight) top = Math.max(10, rect.top - 200);
    if (left + 300 > window.innerWidth) left = window.innerWidth - 310;
    if (left < 10) left = 10;
    pop.style.top = top + 'px';
    pop.style.left = left + 'px';

    const sourceHtml = source && (source.fileName || source.componentName) ? `
      <div class="popover-source">
        ${source.fileName ? `📎 <span class="source-path">${escapeHtml(shortenPath(source.fileName))}${source.lineNumber ? ':' + source.lineNumber : ''}</span>` : ''}
        ${source.componentName ? `<span class="source-comp">&lt;${escapeHtml(source.componentName)}&gt;</span>` : ''}
        ${!source.fileName && source.framework === 'angular' ? `<span class="source-note">(${source.framework})</span>` : ''}
      </div>` : '';

    pop.innerHTML = `
      <div class="popover-label">Not</div>
      <textarea id="ni" placeholder="Bu eleman hakkında ne düşünüyorsun?"></textarea>
      ${sourceHtml}
      <div class="popover-actions">
        <button class="popover-cancel" id="cb">İptal</button>
        <button class="popover-save" id="sb">Kaydet</button>
      </div>
      <div class="popover-tip">Cmd/Ctrl + Enter = kaydet</div>
    `;
    shadow.appendChild(pop);

    const input = pop.querySelector('#ni');
    setTimeout(() => {
      try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    }, 50);

    function cleanup() {
      pop.remove();
      if (selectionMode) {
        document.addEventListener('mouseover', onHover, true);
        document.addEventListener('mouseout', onLeave, true);
        document.addEventListener('click', onSelect, true);
      }
    }

    function save() {
      const text = input.value.trim();
      if (!text) {
        showToast('Boş not kaydedilmez.', 1500);
        input.focus();
        return;
      }
      const notes = loadNotes();
      const newId = generateId();
      notes.push({
        id: newId,
        url: window.location.href,
        title: document.title,
        selector,
        source: source || null,
        status: 'open',
        verifyHistory: [],
        bounds: {
          // Viewport-relative (görüntülenme anındaki)
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          w: Math.round(rect.width),
          h: Math.round(rect.height)
        },
        documentBounds: docBounds ? {
          // Document-relative (sayfa başından itibaren)
          x: Math.round(docBounds.x),
          y: Math.round(docBounds.y),
          w: Math.round(docBounds.width),
          h: Math.round(docBounds.height)
        } : null,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        scroll: { x: window.scrollX, y: window.scrollY },
        screenshot,
        note: text,
        timestamp: new Date().toISOString()
      });
      if (saveNotes(notes)) {
        renderNotes();
        cleanup();
        showToast('Not kaydedildi ✓', 1200);
        analyzeNoteIntent(newId, text, screenshot);
      }
    }

    pop.querySelector('#sb').addEventListener('click', save);
    pop.querySelector('#cb').addEventListener('click', cleanup);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
      if (e.key === 'Escape') { e.preventDefault(); cleanup(); }
    });
  }

  // ===== Export =====
  function downloadFile(name, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportNotes() {
    const notes = loadNotes();
    if (notes.length === 0) { showToast('Export edilecek not yok.', 1500); return; }

    // Group by URL
    const grouped = {};
    notes.forEach(n => { (grouped[n.url] = grouped[n.url] || []).push(n); });

    // Status sayıları
    const stats = { open: 0, fixed: 0, verified: 0, rejected: 0, uncertain: 0 };
    notes.forEach(n => { stats[n.status || 'open'] = (stats[n.status || 'open'] || 0) + 1; });

    // Markdown
    let md = `# UX Audit Raporu\n\n`;
    md += `**Tarih:** ${new Date().toLocaleString('tr-TR')}  \n`;
    md += `**Toplam Not:** ${notes.length}  \n`;
    md += `**Sayfa Sayısı:** ${Object.keys(grouped).length}  \n`;
    const statusBits = [];
    if (stats.open) statusBits.push(`${stats.open} açık`);
    if (stats.fixed) statusBits.push(`${stats.fixed} düzeltildi`);
    if (stats.verified) statusBits.push(`✅ ${stats.verified} onaylandı`);
    if (stats.rejected) statusBits.push(`❌ ${stats.rejected} reddedildi`);
    if (stats.uncertain) statusBits.push(`⚠️ ${stats.uncertain} belirsiz`);
    if (statusBits.length) md += `**Durum:** ${statusBits.join(' · ')}  \n`;
    md += `\n---\n\n`;

    let i = 1;
    Object.entries(grouped).forEach(([url, items]) => {
      md += `## ${items[0].title || url}\n\n`;
      md += `**URL:** ${url}\n\n`;
      items.forEach(n => {
        const noteText = (n.note || '').replace(/\s*\n\s*/g, ' ').trim();
        const status = n.status || 'open';
        const statusEmoji = ({
          open: '🔴', fixed: '🟣', verified: '✅', rejected: '❌', uncertain: '⚠️'
        })[status] || '🔴';
        md += `### ${statusEmoji} Not #${i++}: ${noteText}\n\n`;
        if (n.screenshot) md += `![Not ${i - 1}](${n.screenshot})\n\n`;
        md += `- **URL:** ${n.url}\n`;
        md += `- **Durum:** ${statusLabel(status)}\n`;
        md += `- **Selector:** \`${n.selector}\`\n`;
        if (n.source) {
          if (n.source.fileName) {
            const link = buildEditorLink(n.source);
            const display = `${shortenPath(n.source.fileName)}${n.source.lineNumber ? ':' + n.source.lineNumber : ''}`;
            md += `- **Kaynak:** [${display}](${link})`;
            if (n.source.componentName) md += ` · \`<${n.source.componentName}>\``;
            md += `\n`;
          } else if (n.source.componentName) {
            md += `- **Component:** \`<${n.source.componentName}>\` _(${n.source.framework})_\n`;
          }
        }
        md += `- **Zaman:** ${new Date(n.timestamp).toLocaleString('tr-TR')}\n`;
        if (n.verifyHistory && n.verifyHistory.length) {
          const last = n.verifyHistory[n.verifyHistory.length - 1];
          md += `- **Verify Sonucu:** ${last.reason}\n`;
        }
        md += `\n---\n\n`;
      });
    });

    // --- AI AGENT PAYLOAD EKLENTİSİ ---
    const openNotes = notes.filter(n => {
      const s = n.status || 'open';
      return s !== 'verified' && s !== 'analyzing' && s !== 'clarifying';
    });
    if (openNotes.length > 0) {
      const projectPath = 'c:\\Users\\berka\\OneDrive\\Masaüstü\\web-audit';

      function genAssertions(note, sel) {
        const n = note.toLowerCase();
        const lines = [];
        if (n.includes('kirmizi') || n.includes('red'))    lines.push("      .and('have.css', 'background-color', 'rgb(255, 0, 0)')");
        if (n.includes('mavi') || n.includes('blue'))      lines.push("      .and('have.css', 'background-color', 'rgb(0, 0, 255)')");
        if (n.includes('yesil') || n.includes('green'))    lines.push("      .and('have.css', 'background-color', 'rgb(0, 128, 0)')");
        if (n.includes('beyaz') || n.includes('white'))    lines.push("      .and('have.css', 'color', 'rgb(255, 255, 255)')");
        if (n.includes('keskin'))                          lines.push("      .and('have.css', 'border-radius', '0px')");
        if (n.includes('animasyon') || n.includes('animation')) lines.push("      .and('have.css', 'animation-name', 'gradientAnim')");
        if (n.includes('tiklayinca') || n.includes('yazsin') || n.includes('acilsin') || n.includes('gostersin') || n.includes('tikla')) {
          lines.push("  cy.get('" + sel + "').click();");
          lines.push("  // Tiklama sonrasi gorunmesi beklenen elementi bul ve ID/class'i duzelt:");
          lines.push("  cy.get('#tiklama-sonrasi-element').should('be.visible');");
        }
        return lines.length > 0 ? lines : ["  // TODO: Yaptigin degisikligi dogrulayan assertion ekle"];
      }

      md += '\n<details>\n<summary>\uD83E\uDD16 AI AGENT PAYLOAD</summary>\n\n';
      md += '## AJAN TALIMANLARI\n\n';
      md += '> Manuel tarayici testi YAPMA.\n\n';
      md += '**Proje:** `' + projectPath + '`\n\n---\n\n';
      md += '### ADIM 1 — Kod Degisikliklerini Yap\n\n';
      openNotes.forEach((n, i) => {
        const noteContent = (n.status === 'clarified' && n.intent && n.intent.understood) ? n.intent.understood : n.note;
        md += '#### Gorev ' + (i+1) + '\n';
        md += '- **Selector:** `' + n.selector + '`\n';
        if (n.source && n.source.fileName) md += '- **Dosya:** `' + shortenPath(n.source.fileName) + '`\n';
        md += '- **Talep:** "' + noteContent + '"\n\n';
      });

      md += '### ADIM 2 — `audit-functional.cy.js` Dosyasini SIFIRDAN YAZ\n\n';
      md += '> **KRITIK:** `' + projectPath + '\\cypress\\e2e\\audit-functional.cy.js` dosyasini **tamamen sil,**\n';
      md += '> asagidaki icerikle yeniden olustur. Eski testleri KORUMA.\n';
      md += '> Placeholder elementin ID/class bilgisini yaptigin degisiklige gore duzelt.\n\n';
      md += '```javascript\n';
      md += '// AUTO-GENERATED: ' + new Date().toLocaleString('tr-TR') + '\n';
      md += '// Eski icerigi sil, sadece bunu kullan\n\n';
      md += "describe('UI Audit \u2014 Fonksiyonel Dogrulama', () => {\n";
      md += "  beforeEach(() => { cy.visit('http://127.0.0.1:8080'); });\n\n";
      openNotes.forEach((n, i) => {
        const sel = n.selector.replace(/`/g, '\\`');
        const assertions = genAssertions(n.note, sel);
        md += "  it('Gorev " + (i+1) + " \u2014 " + n.note.slice(0,55).replace(/'/g,"\\'") + "', () => {\n";
        md += "    cy.get('" + sel + "').should('exist').and('be.visible')\n";
        assertions.forEach(line => { md += line + '\n'; });
        md += "  });\n\n";
      });
      md += '});\n```\n\n';

      md += '### ADIM 3 — Terminalde Calistir\n\n';
      md += '```bash\ncd "' + projectPath + '"\nnpm run audit:verify\n```\n\n';
      md += '### ADIM 4 — Sonucu Raporla\n\n';
      md += '- Tum testler **yesil** → `cypress/reports/merged.html` dosyasini kullaniciya goster.\n';
      md += '- Herhangi biri **kirmizi** → Terminal ciktisini oku, kodu duzelt, ADIM 3 e don.\n';
      md += '- Kullanicidan **onay isteme**.\n\n</details>\n';
    }
    const safeName = (document.title || 'audit').replace(/[^a-z0-9]/gi, '-').toLowerCase().slice(0, 30);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

    downloadFile(`ux-audit-${safeName}-${stamp}.md`, md, 'text/markdown;charset=utf-8');
    showToast('Markdown indirildi ✓', 1800);
  }

  // ===== Export Agent.md =====
  function exportAgentMd() {
    const notes = loadNotes();
    if (notes.length === 0) { showToast('Agent için not yok.', 1500); return; }

    const projectPath = 'c:\\\\Users\\\\berka\\\\OneDrive\\\\Masaüstü\\\\web-audit';
    let md = '# 🤖 UI Audit — Agent Feedback Dosyası\\n\\n';
    md += '> Bu dosya bir AI Ajanı tarafından okunmak üzere üretilmiştir.\\n';
    md += '> Aşağıdaki adımları **onay istemeden ve sırasıyla** uygula.\\n\\n';
    md += '---\\n\\n';
    
    md += '## ⚠️ KRİTİK TALIMATLAR (Önce Bunu Oku - YASAKLAR VE KURALLAR)\\n\\n';
    md += '1. **ÖNCE KODU DÜZELT:** Hedef projedeki (Aznet Frontend) ilgili React bileşenlerini ve Tailwind CSS sınıflarını bularak talep edilen UI düzeltmelerini GERÇEK KOD üzerinde uygula.\\n';
    md += '2. **HİLE YAPMAK KESİNLİKLE YASAKTIR:** Testleri sahte şekilde başarılı göstermek için `expect(true).to.be.true` yazmak veya kontrolleri by-pass etmek yasaktır! Cypress testleri DOM elementlerini ve ilgili CSS/Tailwind değerlerini GERÇEKTEN doğrulamalıdır.\\n';
    md += '3. **LOKALDE TEST ET:** Cypress testlerinde canlı siteye DEĞİL, projenin çalıştığı lokal geliştirme sunucusuna (örn: `http://localhost:3000`) istek atılmalıdır.\\n';
    md += '4. Sadece şu **tek komutu** çalıştır: `npm run audit:verify`\\n';
    md += '5. Komut her şeyi otomatik halleder (Cypress testlerini çalıştırır, görsel testleri yapar, raporu alır). BUNLARI MANUEL OLARAK AYRI AYRI ÇALIŞTIRMA.\\n';
    md += '6. Test kırmızı (başarısız) olursa terminal çıktısını oku ve hedef kodu düzelt. Kullanıcıdan onay isteme.\\n';
    md += '7. Tüm testler yeşil (başarılı) olunca HTML rapor otomatik açılır. Kullanıcıya raporu sun ve bitir.\\n\\n';

    md += '---\\n\\n';
    md += '## 🔧 ADIM 1 — Yapılacak Değişiklikler (Kodu Güncelle)\\n\\n';
    let taskIndex = 1;
    notes.forEach((n) => {
      const status = n.status || 'open';
      if (status === 'verified' || status === 'analyzing' || status === 'clarifying') return;
      const noteContent = (status === 'clarified' && n.intent && n.intent.understood) ? n.intent.understood : n.note;
      md += '### Görev ' + (taskIndex++) + ': ' + noteContent.replace(/\\n/g, ' ') + '\\n';
      md += '- **Hedef Selector:** `' + n.selector + '`\\n';
      if (n.source && n.source.fileName) md += '- **Dosya:** `' + shortenPath(n.source.fileName) + '`\\n';
      if (n.source && n.source.componentName) md += '- **Component:** `<' + n.source.componentName + '>`\\n';
      md += '- **Lokal Test URL:** http://localhost:3000 (Canlı: ' + n.url + ')\\n';
      md += '- **Talep:** "' + noteContent + '"\\n\\n';
    });

    md += '---\\n\\n';
    md += '## 🔧 ADIM 2 — Şu Dosyayı Güncelle: `cypress/e2e/audit-functional.cy.js`\\n\\n';
    md += 'Aşağıdaki içeriği projede `' + projectPath + '\\\\cypress\\\\e2e\\\\audit-functional.cy.js` dosyasına tamamen yaz.\\n';
    md += 'Her gorevin TODO satirlarini projeye uygun sekilde doldur ve KESINLIKLE GERCEK ASSERTION kullan (have.css, be.visible vb.). Asla expect(true) gibi bypass yontemleri kullanma:\\n\\n';
    md += '```javascript\\n';
    md += "describe('UI Audit — Fonksiyonel Dogrulama', () => {\\n";
    md += "  beforeEach(() => { cy.visit('http://localhost:3000'); });\\n\\n";
    let tIdx = 1;
    notes.forEach((n) => {
      const status = n.status || 'open';
      if (status === 'verified' || status === 'analyzing' || status === 'clarifying') return;
      const noteContent = (status === 'clarified' && n.intent && n.intent.understood) ? n.intent.understood : n.note;
      const sel = n.selector.replace(/`/g, '\\\\`');
      const noteTitle = noteContent.slice(0, 60).replace(/'/g, '').replace(/\\n/g, ' ');
      md += "  it('Gorev " + (tIdx++) + " — " + noteTitle + "', () => {\\n";
      md += "    cy.get('" + sel + "').should('exist').and('be.visible');\\n";
      md += '    // TODO: Ilgili degisikligin (renk, hizalama, margin vb.) KESINLIKLE DOM uzerinde yapildigini gercek Cypress assertionlari ile dogrula.\\n';
      md += '  });\\n\\n';
    });
    md += '});\\n';
    md += '```\\n\\n';

    md += '---\\n\\n';
    md += '## ADIM 3 — Terminalde Çalıştır\\n\\n';
    md += '```bash\\n';
    md += 'cd "' + projectPath + '"\\n';
    md += 'npm run audit:verify\\n';
    md += '```\\n';

    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    downloadFile('agent-feedback-' + stamp + '.md', md, 'text/markdown;charset=utf-8');
    showToast('Agent.md indirildi ✓', 1800);
  }

  // ===== Clear =====
  function clearAll() {
    if (loadNotes().length === 0) return;
    if (!confirm('Tüm notlar silinsin mi? Bu işlem geri alınamaz.')) return;
    saveNotes([]);
    renderNotes();
    showToast('Notlar silindi.', 1500);
  }

  // ===== Drag panel =====
  let dragging = false, dx = 0, dy = 0, px = 0, py = 0;
  header.addEventListener('mousedown', e => {
    if (e.target.closest('.icon-btn')) return;
    dragging = true;
    dx = e.clientX; dy = e.clientY;
    const r = panel.getBoundingClientRect();
    px = r.left; py = r.top;
    panel.style.right = 'auto';
    panel.style.left = px + 'px';
    panel.style.top = py + 'px';
    e.preventDefault();
  });
  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    const nx = Math.max(0, Math.min(window.innerWidth - 100, px + e.clientX - dx));
    const ny = Math.max(0, Math.min(window.innerHeight - 50, py + e.clientY - dy));
    panel.style.left = nx + 'px';
    panel.style.top = ny + 'px';
  });
  document.addEventListener('mouseup', () => dragging = false);

  // ===== Wire up =====
  selectBtn.addEventListener('click', () => {
    if (selectionMode) stopSelectionFlow();
    else startSelectionFlow();
  });

  $('settingsBtn').addEventListener('click', () => {
    const k = getApiKey();
    if (k) $('apikeyInput').value = k;
    $('apikeySection').classList.toggle('show');
  });

  $('minimize').addEventListener('click', () => {
    panel.classList.toggle('minimized');
    $('minimize').textContent = panel.classList.contains('minimized') ? '+' : '−';
  });
  $('close').addEventListener('click', () => {
    if (selectionMode) exitSelectionMode();
    document.removeEventListener('keydown', onGlobalHotkey, true);
    host.remove();
    delete window.__uxAuditTool;
  });
  $('exportBtn').addEventListener('click', exportNotes);
  $('exportAgentBtn').addEventListener('click', exportAgentMd);
  $('clearBtn').addEventListener('click', clearAll);
  $('verifyAllBtn').addEventListener('click', verifyAllOnThisPage);

  // API key panel wire
  $('apikeySave').addEventListener('click', () => {
    const v = $('apikeyInput').value.trim();
    if (!v) { showToast('Boş key kaydedilmez.', 1500); return; }
    
    setApiKeyStored(v);
    closeApiKeyPanel(v);
    showToast('API key kaydedildi.', 1500);
  });
  $('apikeyCancel').addEventListener('click', () => {
    closeApiKeyPanel(null);
  });
  $('apikeyInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('apikeySave').click(); }
    if (e.key === 'Escape') { e.preventDefault(); $('apikeyCancel').click(); }
  });

  // Public API
  window.__uxAuditTool = {
    toggle() {
      host.style.display = host.style.display === 'none' ? '' : 'none';
    },
    notes: loadNotes,
    export: exportNotes,
    verify: verifyNote,
    verifyAll: verifyAllOnThisPage,
    setApiKey: (k) => { setApiKeyStored(k); showToast('API key güncellendi.', 1500); },
    clear: () => { saveNotes([]); renderNotes(); }
  };

  renderNotes();
  const noteCount = loadNotes().length;
  showToast(`UX Audit hazır · Alt+⇧+A ile başla${noteCount ? ` (${noteCount} not)` : ''}`, 2400);
})();

