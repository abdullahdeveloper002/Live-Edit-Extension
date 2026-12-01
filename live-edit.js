/*!
 * LiveEdit 4.2 — click anything on a website and edit it right there. Only you see the changes.
 *
 * HOW TO START
 *   1. Open the website you want to edit.
 *   2. Press F12 and open the Console tab.
 *   3. Paste this whole file and press Enter.
 *      (First paste in Chrome: type  allow pasting  and press Enter, then paste again.)
 */
(() => {
    'use strict';
    // The browser extension loads LiveEdit "quietly" after a refresh: saved changes show, the panel stays closed.
    const QUIET = window.__liveEditQuiet === true;
    try { delete window.__liveEditQuiet; } catch { /* fine */ }
    if (window.LiveEdit && typeof window.LiveEdit.panel === 'function') {
        if (!QUIET) window.LiveEdit.panel(); // already running: show the panel again
        return;
    }

    const FROM_TAG = !!document.currentScript; // null when pasted into the console
    const STORE = 'liveedit:changes';      // localStorage: your saved changes on this website
    const SETTINGS = 'liveedit:settings';  // localStorage: panel side and width on this website
    const OLD_PREFS = 'liveedit:prefs';    // the settings' name before LiveEdit 4.2 (moved automatically)
    const SCHEMA = 2;                      // version of the saved format, so later versions can read it
    const TYPES = ['text', 'html', 'css', 'attr'];
    const UI_FONT = 'Poppins, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

    // ================================================================ helpers
    const ls = {
        get(k) { try { return localStorage.getItem(k); } catch { return null; } },
        set(k, v) {
            try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch { return false; }
        },
    };
    const valid = (c) => !!c && typeof c.sel === 'string' && TYPES.includes(c.type) && typeof c.page === 'string'
        && (c.type === 'css' || c.type === 'attr' ? typeof c.name === 'string' : true)
        && (typeof c.value === 'string' || (c.type === 'attr' && c.value === null));
    const keyOf = (c) => [c.page, c.type === 'html' ? 'text' : c.type, c.sel, c.name || ''].join('|');
    const kebab = (k) => (k.startsWith('--') ? k : k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()));
    const relevant = (c) => c.page === '*' || c.page === location.pathname;
    const sortT = (list) => list.sort((a, b) => (a.t || 0) - (b.t || 0));
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const short = (v, n = 60) => {
        if (v == null) return '';
        const s = String(v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        return s.length > n ? s.slice(0, n - 1) + '…' : s;
    };

    // ================================================================ how changes are saved (localStorage)
    // Saved changes are a readable document (DevTools › Application › Local Storage › "liveedit:changes"):
    //
    //   {
    //     "app": "LiveEdit",
    //     "schemaVersion": 2,
    //     "website": "example.com",
    //     "savedAt": "2026-12-01T15:02:11.123Z",
    //     "totalChanges": 2,
    //     "pages": {
    //       "All pages": [ ...changes shown on every page of the website... ],
    //       "/pricing": [
    //         { "time": "2026-12-01T15:01:50.001Z", "element": "Heading", "action": "Text color",
    //           "type": "style", "selector": "h1", "property": "color", "value": "#dc2626" }
    //       ]
    //     }
    //   }
    //
    // type: "text" (plain text), "content" (text with formatting, or moved/copied items), "style" (a CSS property,
    // in "property"), "attribute" (an HTML attribute, in "attribute"; value null means removed).
    // "automatic": true marks a change LiveEdit added to make another one work (e.g. removing srcset when an image
    // is replaced). Changes made in one step share the same "time". Times are UTC (ISO 8601).
    const ALL_PAGES = 'All pages';
    const TYPE_NAMES = { text: 'text', html: 'content', css: 'style', attr: 'attribute' };
    const TYPE_CODES = { text: 'text', content: 'html', style: 'css', attribute: 'attr' };

    function writeChanges(list) {
        if (!list.length) return null; // nothing saved: no entry at all
        const pageOf = (c) => (c.page === '*' ? ALL_PAGES : c.page);
        const pages = {};
        const sortKey = (k) => (k === ALL_PAGES ? '' : k); // "All pages" first, then each page by its address
        for (const k of [...new Set(list.map(pageOf))].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))) pages[k] = [];
        for (const c of list) {
            const o = {};
            if (c.t) o.time = new Date(c.t).toISOString();
            if (c.label) o.element = c.label;
            if (c.what) o.action = c.what;
            o.type = TYPE_NAMES[c.type];
            o.selector = c.sel;
            if (c.type === 'css') o.property = c.name;
            if (c.type === 'attr') o.attribute = c.name;
            o.value = c.value;
            if (c.aux) o.automatic = true;
            pages[pageOf(c)].push(o);
        }
        return JSON.stringify({
            app: 'LiveEdit',
            schemaVersion: SCHEMA,
            website: location.hostname || 'local file',
            savedAt: new Date().toISOString(),
            totalChanges: list.filter((c) => !c.aux).length,
            pages,
        }, null, 2);
    }

    function readChanges(raw) {
        let data = null;
        try { data = JSON.parse(raw); } catch { return []; }
        if (Array.isArray(data)) return data.filter(valid); // saved by LiveEdit 4.1 or older: a plain list
        if (!data || typeof data !== 'object' || !data.pages || typeof data.pages !== 'object') return [];
        const list = [];
        for (const [page, items] of Object.entries(data.pages)) {
            if (!Array.isArray(items)) continue;
            for (const o of items) {
                if (!o || typeof o !== 'object') continue;
                const c = { page: page === ALL_PAGES ? '*' : page, type: TYPE_CODES[o.type], sel: o.selector };
                if (c.type === 'css') c.name = o.property;
                if (c.type === 'attr') c.name = o.attribute;
                c.value = o.value === undefined ? null : o.value;
                if (o.element) c.label = String(o.element);
                if (o.action) c.what = String(o.action);
                if (o.automatic === true) c.aux = true;
                const t = Date.parse(o.time);
                if (!isNaN(t)) c.t = t;
                if (valid(c)) list.push(c);
            }
        }
        return sortT(list);
    }

    const BADGE = 'background:#4f46e5;color:#fff;padding:2px 6px;border-radius:3px;font-weight:600';
    const log = (msg) => console.log('%cLiveEdit%c ' + msg, BADGE, '');
    const warn = (msg) => console.warn('LiveEdit: ' + msg);

    // Sites with Trusted Types (e.g. Google) block plain innerHTML strings.
    let ttPolicy = null;
    try { if (window.trustedTypes) ttPolicy = trustedTypes.createPolicy('liveedit', { createHTML: (s) => s }); } catch { /* not allowed */ }
    const setHTML = (el, html) => { el.innerHTML = ttPolicy ? ttPolicy.createHTML(html) : html; };

    // ================================================================ state
    const savedRaw = ls.get(STORE);
    let savedJSON = JSON.stringify(readChanges(savedRaw)); // what is saved in the browser
    let state = JSON.parse(savedJSON);                     // what is on the page now
    if (/^\s*\[/.test(savedRaw || '')) ls.set(STORE, writeChanges(state)); // saved by an older LiveEdit: rewrite it readably
    let allPages = false;
    const isDirty = () => JSON.stringify(state) !== savedJSON;

    // ================================================================ elements, selectors, friendly names
    const isOurs = (el) => !!(el && el.closest && el.closest('[data-liveedit-ui]'));

    function selectorFor(el) {
        const parts = [];
        for (; el && el.nodeType === 1; el = el.parentElement) {
            if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) {
                parts.unshift('#' + CSS.escape(el.id));
                break;
            }
            if (el === document.body || el === document.documentElement) {
                parts.unshift(el.tagName.toLowerCase());
                break;
            }
            let i = 1;
            for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) i++;
            parts.unshift(el.tagName.toLowerCase() + ':nth-of-type(' + i + ')');
        }
        return parts.join(' > ');
    }

    function toSel(target) {
        if (target instanceof Element) return selectorFor(target);
        if (typeof target !== 'string' || !target.trim()) throw new Error('give a CSS selector like "h1" or an element like $0');
        document.querySelector(target); // throws a clear error if the selector is invalid
        return target.trim();
    }

    const find = (sel) => { try { return [...document.querySelectorAll(sel)]; } catch { return []; } };

    // An element whose own text can be typed over (has text directly inside it).
    function isTextual(el) {
        if (!el || el === document.body || el instanceof SVGElement) return false;
        if (/^(IMG|PICTURE|VIDEO|AUDIO|IFRAME|INPUT|SELECT|TEXTAREA|CANVAS|HR|BR|HTML)$/.test(el.tagName)) return false;
        for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) return true;
        return false;
    }
    const hasText = (el) => !!el && !/^(IMG|PICTURE|VIDEO|IFRAME|INPUT|SELECT|TEXTAREA|CANVAS)$/.test(el.tagName) && !!el.textContent.trim();

    const NAMES = {
        h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading', p: 'Paragraph', a: 'Link',
        button: 'Button', img: 'Image', picture: 'Image', video: 'Video', iframe: 'Embedded content', ul: 'List', ol: 'List',
        li: 'List item', nav: 'Menu', header: 'Header', footer: 'Footer', section: 'Section', article: 'Article', aside: 'Side area',
        main: 'Main area', form: 'Form', input: 'Input field', textarea: 'Text box', select: 'Dropdown', label: 'Label',
        strong: 'Bold text', b: 'Bold text', em: 'Italic text', i: 'Italic text', small: 'Small text', blockquote: 'Quote',
        table: 'Table', tr: 'Table row', td: 'Table cell', th: 'Table cell', figure: 'Figure', figcaption: 'Caption',
        span: 'Text', hr: 'Divider',
    };
    const HINTS = {
        card: 'Card', cards: 'Cards', hero: 'Hero', banner: 'Banner', header: 'Header', footer: 'Footer', menu: 'Menu', nav: 'Menu',
        navbar: 'Menu', logo: 'Logo', button: 'Button', btn: 'Button', cta: 'Button', title: 'Title', subtitle: 'Subtitle',
        badge: 'Badge', price: 'Price', pricing: 'Pricing', feature: 'Feature', features: 'Features', testimonial: 'Testimonial',
        team: 'Team', gallery: 'Gallery', container: 'Container', wrapper: 'Container', column: 'Column', col: 'Column',
    };
    function nameOf(el) {
        if (!el || el.nodeType !== 1) return 'Item';
        if (el === document.body) return 'Page';
        const tag = el.tagName.toLowerCase();
        if (/^(h[1-6]|p|img|picture|video|iframe|input|textarea|select|li|ul|ol|table|tr|td|th|blockquote|hr|label)$/.test(tag)) return NAMES[tag];
        const words = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')).toLowerCase().split(/[^a-z]+/);
        for (const w of words) if (HINTS[w]) return HINTS[w];
        if (NAMES[tag]) return NAMES[tag];
        if (el instanceof SVGElement) return 'Graphic';
        return isTextual(el) ? 'Text' : 'Box';
    }

    const PROP_NAMES = {
        'font-family': 'Font', 'font-size': 'Text size', 'font-weight': 'Text weight', color: 'Text color', 'text-align': 'Alignment',
        'line-height': 'Line spacing', 'letter-spacing': 'Letter spacing', 'font-style': 'Italic', 'text-decoration-line': 'Underline',
        'text-transform': 'Capitals', 'background-color': 'Background color', 'background-image': 'Background image',
        'background-size': 'Background fit', 'background-position': 'Background position', padding: 'Space inside',
        'margin-top': 'Space above', 'margin-bottom': 'Space below', width: 'Width', height: 'Height', 'border-width': 'Border thickness',
        'border-style': 'Border style', 'border-color': 'Border color', 'border-radius': 'Corner roundness', opacity: 'Opacity',
        'box-shadow': 'Shadow', display: 'Visibility', 'object-fit': 'Image fit', translate: 'Position',
    };
    // Moving an item uses the CSS "translate" setting: it is drawn shifted while its place in the page
    // stays the same, so nothing around it jumps, and Undo or Put back returns it straight away.
    const MOVE = 'translate';

    // ================================================================ applying changes
    const ORIG = new WeakMap();      // element -> original values (for undo / reset)
    const HTML_DONE = new WeakMap(); // element -> { value, out } for html changes already applied
    const touched = [];              // elements changed so far, in order

    function restoreNode(el, o) {
        if ('html' in o) setHTML(el, o.html);
        for (const p in o.css) el.style.setProperty(p, o.css[p][0], o.css[p][1]);
        if (el.getAttribute('style') === '') el.removeAttribute('style');
        for (const n in o.attr) {
            if (o.attr[n] == null) el.removeAttribute(n);
            else el.setAttribute(n, o.attr[n]);
        }
    }

    // The element's original HTML, with any of our earlier changes inside it undone.
    function pristineHTML(el) {
        const inside = touched.filter((t) => t !== el && el.contains(t));
        if (!inside.length) return el.innerHTML;
        const clone = el.cloneNode(true);
        const pathOf = (node) => {
            const p = [];
            for (let n = node; n !== el; n = n.parentElement) p.unshift([...n.parentElement.children].indexOf(n));
            return p;
        };
        const pairs = inside.map((t) => [pathOf(t).reduce((n, i) => (n ? n.children[i] : null), clone), ORIG.get(t)]);
        for (let i = pairs.length - 1; i >= 0; i--) if (pairs[i][0] && pairs[i][1]) restoreNode(pairs[i][0], pairs[i][1]);
        return clone.innerHTML;
    }

    function remember(el, c) {
        let o = ORIG.get(el);
        if (!o) {
            o = { css: Object.create(null), attr: Object.create(null) };
            ORIG.set(el, o);
            touched.push(el);
        }
        if (c.type === 'text' || c.type === 'html') {
            if (!('html' in o)) o.html = pristineHTML(el);
        } else if (c.type === 'css') {
            if (!(c.name in o.css)) o.css[c.name] = [el.style.getPropertyValue(c.name), el.style.getPropertyPriority(c.name)];
        } else if (!(c.name in o.attr)) {
            o.attr[c.name] = el.getAttribute(c.name);
        }
    }

    function applyOne(el, c) {
        switch (c.type) {
            case 'text':
                if (el.textContent === c.value) return;
                remember(el, c);
                el.textContent = c.value;
                break;
            case 'html': {
                const done = HTML_DONE.get(el);
                if (done && done.value === c.value && done.out === el.innerHTML) return;
                remember(el, c);
                setHTML(el, c.value);
                HTML_DONE.set(el, { value: c.value, out: el.innerHTML });
                break;
            }
            case 'css':
                if (el.style.getPropertyValue(c.name) === c.value && el.style.getPropertyPriority(c.name) === 'important') return;
                remember(el, c);
                el.style.setProperty(c.name, c.value, 'important');
                break;
            case 'attr':
                if (el.getAttribute(c.name) === c.value) return;
                remember(el, c);
                if (c.value == null) el.removeAttribute(c.name);
                else el.setAttribute(c.name, c.value);
                break;
        }
    }

    let observer = null;
    let editing = null;        // element being typed into
    let drag = null;           // the item being dragged to a new place
    let swallowClick = false;  // the click that ends a drag must not select or start typing
    let dragMode = false;      // the Drag button is on: pressing on the page drags things
    let pendingRender = false; // a full re-render waits until typing ends
    let selected = null;
    let selSel = '';

    function applyAll() {
        for (const c of state) {
            if (!relevant(c)) continue;
            const content = c.type === 'text' || c.type === 'html';
            for (const el of find(c.sel)) {
                if (isOurs(el)) continue;
                // never rewrite the text being typed; styles on the typed element itself are fine
                if (editing && (content ? editing.contains(el) || el.contains(editing) : el !== editing && editing.contains(el))) continue;
                if (drag && drag.started && el === drag.el && (c.name === MOVE || c.name === 'opacity')) continue; // being dragged
                try { applyOne(el, c); } catch { /* skip a broken change, keep going */ }
            }
        }
        if (observer) observer.takeRecords(); // ignore the DOM mutations we just made ourselves
        if (selected && !selected.isConnected) selected = find(selSel)[0] || null; // element was rebuilt: find it again
    }

    function restoreAll() {
        for (let i = touched.length - 1; i >= 0; i--) {
            const el = touched[i];
            const o = ORIG.get(el);
            if (o) restoreNode(el, o);
            ORIG.delete(el);
            HTML_DONE.delete(el);
        }
        touched.length = 0;
    }

    function render() {
        if (editing) { pendingRender = true; return; }
        restoreAll();
        applyAll();
    }

    // Re-apply when the site adds or re-draws content (React, Vue, sliders, etc.)
    let scheduled = false;
    function schedule() {
        if (scheduled) return;
        scheduled = true;
        const run = () => { if (scheduled) { scheduled = false; applyAll(); } };
        if (window.requestAnimationFrame) requestAnimationFrame(run);
        setTimeout(run, 50);
    }
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

    // ================================================================ changes, undo, redo
    let fromPanel = false;
    const history = [];      // { kind: 'set', t, group, replaced } | { kind: 'remove', removed }
    const redoStack = [];
    let lastT = 0;
    const nextT = () => (lastT = Math.max(Date.now(), lastT + 1, ...state.map((c) => (c.t || 0) + 1)));

    // absorb: older changes that this one takes over (Undo brings them back)
    function commit(changes, msg, group, absorb = []) {
        for (const c of changes) c.page = c.page || (allPages ? '*' : location.pathname);
        if (changes.every((c) => state.some((x) => keyOf(x) === keyOf(c) && x.value === c.value))) {
            if (msg) log(msg);
            return;
        }
        redoStack.length = 0;
        const top = history[history.length - 1];
        const merge = !!group && !!top && top.kind === 'set' && top.group === group; // one undo step per field edit
        const t = merge ? top.t : nextT();
        const replaced = absorb.filter((x) => state.includes(x));
        state = state.filter((x) => !replaced.includes(x));
        for (const c of changes) {
            c.t = t;
            const k = keyOf(c);
            const old = state.find((x) => keyOf(x) === k);
            if (old && old.t !== t) replaced.push(old);
            state = state.filter((x) => keyOf(x) !== k);
            // New content for an element includes everything inside it, so older changes inside it are absorbed.
            if (c.type === 'text' || c.type === 'html') {
                const boxes = find(c.sel);
                if (boxes.length) {
                    state = state.filter((x) => {
                        if (x.t === t || !(x.page === c.page || c.page === '*')) return true;
                        const inside = find(x.sel).some((el) => boxes.some((b) => b !== el && b.contains(el)));
                        if (inside) replaced.push(x);
                        return !inside;
                    });
                }
            }
            state.push(c);
        }
        if (merge) top.replaced.push(...replaced);
        else {
            history.push({ kind: 'set', t, group, replaced });
            if (history.length > 300) history.shift();
        }
        applyAll();
        notify();
        if (msg) log(msg);
    }

    function removeWhere(pred, msg, withUndo) {
        const removed = state.filter(pred);
        if (!removed.length) return;
        state = state.filter((c) => !removed.includes(c));
        history.push({ kind: 'remove', removed });
        redoStack.length = 0;
        render();
        notify();
        if (msg) say(msg, withUndo);
    }

    function undo() {
        let h = history.pop();
        if (!h) {
            if (!state.length) return;
            h = { kind: 'set', t: Math.max(...state.map((c) => c.t || 0)), group: null, replaced: [] };
        }
        if (h.kind === 'remove') {
            state = sortT(state.concat(h.removed));
            redoStack.push(h);
        } else {
            const added = state.filter((c) => c.t === h.t);
            state = sortT(state.filter((c) => c.t !== h.t).concat(h.replaced));
            redoStack.push({ ...h, added });
        }
        render();
        notify();
    }

    function redo() {
        const r = redoStack.pop();
        if (!r) return;
        if (r.kind === 'remove') state = state.filter((c) => !r.removed.includes(c));
        else state = sortT(state.filter((c) => !r.replaced.includes(c)).concat(r.added));
        history.push(r);
        render();
        notify();
    }

    // ================================================================ save + download
    function save() {
        if (editing) { editing.blur(); stopEditing(); }
        if (!ls.set(STORE, writeChanges(state))) return say('Could not save. This browser blocked storage or it is full.');
        savedJSON = JSON.stringify(state);
        notify();
        say('Saved in this browser');
    }

    // Other tabs of the same site update after you save (unless they have unsaved work).
    window.addEventListener('storage', (e) => {
        if (e.key !== STORE || isDirty()) return;
        savedJSON = JSON.stringify(readChanges(e.newValue));
        state = JSON.parse(savedJSON);
        history.length = 0;
        redoStack.length = 0;
        render();
        notify();
    });

    window.addEventListener('beforeunload', (e) => {
        if (!isDirty()) return;
        e.preventDefault(); // the browser asks "Leave site?"
    });

    function buildScript() {
        const host = location.hostname || 'page';
        const file = 'liveedit-' + host.replace(/[^\w.-]/g, '_') + '.js';
        const data = JSON.stringify(state.map((c) => {
            const o = { page: c.page, type: c.type, sel: c.sel };
            if (c.name) o.name = c.name;
            o.value = c.value;
            return o;
        }), null, 2).replace(/<\//g, '<\\/');
        const usesPoppins = state.some((c) => c.type === 'css' && /poppins/i.test(String(c.value)));
        const font = usesPoppins // built-in Poppins (no download, so no website can block it)
            ? `\n  const POPPINS = ${JSON.stringify(POPPINS)};\n  if (window.FontFace && document.fonts && !window.__liveEditFont) {\n    window.__liveEditFont = true;\n    for (const [weight, b64] of Object.entries(POPPINS)) {\n      try {\n        const face = new FontFace('Poppins', Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)), { weight, style: 'normal' });\n        document.fonts.add(face);\n        face.load().catch(() => {});\n      } catch { /* the system font is used instead */ }\n    }\n  }\n`
            : '';
        const code = `/* LiveEdit changes for ${host} (${state.length} change${state.length === 1 ? '' : 's'}, ${new Date().toISOString().slice(0, 10)})
 *
 * To see the changes: open ${host}, press F12, paste this file into the Console and press Enter.
 * To publish them for every visitor: upload this file to the site and add before </body>:
 *     <script src="/${file}"></script>
 */
(() => {
  const changes = ${data};
${font}
  let timer = null;
  const apply = () => {
    const path = location.pathname;
    for (const c of changes) {
      if (c.page !== '*' && c.page !== path) continue;
      let els;
      try { els = document.querySelectorAll(c.sel); } catch { continue; }
      for (const el of els) {
        try {
          if (c.type === 'text') {
            if (el.textContent !== c.value) el.textContent = c.value;
          } else if (c.type === 'html') {
            if (el.__liveEdit !== c.value || el.__liveEditOut !== el.innerHTML) {
              el.innerHTML = c.value;
              el.__liveEdit = c.value;
              el.__liveEditOut = el.innerHTML;
            }
          } else if (c.type === 'css') {
            if (el.style.getPropertyValue(c.name) !== c.value || el.style.getPropertyPriority(c.name) !== 'important') {
              el.style.setProperty(c.name, c.value, 'important');
            }
          } else if (c.type === 'attr') {
            if (c.value === null) { if (el.hasAttribute(c.name)) el.removeAttribute(c.name); }
            else if (el.getAttribute(c.name) !== c.value) el.setAttribute(c.name, c.value);
          }
        } catch { /* skip */ }
      }
    }
    observer.takeRecords(); // ignore the changes we just made ourselves
  };

  // The website redraws something? Put the changes back.
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(apply, 30); });
  apply();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
})();
`;
        return { file, code };
    }

    // keepMs: how long the file stays available (longer for images, which may wait for "allow multiple downloads")
    function saveBlob(blob, name, keepMs = 2000) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.setAttribute('data-liveedit-ui', ''); // so edit mode doesn't block this click
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), keepMs);
    }

    function downloadScript() {
        if (!state.length) return say('Make a change first, then download it.');
        const { file, code } = buildScript();
        saveBlob(new Blob([code], { type: 'text/javascript' }), file);
        say('Script downloaded');
    }

    // ================================================================ images: find + download
    const MIME_EXT = {
        'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/pjpeg': 'jpg', 'image/png': 'png', 'image/apng': 'png', 'image/gif': 'gif',
        'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/x-icon': 'ico',
        'image/vnd.microsoft.icon': 'ico', 'image/tiff': 'tif',
    };
    const IMG_EXT = /\.(jpe?g|png|apng|gif|webp|avif|svg|bmp|ico|tiff?)$/i;
    const absUrl = (u) => { if (!u) return ''; try { return new URL(u, document.baseURI).href; } catch { return ''; } };
    const cssUrls = (v) => [...String(v || '').matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)].map((m) => absUrl(m[2])).filter(Boolean);

    // srcset="a.jpg 400w, b.jpg 2x" -> [{ url, size }], size = width in pixels (a density is multiplied by the shown width)
    function srcsetList(s, shownWidth) {
        const str = String(s || '');
        const out = [];
        let i = 0;
        while (i < str.length) {
            while (i < str.length && /[\s,]/.test(str[i])) i++;
            let j = i;
            while (j < str.length && !/\s/.test(str[j])) j++;
            let url = str.slice(i, j);
            let desc = '';
            if (/,$/.test(url)) url = url.replace(/,+$/, '');
            else {
                const k = str.indexOf(',', j);
                desc = str.slice(j, k < 0 ? str.length : k).trim();
                j = k < 0 ? str.length : k + 1;
            }
            i = j;
            if (!url) continue;
            const m = /^(\d+(?:\.\d+)?)([wx])$/i.exec(desc);
            out.push({ url, size: !m ? shownWidth : m[2].toLowerCase() === 'w' ? +m[1] : +m[1] * shownWidth });
        }
        return out;
    }

    // The sharpest copy of a picture the website offers: srcset often lists bigger versions than the one on screen.
    function bestImage(img) {
        const shown = img.currentSrc || (img.getAttribute('src') ? img.src : '');
        let url = shown;
        let w = img.naturalWidth || 0;
        let ht = img.naturalHeight || 0;
        const lazy = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original');
        if (lazy && (!shown || /^data:/i.test(shown))) { url = lazy; w = ht = 0; } // a "lazy" image that hasn't loaded yet
        const base = img.width || w || 1;
        let top = null;
        for (const c of [...srcsetList(img.getAttribute('srcset'), base), ...srcsetList(img.getAttribute('data-srcset'), base)]) {
            if (!top || c.size > top.size) top = c;
        }
        if (top && top.size > w) {
            const ratio = w && ht ? ht / w : 0;
            url = top.url;
            w = Math.round(top.size);
            ht = ratio ? Math.round(w * ratio) : 0;
        }
        return { url: absUrl(url), w, h: ht };
    }

    // Every picture on the page: images, background images and video covers (also inside web components).
    async function scanImages() {
        const found = new Map();
        const add = (url, el, kind, w = 0, ht = 0, thumb = '') => {
            if (!/^(https?|data|blob):/i.test(url) || found.has(url)) return;
            found.set(url, { url, el, kind, w, h: ht, thumb: thumb || url });
        };
        const visit = (root) => {
            for (const el of root.querySelectorAll('*')) {
                if (isOurs(el)) continue;
                if (el.tagName === 'IMG') {
                    const b = bestImage(el);
                    add(b.url, el, 'Image', b.w, b.h, el.naturalWidth > 2 ? el.currentSrc : ''); // not a 1-pixel placeholder
                } else if (el.tagName === 'VIDEO' && el.getAttribute('poster')) add(absUrl(el.poster), el, 'Video cover');
                const bg = getComputedStyle(el).backgroundImage;
                if (bg && bg !== 'none') for (const u of cssUrls(bg)) add(u, el, 'Background');
                if (el.shadowRoot) visit(el.shadowRoot);
            }
        };
        visit(document);
        const list = [...found.values()];
        // Ask the browser for sizes we don't know yet (these images are usually loaded already, so it's quick).
        await Promise.all(list.filter((it) => !it.w || !it.h).map((it) => new Promise((done) => {
            const im = new Image();
            im.onload = () => { it.w = im.naturalWidth; it.h = im.naturalHeight; done(); };
            im.onerror = () => { it.broken = true; done(); };
            im.src = it.url;
            setTimeout(done, 1500);
        })));
        for (const it of list) it.small = it.w > 0 && it.h > 0 && it.w < 64 && it.h < 64; // icons
        // leave out broken images, and spacers / tracking pixels
        return list.filter((it) => !it.broken && !(it.w > 0 && it.h > 0 && (it.w <= 2 || it.h <= 2)));
    }

    function imageName(url) {
        if (/^data:/i.test(url)) return 'Embedded image';
        if (/^blob:/i.test(url)) return 'Image';
        try {
            const u = new URL(url);
            const last = u.pathname.split('/').filter(Boolean).pop() || '';
            try { return decodeURIComponent(last) || u.hostname; } catch { return last || u.hostname; }
        } catch { return 'Image'; }
    }

    function imageInfo(it) {
        const type = (/^data:image\/([\w.+-]+)/i.exec(it.url) || IMG_EXT.exec(imageName(it.url)) || [])[1];
        return [
            it.w && it.h ? `${it.w} × ${it.h}` : '',
            type ? type.replace(/\+xml$/i, '').replace(/^jpeg$/i, 'jpg').toUpperCase() : '',
            it.kind !== 'Image' ? it.kind : '',
        ].filter(Boolean).join(' · ');
    }

    // A file name with the right ending (.jpg, .png…) for what the file really is.
    function fileName(url, mime) {
        let base = /^https?:/i.test(url) ? imageName(url) : '';
        base = base.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '').slice(-120) || 'image';
        const want = MIME_EXT[String(mime || '').split(';')[0].trim().toLowerCase()];
        const have = (IMG_EXT.exec(base) || [])[1];
        const same = !!have && have.toLowerCase().replace('jpeg', 'jpg').replace('tiff', 'tif') === want;
        if (want && !same) base = (have ? base.slice(0, -have.length - 1) : base) + '.' + want;
        return base;
    }

    function dataBlob(url) {
        const m = /^data:([^,;]*)([^,]*),(.*)$/is.exec(url);
        if (!m) return null;
        if (!/;base64/i.test(m[2])) {
            let text = m[3];
            try { text = decodeURIComponent(text); } catch { /* use it as it is */ }
            return new Blob([text], { type: m[1] || 'text/plain' });
        }
        const bin = atob(m[3].replace(/\s+/g, ''));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: m[1] });
    }

    // Download from the page itself. Works for this website's own images and for sites that allow it.
    async function saveHere(it) {
        try {
            let blob = null;
            if (/^data:/i.test(it.url)) blob = dataBlob(it.url);
            else {
                const res = await fetch(it.url);
                if (res.ok) blob = await res.blob();
            }
            if (blob && blob.size && !/^(text\/|application\/json)/i.test(blob.type)) { // not an error page
                saveBlob(blob, fileName(it.url, blob.type), 120000);
                return true;
            }
        } catch { /* the website blocks it: copy the picture shown on screen instead */ }
        const img = it.el;
        if (img && img.tagName === 'IMG' && img.complete && img.naturalWidth && img.currentSrc === it.url) {
            try {
                const c = document.createElement('canvas');
                c.width = img.naturalWidth;
                c.height = img.naturalHeight;
                c.getContext('2d').drawImage(img, 0, 0);
                const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
                if (blob) { saveBlob(blob, fileName(it.url, 'image/png'), 120000); return true; }
            } catch { /* not allowed for pictures from other websites */ }
        }
        return false;
    }

    // In the browser extension, bridge.js passes downloads on to the extension, which can save images from any
    // website into one folder. Pasted into the console, LiveEdit downloads what the website allows.
    let bridge = false;
    const waiting = new Map(); // request id -> callback
    window.addEventListener('message', (e) => {
        const d = e.source === window && e.data;
        if (!d || typeof d !== 'object' || typeof d.__liveedit !== 'string') return;
        if (d.__liveedit === 'bridge') bridge = true;
        else if ((d.__liveedit === 'download-ack' || d.__liveedit === 'download-done') && waiting.has(d.id)) waiting.get(d.id)(d);
    });
    window.postMessage({ __liveedit: 'hello' }, '*');

    // Resolves with { ok, failed, folder }, or null when the extension doesn't answer.
    function viaExtension(urls) {
        return new Promise((resolve) => {
            const id = 'le' + Date.now().toString(36) + Math.random().toString(36).slice(2);
            let timer = null;
            const finish = (r) => { clearTimeout(timer); waiting.delete(id); resolve(r); };
            timer = setTimeout(() => finish(null), 1500); // no answer: the extension was reloaded or removed
            waiting.set(id, (d) => {
                if (d.__liveedit !== 'download-ack') return finish(d);
                clearTimeout(timer); // it's working on it
                timer = setTimeout(() => finish({ ok: 0, failed: urls.length }), 120000);
            });
            window.postMessage({ __liveedit: 'download', id, urls }, '*');
        });
    }

    async function pool(list, size, fn) {
        let next = 0;
        const worker = async () => { while (next < list.length) await fn(list[next++]); };
        await Promise.all(Array.from({ length: Math.min(size, list.length) }, worker));
    }

    // items: [{ url, el }]
    async function downloadImages(items) {
        const seen = new Set();
        items = (items || []).filter((it) => it && it.url && !seen.has(it.url) && seen.add(it.url));
        if (!items.length) return say('No image to download here');
        const total = items.length;
        let ok = 0;
        let failed = 0;
        let folder = '';
        let rest = items;
        const web = items.filter((it) => /^https?:/i.test(it.url));
        if (bridge && web.length) {
            say(total === 1 ? 'Downloading image…' : `Downloading ${total} images…`);
            const r = await viaExtension(web.map((it) => it.url));
            if (r && !r.error) {
                ok += r.ok || 0;
                failed += r.failed || 0;
                folder = r.folder || '';
                rest = items.filter((it) => !web.includes(it));
            } else bridge = false; // the extension is gone: download from the page instead
        }
        if (rest.length) {
            if (rest.length > 1) say(`Downloading ${rest.length} images… If the browser asks, allow multiple downloads.`);
            const blocked = [];
            await pool(rest, 4, async (it) => { if (await saveHere(it)) ok++; else blocked.push(it); });
            if (blocked.length === 1 && total === 1) {
                const w = window.open(blocked[0].url, '_blank');
                if (w) {
                    try { w.opener = null; } catch { /* fine */ }
                    return say('This website blocks the download. It opened in a new tab: right-click it › Save image as');
                }
            }
            failed += blocked.length;
        }
        const where = folder ? ' to Downloads › ' + folder.split('/').join(' › ') : '';
        if (!failed) say(total === 1 ? 'Image saved' + where : `${ok} images saved` + where);
        else if (!ok) say(total === 1 ? 'This website blocks downloading this image' : 'This website blocks downloading these images');
        else say(`${ok} saved, ${failed} could not be downloaded`);
    }

    // ================================================================ change builders
    function cssChange(el, sel, name, value) {
        return { type: 'css', sel, name, value: String(value), label: nameOf(el), what: PROP_NAMES[name] || name };
    }

    function imageChanges(img, url) {
        const sel = selectorFor(img);
        const list = [{ type: 'attr', sel, name: 'src', value: url, label: 'Image', what: 'Image replaced' }];
        // srcset / <picture> would keep showing the old image, so remove them too
        if (img.hasAttribute('srcset')) list.push({ type: 'attr', sel, name: 'srcset', value: null, aux: true });
        if (img.parentElement && img.parentElement.tagName === 'PICTURE') {
            for (const s of img.parentElement.querySelectorAll('source[srcset]')) list.push({ type: 'attr', sel: selectorFor(s), name: 'srcset', value: null, aux: true });
        }
        return list;
    }

    function parseCss(str) {
        const out = {};
        for (const part of String(str).split(/;|\n/)) {
            const i = part.indexOf(':');
            if (i > 0) {
                const k = part.slice(0, i).trim();
                const v = part.slice(i + 1).trim().replace(/\s*!important$/, '');
                if (k && v) out[k] = v;
            }
        }
        return out;
    }

    const mine = (name, sel = selSel) => {
        for (let i = state.length - 1; i >= 0; i--) {
            const c = state[i];
            if (c.type === 'css' && c.sel === sel && c.name === name && relevant(c)) return c;
        }
        return null;
    };
    const isDeleted = (sel) => { const c = mine('display', sel); return !!c && c.value === 'none'; };

    // Make an uploaded image small enough to keep in the browser.
    function fileToDataURL(file, max = 1600) {
        const raw = () => new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result);
            r.onerror = () => reject(new Error('Could not read that file.'));
            r.readAsDataURL(file);
        });
        if (!file || !/^image\//.test(file.type)) return Promise.reject(new Error('Please choose an image file.'));
        if (/svg|gif/.test(file.type)) return raw();
        return new Promise((resolve) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
                const c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(img.naturalWidth * scale));
                c.height = Math.max(1, Math.round(img.naturalHeight * scale));
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(url);
                resolve(c.toDataURL('image/webp', 0.86));
            };
            img.onerror = () => { URL.revokeObjectURL(url); resolve(raw()); };
            img.src = url;
        });
    }

    // ================================================================ UI state
    let ui = null;
    let editMode = true;
    let hovered = null;
    let session = 0;
    let activeTab = 'design';
    let collapsed = false;
    let editBefore = '';
    let pop = null;          // the open popover: { el, anchor, onClose }
    let toastTimer = null;
    // Panel settings, saved per website as { app, schemaVersion, panelSide, panelWidth } under "liveedit:settings".
    function loadPrefs() {
        const read = (k) => { try { const v = JSON.parse(ls.get(k)); return v && typeof v === 'object' ? v : null; } catch { return null; } };
        const s = read(SETTINGS);
        const old = s ? null : read(OLD_PREFS) || {};
        const side = s ? s.panelSide : old.side;
        const width = Number(s ? s.panelWidth : old.width);
        return { side: side === 'left' ? 'left' : 'right', width: width > 0 ? width : 340 };
    }
    const prefs = loadPrefs();
    function savePrefs() {
        ls.set(SETTINGS, JSON.stringify({ app: 'LiveEdit', schemaVersion: SCHEMA, panelSide: prefs.side, panelWidth: Math.round(Number(prefs.width) || 340) }, null, 2));
        ls.set(OLD_PREFS, null);
    }
    if (ls.get(OLD_PREFS) != null) savePrefs(); // settings saved by an older LiveEdit: move them to the new name
    const active = () => !!ui && editMode && !collapsed;

    function h(tag, props, ...kids) {
        const el = document.createElement(tag);
        for (const [k, v] of Object.entries(props || {})) {
            if (v == null) continue;
            if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
            else if (k === 'class') el.className = v;
            else if (k in el) el[k] = v;
            else if (v !== false) el.setAttribute(k, v === true ? '' : String(v));
        }
        for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
        return el;
    }

    function say(text, withUndo) {
        if (!ui) return log(text);
        ui.toast.replaceChildren(h('span', {}, text),
            ...(withUndo ? [h('button', { onclick: () => { hideToast(); undo(); } }, 'Undo')] : []));
        const vw = document.documentElement.clientWidth;
        const w = collapsed ? 0 : panelWidth();
        ui.toast.style.left = (prefs.side === 'left' ? w + (vw - w) / 2 : (vw - w) / 2) + 'px';
        ui.toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(hideToast, 3500);
    }
    const hideToast = () => { if (ui) ui.toast.classList.remove('show'); };

    // Poppins is built into this file (POPPINS, near the end), so it never downloads anything:
    // websites with strict security rules (like chatgpt.com) can't block it, and it works offline.
    function loadFont() {
        if (window.__liveEditFont || !window.FontFace || !document.fonts) return;
        window.__liveEditFont = true;
        for (const [weight, b64] of Object.entries(POPPINS)) {
            try {
                const face = new FontFace('Poppins', Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { weight, style: 'normal' });
                document.fonts.add(face);
                face.load().catch(() => {});
            } catch { /* the system font is used instead */ }
        }
    }

    const PANEL_CSS = `
:host{all:initial}
*{box-sizing:border-box;margin:0;padding:0;font-family:${UI_FONT};color-scheme:light}
.hidden{display:none!important}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;text-align:center}
input{font:inherit;color:inherit}
button,input{font-family:${UI_FONT}}
input::placeholder{color:#94a3b8;opacity:1}
:focus-visible{outline:2px solid #4f46e5;outline-offset:1px}

.box{position:fixed;top:0;left:0;z-index:2147483640;pointer-events:none;border-radius:3px}
.hover{outline:1.5px solid rgba(79,70,229,.6)}
.picked{outline:2px solid #4f46e5}
.picked.typing{box-shadow:0 0 0 5px rgba(79,70,229,.14)}
.tag{position:absolute;left:-1.5px;bottom:100%;margin-bottom:5px;background:#4f46e5;color:#fff;font-size:11px;font-weight:500;line-height:1;padding:5px 8px;border-radius:5px;white-space:nowrap}

.tb{position:fixed;top:0;left:0;z-index:2147483646;display:flex;align-items:center;gap:2px;padding:4px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 10px 30px rgba(15,23,42,.12),0 2px 6px rgba(15,23,42,.06);color:#0f172a;white-space:nowrap}
.tbtn{height:32px;min-width:32px;padding:0 10px;border-radius:8px;font-size:12.5px;font-weight:500;color:#334155;display:inline-flex;align-items:center;justify-content:center;gap:7px}
.tbtn:hover{background:#f1f5f9;color:#0f172a}
.tbtn.on{background:#eef2ff;color:#4338ca}
.tbtn:disabled{opacity:.35;cursor:default;background:none}
.tb.away{opacity:0;pointer-events:none}
.cover{position:fixed;inset:0;z-index:2147483645;cursor:grabbing}
.hover.drop{outline:2px dashed #4f46e5;outline-offset:-2px;background:rgba(79,70,229,.05)}
.dropline{position:fixed;top:0;left:0;z-index:2147483646;background:#4f46e5;border-radius:3px;box-shadow:0 0 0 2px #fff;pointer-events:none}
.ghost{position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;display:flex;flex-direction:column;gap:2px;padding:7px 11px;background:#0f172a;color:#fff;border-radius:9px;font-size:12px;font-weight:600;line-height:1.35;white-space:nowrap;box-shadow:0 8px 20px rgba(15,23,42,.25)}
.ghost span{font-size:11px;font-weight:400;color:#cbd5e1}
.tbtn.danger{color:#dc2626}.tbtn.danger:hover{background:#fef2f2}
.tbtn.name{font-weight:600;color:#0f172a;gap:8px}
.tbtn.b{font-weight:700;font-size:14px}.tbtn.i{font-style:italic;font-size:14px}.tbtn.u{text-decoration:underline;font-size:14px}
.sep{width:1px;height:20px;background:#e2e8f0;margin:0 4px;flex:0 0 1px}
.step{display:inline-flex;align-items:center;height:32px;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden}
.step button{width:28px;height:100%;font-size:16px;line-height:1;color:#475569}.step button:hover{background:#f1f5f9}
.step span{min-width:32px;text-align:center;font-size:12.5px;font-weight:500;font-variant-numeric:tabular-nums}
.caret{display:inline-block;width:6px;height:6px;border-right:1.5px solid #64748b;border-bottom:1.5px solid #64748b;transform:translateY(-2px) rotate(45deg);flex:0 0 auto}
.sw{position:relative;display:inline-block;width:18px;height:18px;border-radius:5px;border:1px solid rgba(15,23,42,.18);overflow:hidden;flex:0 0 auto;background:#fff}
.sw.none::after{content:"";position:absolute;left:50%;top:-4px;bottom:-4px;width:1.5px;background:#ef4444;transform:rotate(45deg)}

.panel{position:fixed;top:0;bottom:0;right:0;z-index:2147483647;width:340px;display:flex;flex-direction:column;background:#fff;color:#0f172a;border-left:1px solid #e2e8f0;font-size:13px;line-height:1.45}
.panel.left{right:auto;left:0;border-left:0;border-right:1px solid #e2e8f0}
.resize{position:absolute;top:0;bottom:0;left:-3px;width:6px;cursor:col-resize;z-index:3}
.panel.left .resize{left:auto;right:-3px}
.resize:hover,.resize.active{background:rgba(79,70,229,.35)}
.head{display:flex;align-items:center;gap:8px;padding:16px 16px 12px}
.brand{flex:1;font-size:16px;font-weight:600;letter-spacing:-.01em}
.btn{height:32px;padding:0 12px;border:1px solid #e2e8f0;border-radius:8px;background:#fff;font-size:12.5px;font-weight:500;color:#334155;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap}
.btn:hover{background:#f8fafc;border-color:#cbd5e1;color:#0f172a}
.btn.primary{background:#4f46e5;border-color:#4f46e5;color:#fff}.btn.primary:hover{background:#4338ca;border-color:#4338ca}
.btn.danger:hover{color:#dc2626;border-color:#fecaca;background:#fef2f2}
.btn:disabled{opacity:.45;cursor:default}
.btn:disabled:hover{background:#fff;border-color:#e2e8f0;color:#334155}
.btn.primary:disabled:hover{background:#4f46e5;border-color:#4f46e5;color:#fff}
.btn.sm{height:28px;padding:0 10px;font-size:12px}
.btn.block{width:100%}
.seg{display:inline-flex;padding:3px;background:#f1f5f9;border-radius:9px;gap:2px}
.seg button{height:26px;padding:0 10px;border-radius:7px;font-size:12px;font-weight:500;color:#64748b}
.seg button:hover{color:#0f172a}
.seg button.on{background:#fff;color:#0f172a;box-shadow:0 1px 2px rgba(15,23,42,.12)}
.seg.full{display:flex}.seg.full button{flex:1;height:28px}
.editrow{display:flex;align-items:center;gap:12px;margin:0 16px 14px;padding:12px 14px;border:1px solid #e2e8f0;border-radius:12px}
.editrow .txt{flex:1;min-width:0}
.editrow b{display:block;font-size:13px;font-weight:600}
.editrow span{display:block;font-size:12px;color:#64748b}
.switch{position:relative;width:38px;height:22px;border-radius:999px;background:#cbd5e1;flex:0 0 38px;transition:background .15s}
.switch .knob{position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s}
.switch.on{background:#4f46e5}.switch.on .knob{transform:translateX(16px)}
.tabs{display:flex;gap:18px;padding:0 16px;border-bottom:1px solid #e2e8f0}
.tabs button{padding:10px 0;font-size:13px;font-weight:500;color:#64748b;border-bottom:2px solid transparent;margin-bottom:-1px;display:inline-flex;align-items:center;gap:6px}
.tabs button:hover{color:#0f172a}
.tabs button.on{color:#0f172a;border-bottom-color:#4f46e5}
.count{min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#f1f5f9;color:#475569;font-size:11px;line-height:18px;text-align:center}
.body{flex:1;overflow:auto;overscroll-behavior:contain}
.body::-webkit-scrollbar{width:8px}.body::-webkit-scrollbar-thumb{background:#e2e8f0;border-radius:8px}
.selhead{padding:16px 16px 14px;border-bottom:1px solid #f1f5f9}
.selhead .nm{font-size:16px;font-weight:600}
.crumbs{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;align-items:center}
.crumbs button{font-size:11.5px;color:#475569;padding:3px 9px;border-radius:999px;background:#f1f5f9}
.crumbs button:hover{background:#e2e8f0;color:#0f172a}
.crumbs .cur{font-size:11.5px;color:#4338ca;padding:3px 9px;border-radius:999px;background:#eef2ff;font-weight:500}
.sec{padding:16px;border-bottom:1px solid #f1f5f9;display:flex;flex-direction:column;gap:14px}
.sec h4{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#94a3b8}
.field{display:flex;flex-direction:column;gap:7px;min-width:0}
.flabel{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;color:#475569;min-height:18px}
.flabel.mod{color:#4338ca;font-weight:500}
.reset{font-size:11.5px;color:#4f46e5;font-weight:500}.reset:hover{color:#3730a3}
.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.slider{display:flex;align-items:center;gap:12px}
.slider input[type=range]{flex:1;min-width:0;appearance:none;height:4px;border-radius:999px;background:#e2e8f0;outline:none;cursor:pointer}
.slider input[type=range]::-webkit-slider-thumb{appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;border:2px solid #4f46e5;box-shadow:0 1px 3px rgba(15,23,42,.2)}
.slider input[type=range]::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:#fff;border:2px solid #4f46e5}
.slider input[type=range]:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 4px rgba(79,70,229,.2)}
.num{display:flex;align-items:center;gap:3px;width:72px;height:32px;padding:0 9px;border:1px solid #e2e8f0;border-radius:8px;flex:0 0 72px;cursor:text}
.num input{width:100%;min-width:0;border:0;outline:0;background:none;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums}
.num small{font-size:11px;color:#94a3b8}
.num:focus-within{border-color:#4f46e5;box-shadow:0 0 0 3px rgba(79,70,229,.15)}
.dd,.colorbtn{width:100%;height:36px;display:flex;align-items:center;gap:9px;padding:0 12px;border:1px solid #e2e8f0;border-radius:9px;background:#fff;font-size:13px;color:#0f172a}
.dd{justify-content:space-between}
.dd span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dd:hover,.colorbtn:hover{border-color:#cbd5e1}
.dd.open,.colorbtn.open{border-color:#4f46e5;box-shadow:0 0 0 3px rgba(79,70,229,.15)}
.colorbtn .hex{font-size:12.5px;color:#334155;font-variant-numeric:tabular-nums}
.chips{display:flex;gap:8px;flex-wrap:wrap}
.chip{height:32px;padding:0 14px;border:1px solid #e2e8f0;border-radius:9px;font-size:12.5px;font-weight:500;color:#334155}
.chip:hover{border-color:#cbd5e1}
.chip.on{background:#eef2ff;border-color:#c7d2fe;color:#4338ca}
.row{display:flex;gap:8px;align-items:center}
.grow{flex:1;min-width:0}
.hint{font-size:12px;color:#64748b}

.pop{position:fixed;top:0;left:0;z-index:2147483647;background:#fff;border:1px solid #e2e8f0;border-radius:14px;box-shadow:0 16px 40px rgba(15,23,42,.16),0 2px 8px rgba(15,23,42,.06);padding:6px;color:#0f172a;font-size:13px}
.menu{display:flex;flex-direction:column;gap:1px;max-height:300px;overflow:auto;min-width:180px}
.opt{display:flex;align-items:center;height:36px;padding:0 12px;border-radius:8px;font-size:13px;color:#334155}
.opt:hover,.opt:focus{background:#f1f5f9;outline:none;color:#0f172a}
.opt.on{background:#eef2ff;color:#4338ca;font-weight:600}
.menu-title{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#94a3b8;padding:8px 12px 4px}
.picker{width:252px;padding:8px;display:flex;flex-direction:column;gap:12px}
.palette{display:grid;grid-template-columns:repeat(8,1fr);gap:6px}
.palette button{aspect-ratio:1;border-radius:7px;border:1px solid rgba(15,23,42,.12)}
.palette button:hover{transform:scale(1.08)}
.palette button.on{box-shadow:0 0 0 2px #fff,0 0 0 4px #4f46e5}
.sv{position:relative;height:150px;border-radius:10px;cursor:crosshair;touch-action:none}
.sv .w{position:absolute;inset:0;border-radius:inherit;background:linear-gradient(to right,#fff,rgba(255,255,255,0))}
.sv .k{position:absolute;inset:0;border-radius:inherit;background:linear-gradient(to top,#000,rgba(0,0,0,0))}
.thumb{position:absolute;width:16px;height:16px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(15,23,42,.35),0 1px 4px rgba(15,23,42,.35);transform:translate(-50%,-50%);pointer-events:none}
.hue{position:relative;height:12px;border-radius:999px;background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00);cursor:pointer;touch-action:none}
.hue .thumb{top:50%}
.hexin{flex:1;min-width:0;height:34px;border:1px solid #e2e8f0;border-radius:9px;padding:0 10px;font-size:12.5px;outline:none;text-transform:uppercase;background:#fff;color:#0f172a}
.hexin:focus,.input:focus{border-color:#4f46e5;box-shadow:0 0 0 3px rgba(79,70,229,.15)}
.bigsw{width:34px;height:34px;border-radius:9px;border:1px solid rgba(15,23,42,.15);flex:0 0 34px;position:relative;overflow:hidden;background:#fff}
.bigsw.none::after{content:"";position:absolute;left:calc(50% - 1px);top:-8px;bottom:-8px;width:2px;background:#ef4444;transform:rotate(45deg)}
.textbtn{font-size:12.5px;font-weight:500;color:#4f46e5;padding:2px}
.textbtn:hover{color:#3730a3}
.pop-title{font-size:13px;font-weight:600;padding:2px 2px 0}
.form{width:290px;padding:10px;display:flex;flex-direction:column;gap:10px}
.input{width:100%;height:36px;border:1px solid #e2e8f0;border-radius:9px;padding:0 12px;font-size:13px;outline:none;background:#fff;color:#0f172a}
.or{display:flex;align-items:center;gap:10px;font-size:12px;color:#94a3b8}
.or::before,.or::after{content:"";flex:1;height:1px;background:#e2e8f0}
.swrow{display:flex;align-items:center;gap:10px;font-size:13px;color:#334155;cursor:pointer}

.foot{border-top:1px solid #e2e8f0;padding:12px 16px 14px;display:flex;flex-direction:column;gap:10px}
.status{display:flex;align-items:center;gap:8px;font-size:12.5px;color:#475569}
.dot{width:8px;height:8px;border-radius:50%;background:#10b981;flex:0 0 8px}
.dot.dirty{background:#f59e0b}.dot.none{background:#cbd5e1}
.actions{display:grid;grid-template-columns:auto 1fr auto;gap:8px}
.foot .row .btn{height:28px;padding:0 10px;font-size:12px}

.edge{position:fixed;top:50%;right:0;transform:translateY(-50%);z-index:2147483647;writing-mode:vertical-rl;background:#0f172a;color:#fff;padding:16px 8px;border-radius:10px 0 0 10px;font-size:12px;font-weight:500;letter-spacing:.06em;box-shadow:0 6px 20px rgba(15,23,42,.25)}
.edge.left{right:auto;left:0;border-radius:0 10px 10px 0}

.toast{position:fixed;bottom:24px;left:50%;z-index:2147483647;transform:translate(-50%,12px);opacity:0;pointer-events:none;display:flex;align-items:center;gap:14px;padding:11px 16px;background:#0f172a;color:#fff;border-radius:12px;font-size:13px;box-shadow:0 12px 32px rgba(15,23,42,.25);transition:opacity .18s,transform .18s;white-space:nowrap}
.toast.show{opacity:1;transform:translate(-50%,0);pointer-events:auto}
.toast button{color:#a5b4fc;font-weight:600}
.toast button:hover{color:#fff}

.empty{padding:36px 22px;color:#64748b;font-size:13px}
.empty h3{color:#0f172a;font-size:16px;font-weight:600;margin-bottom:6px}
.tips{margin-top:20px;display:flex;flex-direction:column;gap:10px}
.tip{display:flex;gap:12px;padding:12px 14px;border:1px solid #e2e8f0;border-radius:12px;font-size:12.5px;color:#475569}
.tip b{color:#0f172a;font-weight:600}
.tip .n{flex:0 0 22px;height:22px;margin-top:-2px;border-radius:50%;background:#eef2ff;color:#4338ca;font-size:11.5px;font-weight:600;display:flex;align-items:center;justify-content:center}
.item{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid #f1f5f9;cursor:pointer}
.item:hover{background:#f8fafc}
.item .t{flex:1;min-width:0}
.item .l{font-size:13px;font-weight:600}
.item .d{font-size:12px;color:#64748b;display:flex;align-items:center;gap:6px;min-width:0}
.item .d span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.note{padding:12px 16px;font-size:12px;color:#94a3b8}
.ihead{font-size:14px;font-weight:600}
.pic{flex:0 0 44px;width:44px;height:44px;border-radius:8px;border:1px solid #e2e8f0;object-fit:cover;background:#f8fafc}
.item .l.file{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

    function addStyles(root) {
        try {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(PANEL_CSS);
            root.adoptedStyleSheets = [sheet];
        } catch {
            root.append(h('style', {}, PANEL_CSS));
        }
    }

    // ================================================================ building the UI
    function buildUI() {
        loadFont();
        const host = h('liveedit-panel', { 'data-liveedit-ui': '' });
        const root = host.attachShadow({ mode: 'open' });
        addStyles(root);

        const hoverTag = h('span', { class: 'tag' });
        const hover = h('div', { class: 'box hover hidden' }, hoverTag);
        const picked = h('div', { class: 'box picked hidden' });
        const toolbar = h('div', { class: 'tb hidden' });
        const cover = h('div', { class: 'cover hidden' }); // over the page while dragging, so the site doesn't react
        const line = h('div', { class: 'dropline hidden' }); // where a dragged item will go
        const ghost = h('div', { class: 'ghost hidden' });   // follows the mouse while dragging
        toolbar.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); }); // keep typing focus
        const sideSeg = h('div', { class: 'seg' });
        const editSwitch = h('button', { class: 'switch', role: 'switch', title: 'Turn editing on or off', onclick: () => setEditMode(!editMode) }, h('span', { class: 'knob' }));
        const editTitle = h('b');
        const editText = h('span');
        const tabs = h('div', { class: 'tabs' });
        const body = h('div', { class: 'body' });
        const status = h('div', { class: 'status' });
        const btnSave = h('button', { class: 'btn primary', title: 'Keep your changes in this browser', onclick: () => save() }, 'Save');
        const btnUndo = h('button', { class: 'btn', title: 'Undo (Ctrl+Z)', onclick: () => undo() }, 'Undo');
        const btnRedo = h('button', { class: 'btn', title: 'Redo (Ctrl+Y)', onclick: () => redo() }, 'Redo');
        const btnReset = h('button', { class: 'btn danger', title: 'Remove all changes on this page', onclick: resetPage }, 'Reset');
        const btnDownload = h('button', { class: 'btn', title: 'Download a file that applies your changes', onclick: () => downloadScript() }, 'Download script');
        const handle = h('div', { class: 'resize', title: 'Drag to resize' });

        const panel = h('div', { class: 'panel' },
            handle,
            h('div', { class: 'head' },
                h('div', { class: 'brand' }, 'LiveEdit'),
                sideSeg,
                h('button', { class: 'btn sm', title: 'Hide the panel', onclick: () => collapse(true) }, 'Hide'),
                h('button', { class: 'btn sm', title: 'Close LiveEdit', onclick: closePanel }, 'Close')),
            h('div', { class: 'editrow' }, h('div', { class: 'txt' }, editTitle, editText), editSwitch),
            tabs,
            body,
            h('div', { class: 'foot' },
                h('div', { class: 'row' }, h('div', { class: 'grow' }, status), btnUndo, btnRedo),
                h('div', { class: 'actions' }, btnReset, btnDownload, btnSave)));

        const edge = h('button', { class: 'edge hidden', title: 'Show LiveEdit', onclick: () => collapse(false) }, 'LiveEdit');
        const toast = h('div', { class: 'toast', role: 'status' });

        // keys typed in our inputs must not trigger the website's own shortcuts
        for (const type of ['keydown', 'keyup', 'keypress', 'input', 'beforeinput', 'paste', 'copy', 'cut']) {
            root.addEventListener(type, (e) => e.stopPropagation());
        }
        // clicking outside an open popover closes it
        root.addEventListener('pointerdown', (e) => {
            if (pop && !pop.el.contains(e.target) && !pop.anchor.contains(e.target)) closePopover();
        });

        root.append(hover, picked, toolbar, cover, line, ghost, panel, edge, toast);
        document.documentElement.append(host);
        initResize(handle);
        return {
            host, root, panel, edge, hover, hoverTag, picked, toolbar, cover, line, ghost, sideSeg, editSwitch, editTitle, editText,
            tabs, body, status, btnSave, btnUndo, btnRedo, btnReset, btnDownload, toast,
        };
    }

    // ---------------------------------------------------------------- docking, resizing
    let docked = null; // previous inline styles of <html>, restored when the panel goes away
    const panelWidth = () => Math.max(300, Math.min(Number(prefs.width) || 340, Math.max(320, document.documentElement.clientWidth - 260)));

    function undock() {
        if (!docked) return;
        const st = document.documentElement.style;
        for (const [p, v, prio] of docked) st.setProperty(p, v, prio);
        if (document.documentElement.getAttribute('style') === '') document.documentElement.removeAttribute('style');
        docked = null;
    }

    function dock() {
        undock();
        if (!ui || collapsed) return;
        const st = document.documentElement.style;
        docked = ['margin-left', 'margin-right', 'width'].map((p) => [p, st.getPropertyValue(p), st.getPropertyPriority(p)]);
        st.setProperty(prefs.side === 'left' ? 'margin-left' : 'margin-right', panelWidth() + 'px', 'important');
        st.setProperty('width', 'auto', 'important');
    }

    function applyLayout() {
        if (!ui) return;
        ui.panel.style.width = panelWidth() + 'px';
        ui.panel.classList.toggle('left', prefs.side === 'left');
        ui.edge.classList.toggle('left', prefs.side === 'left');
        ui.panel.classList.toggle('hidden', collapsed);
        ui.edge.classList.toggle('hidden', !collapsed);
        ui.sideSeg.replaceChildren(...[['left', 'Left'], ['right', 'Right']].map(([v, label]) =>
            h('button', { class: prefs.side === v ? 'on' : '', title: 'Dock the panel on the ' + v, onclick: () => { prefs.side = v; savePrefs(); applyLayout(); } }, label)));
        dock();
    }

    function initResize(handle) {
        handle.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            handle.setPointerCapture(e.pointerId);
            handle.classList.add('active');
            const move = (ev) => {
                const vw = document.documentElement.clientWidth;
                prefs.width = Math.round(prefs.side === 'left' ? ev.clientX : vw - ev.clientX);
                ui.panel.style.width = panelWidth() + 'px';
                dock();
            };
            const up = () => {
                handle.classList.remove('active');
                handle.removeEventListener('pointermove', move);
                handle.removeEventListener('pointerup', up);
                prefs.width = panelWidth();
                savePrefs();
            };
            handle.addEventListener('pointermove', move);
            handle.addEventListener('pointerup', up);
        });
    }

    const onWindowResize = () => { if (ui) { ui.panel.style.width = panelWidth() + 'px'; dock(); } };

    // ---------------------------------------------------------------- popovers (menus, color picker, forms)
    function openPopover(anchor, content, onClose) {
        closePopover();
        const el = h('div', { class: 'pop' }, content);
        ui.root.append(el);
        pop = { el, anchor, onClose };
        anchor.classList.add('open');
        positionPopover();
        return el;
    }

    function closePopover() {
        if (!pop) return;
        const p = pop;
        pop = null;
        p.el.remove();
        p.anchor.classList.remove('open');
        if (p.onClose) p.onClose();
        renderToolbar();
        renderBody();
    }

    function positionPopover() {
        if (!pop) return;
        if (!pop.anchor.isConnected) { closePopover(); return; }
        const r = pop.anchor.getBoundingClientRect();
        const w = pop.el.offsetWidth;
        const ht = pop.el.offsetHeight;
        let top = r.bottom + 6;
        if (top + ht > innerHeight - 8) top = Math.max(8, r.top - ht - 6);
        const left = clamp(r.left, 8, document.documentElement.clientWidth - w - 8);
        pop.el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }

    // Custom dropdown: options = [{ value, label, font? }]
    function dropdown(options, current, onPick) {
        const label = h('span');
        const btn = h('button', { class: 'dd' }, label, h('span', { class: 'caret' }));
        const show = (v) => {
            const o = options.find((x) => x.value === v) || options[0];
            label.textContent = o.label;
            label.style.fontFamily = o.font || '';
        };
        show(current);
        btn.addEventListener('click', () => {
            if (pop && pop.anchor === btn) return closePopover();
            openMenu(btn, options, current, (v) => { current = v; show(v); onPick(v); });
        });
        return btn;
    }

    function openMenu(anchor, options, current, pick, title) {
        const items = options.map((o) => h('button', {
            class: 'opt' + (o.value === current ? ' on' : ''),
            onclick: () => { pick(o.value); closePopover(); },
        }, o.label));
        items.forEach((b, i) => { if (options[i].font) b.style.fontFamily = options[i].font; });
        const menu = h('div', { class: 'menu', role: 'listbox' }, title ? h('div', { class: 'menu-title' }, title) : null, items);
        menu.addEventListener('keydown', (e) => {
            const i = items.indexOf(e.target);
            if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[0]).focus(); }
            if (e.key === 'ArrowUp') { e.preventDefault(); (items[i - 1] || items[items.length - 1]).focus(); }
        });
        const el = openPopover(anchor, menu);
        el.style.minWidth = Math.max(180, anchor.offsetWidth) + 'px';
        positionPopover();
        const on = items.find((b) => b.classList.contains('on')) || items[0];
        if (on) on.focus({ preventScroll: true });
    }

    // ---- colors
    const PALETTE = [
        '#000000', '#1f2937', '#374151', '#6b7280', '#9ca3af', '#d1d5db', '#f3f4f6', '#ffffff',
        '#dc2626', '#ea580c', '#d97706', '#16a34a', '#0d9488', '#2563eb', '#4f46e5', '#db2777',
        '#f87171', '#fb923c', '#fbbf24', '#4ade80', '#2dd4bf', '#60a5fa', '#818cf8', '#f472b6',
        '#fee2e2', '#ffedd5', '#fef3c7', '#dcfce7', '#ccfbf1', '#dbeafe', '#e0e7ff', '#fce7f3',
    ];

    function toHex(color) {
        if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
        if (/^#[0-9a-f]{3}$/i.test(color)) return ('#' + color.slice(1).split('').map((c) => c + c).join('')).toLowerCase();
        const m = String(color).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/);
        if (!m || (m[4] !== undefined && parseFloat(m[4]) === 0)) return null;
        return '#' + [m[1], m[2], m[3]].map((v) => Math.round(+v).toString(16).padStart(2, '0')).join('');
    }
    function hexToHsv(hex) {
        const n = parseInt(hex.slice(1), 16);
        const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
        const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
        let hue = 0;
        if (d) hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return { h: (hue * 60 + 360) % 360, s: max ? d / max : 0, v: max };
    }
    function hsvToHex({ h: hue, s, v }) {
        const f = (n) => { const k = (n + hue / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
        return '#' + [f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
    }

    function swatch(color) {
        const s = h('span', { class: 'sw' + (color ? '' : ' none') });
        if (color) s.style.background = color;
        return s;
    }

    function openColorPicker(anchor, value, allowNone, onChange) {
        let hsv = hexToHsv(value || '#4f46e5');
        const svThumb = h('span', { class: 'thumb' });
        const hueThumb = h('span', { class: 'thumb' });
        const sv = h('div', { class: 'sv' }, h('div', { class: 'w' }), h('div', { class: 'k' }), svThumb);
        const hue = h('div', { class: 'hue' }, hueThumb);
        const big = h('span', { class: 'bigsw' });
        const hexIn = h('input', { type: 'text', class: 'hexin', value: value || '', placeholder: 'No color', spellcheck: false, maxLength: 7 });
        const palette = h('div', { class: 'palette' }, PALETTE.map((c) => {
            const b = h('button', { title: c.toUpperCase(), onclick: () => set(c) });
            b.style.background = c;
            return b;
        }));
        const custom = h('div', { class: 'hidden', style: null }, sv);
        const customWrap = h('div', { class: 'hidden' }, hue);
        const toggle = h('button', { class: 'textbtn' }, 'Custom color');
        toggle.onclick = () => {
            const open = custom.classList.toggle('hidden');
            customWrap.classList.toggle('hidden', open);
            toggle.textContent = open ? 'Custom color' : 'Hide custom color';
            positionPopover();
        };
        const draw = () => {
            const hex = value;
            big.style.background = hex || '#fff';
            big.classList.toggle('none', !hex); // "No color": one diagonal line across the whole box
            sv.style.background = hsvToHex({ h: hsv.h, s: 1, v: 1 });
            svThumb.style.left = hsv.s * 100 + '%';
            svThumb.style.top = (1 - hsv.v) * 100 + '%';
            hueThumb.style.left = `calc(8px + ${hsv.h / 360} * (100% - 16px))`; // keep the dot inside the bar
            [...palette.children].forEach((b) => b.classList.toggle('on', b.title.toLowerCase() === hex));
            if (document.activeElement !== hexIn && ui.root.activeElement !== hexIn) hexIn.value = hex ? hex.toUpperCase() : '';
        };
        const set = (hex, keepHsv) => {
            value = hex;
            if (hex && !keepHsv) hsv = hexToHsv(hex);
            draw();
            onChange(hex);
        };
        const drag = (el, fn, inset = 0) => el.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            el.setPointerCapture(e.pointerId);
            const go = (ev) => {
                const r = el.getBoundingClientRect();
                fn(clamp((ev.clientX - r.left - inset) / (r.width - inset * 2), 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1));
            };
            go(e);
            el.onpointermove = go;
            el.onpointerup = () => { el.onpointermove = null; };
        });
        drag(sv, (x, y) => { hsv.s = x; hsv.v = 1 - y; set(hsvToHex(hsv), true); });
        drag(hue, (x) => { hsv.h = x * 359.9; set(hsvToHex(hsv), true); }, 8);
        hexIn.addEventListener('input', () => {
            const v = hexIn.value.trim();
            const hex = toHex(v.startsWith('#') ? v : '#' + v);
            if (hex) set(hex);
        });
        const content = h('div', { class: 'picker' },
            palette,
            h('div', { class: 'row' }, toggle, h('div', { class: 'grow' }), allowNone ? h('button', { class: 'textbtn', onclick: () => set(null) }, 'No color') : null),
            custom, customWrap,
            h('div', { class: 'row' }, big, hexIn));
        openPopover(anchor, content);
        draw();
        positionPopover();
    }

    // A button that shows a color and opens the picker.
    function colorButton(value, allowNone, onChange) {
        const sw = swatch(value);
        const tx = h('span', { class: 'hex' }, value ? value.toUpperCase() : 'None');
        const btn = h('button', { class: 'colorbtn' }, sw, tx);
        btn.addEventListener('click', () => {
            if (pop && pop.anchor === btn) return closePopover();
            openColorPicker(btn, value, allowNone, (v) => {
                value = v;
                sw.className = 'sw' + (v ? '' : ' none');
                sw.style.background = v || '';
                tx.textContent = v ? v.toUpperCase() : 'None';
                onChange(v);
            });
        });
        return btn;
    }

    function switchCtl(on, onToggle) {
        const b = h('button', { class: 'switch' + (on ? ' on' : ''), role: 'switch', 'aria-checked': String(on) }, h('span', { class: 'knob' }));
        b.onclick = () => { on = !on; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); onToggle(on); };
        return b;
    }

    // ---------------------------------------------------------------- committing from the UI
    function uiCommit(changes, group, opts = {}) {
        fromPanel = true;
        try { commit(changes, null, group); } finally { fromPanel = false; }
        if (opts.sidebar) renderBody();
        renderToolbar();
    }

    const resetProps = (names) =>
        removeWhere((c) => relevant(c) && c.type === 'css' && c.sel === selSel && names.includes(c.name), 'Back to original', true);

    function select(el, keepTab) {
        if (!el || el === document.documentElement || isOurs(el)) return;
        if (el.tagName === 'PICTURE' || el.tagName === 'SOURCE') { // clicked around an image: pick the image itself
            const img = (el.tagName === 'SOURCE' ? el.parentElement : el).querySelector('img');
            if (img) el = img;
        }
        if (editing && editing !== el) { editing.blur(); stopEditing(); }
        closePopover();
        selected = el;
        selSel = selectorFor(el);
        session++;
        if (!keepTab) activeTab = 'design';
        if (!ui) return;
        renderTabs();
        renderBody();
        renderToolbar();
    }

    function deselect() {
        if (editing) { editing.blur(); stopEditing(); }
        closePopover();
        selected = null;
        if (!ui) return;
        renderBody();
        renderToolbar();
    }

    // ---------------------------------------------------------------- floating toolbar
    function renderToolbar() {
        if (!ui) return;
        const tb = ui.toolbar;
        if (pop && tb.contains(pop.anchor)) return; // don't rebuild under an open popover
        const el = selected;
        if (!active() || !el || !el.isConnected || isDeleted(selSel)) { tb.classList.add('hidden'); tb.replaceChildren(); return; }
        const cs = getComputedStyle(el);
        const isBody = el === document.body;
        const items = [];
        const sep = () => h('span', { class: 'sep' });
        const btn = (label, onclick, cls = '', title = '', disabled = false) => h('button', { class: 'tbtn ' + cls, title, disabled, onclick }, label);
        const css = (name, value, group, sidebar = true) => uiCommit([cssChange(el, selSel, name, value)], group || null, { sidebar });

        // name: click to pick the box around it
        const nameBtn = btn([nameOf(el), h('span', { class: 'caret' })], () => {
            const options = [];
            for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) options.push({ value: p, label: nameOf(p) });
            if (!options.length) return;
            openMenu(nameBtn, options.slice(0, 8), null, (p) => select(p), 'Select the area around it');
        }, 'name', 'Select the area around it');
        items.push(nameBtn);

        if (isTextual(el)) {
            const size = Math.round(parseFloat(cs.fontSize)) || 16;
            const bold = parseInt(cs.fontWeight, 10) >= 600;
            const italic = cs.fontStyle === 'italic';
            const underline = /underline/.test(cs.textDecorationLine);
            items.push(sep(),
                h('div', { class: 'step', title: 'Text size' },
                    h('button', { onclick: () => css('font-size', Math.max(6, size - 2) + 'px', 'tb-size:' + session) }, '−'),
                    h('span', {}, String(size)),
                    h('button', { onclick: () => css('font-size', size + 2 + 'px', 'tb-size:' + session) }, '+')),
                btn('B', () => css('font-weight', bold ? '400' : '700'), 'b' + (bold ? ' on' : ''), 'Bold'),
                btn('I', () => css('font-style', italic ? 'normal' : 'italic'), 'i' + (italic ? ' on' : ''), 'Italic'),
                btn('U', () => css('text-decoration-line', underline ? 'none' : 'underline'), 'u' + (underline ? ' on' : ''), 'Underline'));
            const colorBtn = btn([swatch(toHex(cs.color)), 'Color'], () => {
                if (pop && pop.anchor === colorBtn) return closePopover();
                openColorPicker(colorBtn, toHex(cs.color), false, (v) => v && css('color', v, 'tb-color:' + session, false));
            }, '', 'Text color');
            items.push(colorBtn);
        }
        if (el.tagName === 'IMG') {
            const imgBtn = btn('Replace image', () => imagePopover(imgBtn, el, false), '', 'Replace this image');
            items.push(sep(), imgBtn, btn('Download', () => downloadImages([{ url: bestImage(el).url, el }]), '', 'Download this image'));
        }
        const a = el.closest('a');
        if (a) {
            const linkBtn = btn('Edit link', () => linkPopover(linkBtn, a), '', 'Change where this link goes');
            items.push(sep(), linkBtn);
        }
        if (!isTextual(el) && el.tagName !== 'IMG') {
            const bg = toHex(cs.backgroundColor);
            const bgBtn = btn([swatch(bg), 'Background'], () => {
                if (pop && pop.anchor === bgBtn) return closePopover();
                openColorPicker(bgBtn, bg, true, (v) => css('background-color', v || 'transparent', 'tb-bg:' + session, false));
            }, '', 'Background color');
            items.push(sep(), bgBtn);
            const bgUrls = cssUrls(cs.backgroundImage);
            if (bgUrls.length) items.push(btn('Download image', () => downloadImages(bgUrls.map((url) => ({ url, el }))), '', 'Download the background image'));
        }
        if (!isBody) {
            items.push(sep(),
                btn('Up', () => move(el, -1), '', 'Move up', !el.previousElementSibling),
                btn('Down', () => move(el, 1), '', 'Move down', !el.nextElementSibling),
                btn('Duplicate', () => duplicate(el), '', 'Make a copy'),
                // click to turn dragging on: then drag anything on the page; click again (or Esc) to stop
                btn('Drag', () => setDragMode(!dragMode), dragMode ? 'on' : '',
                    dragMode ? 'Stop dragging (Esc)' : 'Click, then drag anything on the page to move it'),
                btn('Delete', () => deleteSelected(), 'danger', 'Delete (Del key)'));
        }
        tb.replaceChildren(...items.filter(Boolean));
        tb.classList.remove('hidden');
    }

    function pageArea() {
        const vw = document.documentElement.clientWidth;
        const w = ui && !collapsed ? panelWidth() : 0;
        return prefs.side === 'left' ? [w, vw] : [0, vw - w];
    }

    function positionToolbar() {
        const tb = ui.toolbar;
        if (tb.classList.contains('hidden') || !selected) return;
        const r = selected.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight || (!r.width && !r.height)) { tb.style.visibility = 'hidden'; return; }
        tb.style.visibility = '';
        const tw = tb.offsetWidth;
        const th = tb.offsetHeight;
        const [L, R] = pageArea();
        let top = r.top - th - 10;
        if (top < 8) top = r.bottom + 10;
        if (top + th > innerHeight - 8) top = clamp(r.top + 8, 8, innerHeight - th - 8);
        const left = clamp(r.left, L + 8, Math.max(L + 8, R - tw - 8));
        tb.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }

    function imagePopover(anchor, el, forBackground) {
        if (pop && pop.anchor === anchor) return closePopover();
        const fileIn = h('input', { type: 'file', accept: 'image/*', class: 'hidden' });
        const url = h('input', { type: 'text', class: 'input', placeholder: 'Paste an image address', spellcheck: false });
        const note = h('div', { class: 'hint' });
        const sel = selectorFor(el);
        const use = (src) => {
            closePopover();
            if (forBackground) {
                uiCommit([
                    cssChange(el, sel, 'background-image', `url("${src.replace(/"/g, '%22')}")`),
                    Object.assign(cssChange(el, sel, 'background-size', 'cover'), { aux: true }),
                    Object.assign(cssChange(el, sel, 'background-position', 'center'), { aux: true }),
                ], null, { sidebar: true });
                say('Background image added', true);
            } else {
                uiCommit(imageChanges(el, src), null, { sidebar: true });
                say('Image replaced', true);
            }
        };
        fileIn.addEventListener('change', () => {
            const f = fileIn.files && fileIn.files[0];
            if (!f) return;
            note.textContent = 'Preparing image…';
            fileToDataURL(f).then(use, (err) => { note.textContent = err.message; });
        });
        const apply = () => { const v = url.value.trim(); if (v) use(v); };
        url.addEventListener('keydown', (e) => { if (e.key === 'Enter') apply(); });
        openPopover(anchor, h('div', { class: 'form' },
            h('div', { class: 'pop-title' }, forBackground ? 'Background image' : 'Replace image'),
            h('button', { class: 'btn primary block', onclick: () => fileIn.click() }, 'Upload from computer'),
            h('div', { class: 'or' }, 'or'),
            url,
            h('button', { class: 'btn block', onclick: apply }, 'Use this address'),
            note, fileIn));
    }

    function linkPopover(anchor, a) {
        if (pop && pop.anchor === anchor) return closePopover();
        const url = h('input', { type: 'text', class: 'input', value: a.getAttribute('href') || '', placeholder: 'https://', spellcheck: false });
        let newTab = a.getAttribute('target') === '_blank';
        const apply = () => {
            const sel = selectorFor(a);
            const v = url.value.trim();
            const list = [];
            if (v && v !== a.getAttribute('href')) list.push({ type: 'attr', sel, name: 'href', value: v, label: nameOf(a), what: 'Link address' });
            if (newTab !== (a.getAttribute('target') === '_blank')) {
                list.push({ type: 'attr', sel, name: 'target', value: newTab ? '_blank' : null, label: nameOf(a), what: newTab ? 'Opens in a new tab' : 'Opens in the same tab' });
                if (newTab) list.push({ type: 'attr', sel, name: 'rel', value: 'noopener', aux: true });
            }
            closePopover();
            if (list.length) { uiCommit(list, null, { sidebar: true }); say('Link updated', true); }
        };
        url.addEventListener('keydown', (e) => { if (e.key === 'Enter') apply(); });
        openPopover(anchor, h('div', { class: 'form' },
            h('div', { class: 'pop-title' }, 'Link'),
            url,
            h('label', { class: 'swrow' }, switchCtl(newTab, (v) => { newTab = v; }), 'Open in a new tab'),
            h('button', { class: 'btn primary block', onclick: apply }, 'Apply')));
        url.focus();
    }

    // ---------------------------------------------------------------- element actions
    // Changes the page's structure inside one or more areas (boxes), and records their new content.
    function structural(box, mutate, what, label, absorb = []) {
        const boxes = (Array.isArray(box) ? box : [box]).filter((b) => b && b !== document.documentElement);
        if (!boxes.length) return;
        if (editing) { editing.blur(); stopEditing(); }
        const sels = boxes.map((b) => selectorFor(b));
        for (const b of boxes) remember(b, { type: 'html' }); // keep the original for undo / reset
        const after = mutate();            // change the page now
        for (const b of boxes) HTML_DONE.set(b, { value: b.innerHTML, out: b.innerHTML });
        commit(boxes.map((b, i) => ({ type: 'html', sel: sels[i], value: b.innerHTML, label, what, ...(i ? { aux: true } : {}) })), null, null, absorb);
        if (after && after.isConnected) select(after);
    }

    function duplicate(el) {
        structural(el.parentElement, () => {
            const copy = el.cloneNode(true);
            copy.removeAttribute('id');
            copy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
            el.after(copy);
            return copy;
        }, 'Duplicated', nameOf(el));
        say(nameOf(el) + ' duplicated', true);
    }

    function move(el, dir) {
        const sib = dir < 0 ? el.previousElementSibling : el.nextElementSibling;
        if (!sib) return;
        structural(el.parentElement, () => {
            if (dir < 0) sib.before(el);
            else sib.after(el);
            return el;
        }, dir < 0 ? 'Moved up' : 'Moved down', nameOf(el));
    }

    // ---------------------------------------------------------------- moving things anywhere
    // "calc(-50% + 4px) 10px" -> ['calc(-50% + 4px)', '10px'] (split on spaces outside brackets)
    function splitTop(s) {
        const out = [];
        let depth = 0;
        let cur = '';
        for (const ch of String(s).trim()) {
            if (ch === '(') depth++;
            else if (ch === ')') depth--;
            if (!depth && /\s/.test(ch)) { if (cur) out.push(cur); cur = ''; } else cur += ch;
        }
        if (cur) out.push(cur);
        return out;
    }

    // How far the item is shifted now, per direction: the website's own shift (kept as it is) plus ours in px.
    function readMove(el, sel) {
        const own = mine(MOVE, sel);
        const raw = own ? own.value : getComputedStyle(el).translate;
        const parts = !raw || raw === 'none' ? [] : splitTop(raw);
        const axis = (p) => {
            let m = /^(-?[\d.]+(?:e-?\d+)?)(px)?$/i.exec(p || '0');
            if (m) return { base: '', px: parseFloat(m[1]) || 0 };
            m = /^calc\((.+) \+ (-?[\d.]+)px\)$/.exec(p);
            if (m) return { base: m[1], px: parseFloat(m[2]) || 0 };
            return { base: p, px: 0 }; // e.g. "-50%": the site centers it this way, keep that
        };
        return { x: axis(parts[0]), y: axis(parts[1]), z: parts[2] || '' };
    }

    function moveValue(m, x, y) {
        const one = (a, v) => (a.base ? `calc(${a.base} + ${Math.round(v)}px)` : `${Math.round(v)}px`);
        return [one(m.x, x), one(m.y, y), m.z].filter(Boolean).join(' ');
    }

    const keepStyle = (el, name) => [el.style.getPropertyValue(name), el.style.getPropertyPriority(name)];
    function putStyle(el, name, [value, prio]) {
        if (value) el.style.setProperty(name, value, prio);
        else el.style.removeProperty(name);
        if (el.getAttribute('style') === '') el.removeAttribute('style');
    }

    function isFixed(el) {
        for (let n = el; n && n.nodeType === 1; n = n.parentElement) if (getComputedStyle(n).position === 'fixed') return true;
        return false;
    }

    // Checks that the item can move and how far it goes per pixel (zoomed or scaled areas differ).
    // Leaves the item exactly as it was. Returns null if it can't move.
    function prepareMove(el, sel) {
        if (!el || !el.isConnected || !el.style || el === document.body || el === document.documentElement) return null;
        const m = readMove(el, sel);
        const before = { move: keepStyle(el, MOVE), display: keepStyle(el, 'display'), transition: keepStyle(el, 'transition') };
        el.style.setProperty('transition', 'none', 'important'); // measure without the website's animations
        const TEST = 64;
        const measure = () => {
            const a = el.getBoundingClientRect();
            el.style.setProperty(MOVE, moveValue(m, m.x.px + TEST, m.y.px + TEST), 'important');
            const b = el.getBoundingClientRect();
            putStyle(el, MOVE, before.move);
            return [(b.left - a.left) / TEST, (b.top - a.top) / TEST];
        };
        let [sx, sy] = measure();
        const ok = () => Math.abs(sx) > 0.02 && Math.abs(sy) > 0.02;
        const extra = [];
        if (!ok() && getComputedStyle(el).display === 'inline') {
            // a link or a few words inside a sentence can only move as their own little box
            el.style.setProperty('display', 'inline-block', 'important');
            [sx, sy] = measure();
            putStyle(el, 'display', before.display);
            if (ok()) extra.push({ ...cssChange(el, sel, 'display', 'inline-block'), aux: true });
        }
        el.getBoundingClientRect(); // the browser takes in the restored values before its animations come back
        putStyle(el, 'transition', before.transition);
        return ok() ? { m, sx, sy, extra } : null;
    }

    const cantMove = (el) => say(nameOf(el) + ' can’t be moved. Try the area around it.');
    const moveChange = (el, sel, value) => ({ ...cssChange(el, sel, MOVE, value), what: 'Moved' });

    // The Drag button: while it is on, pressing on the page drags things and the mouse shows a hand.
    // The hand comes from a style sheet LiveEdit adds to the page only while Drag is on.
    let dragSheet = null;
    function setDragMode(on) {
        on = !!on && !!ui;
        if (dragMode === on) return;
        dragMode = on;
        if (!dragSheet) {
            try {
                dragSheet = new CSSStyleSheet();
                dragSheet.replaceSync('html, html * { cursor: grab !important; } liveedit-panel { cursor: auto !important; }');
            } catch { dragSheet = null; }
        }
        if (dragSheet) {
            try {
                const others = [...document.adoptedStyleSheets].filter((s) => s !== dragSheet);
                document.adoptedStyleSheets = on ? [...others, dragSheet] : others;
            } catch { /* this browser can't show the hand; dragging still works */ }
        }
        if (on && editing) { editing.blur(); stopEditing(); }
        if (on) say('Drag is on: drag anything to move it. Hold Alt to place it freely. Click Drag again to stop.');
        else hideToast();
        renderToolbar();
    }

    // Dragging puts the item into the page's layout (a blue line shows where). Holding Alt places it freely instead.
    function startDrag() {
        const d = drag;
        const el = d.el;
        if (editing) { editing.blur(); stopEditing(); }
        if (el !== selected) select(el);
        if (selected !== el) return false;
        closePopover();
        const info = prepareMove(el, selSel); // null: it can still go into the layout, just not placed freely
        d.sel = selSel;
        d.canFree = !!info;
        d.m = info ? info.m : null;
        d.sx = info ? info.sx : 1;
        d.sy = info ? info.sy : 1;
        d.extra = info ? info.extra : [];
        d.x = d.x0 = info ? info.m.x.px : 0;
        d.y = d.y0 = info ? info.m.y.px : 0;
        d.before = {
            move: keepStyle(el, MOVE), display: keepStyle(el, 'display'),
            transition: keepStyle(el, 'transition'), opacity: keepStyle(el, 'opacity'),
        };
        if (info) remember(el, { type: 'css', name: MOVE }); // the original, for Undo and Put back
        for (const c of d.extra) { remember(el, c); el.style.setProperty(c.name, c.value, 'important'); }
        el.style.setProperty('transition', 'none', 'important'); // follow the mouse without delay
        const r = el.getBoundingClientRect();
        d.L0 = r.left;
        d.T0 = r.top;
        d.fixed = isFixed(el);
        d.started = true;
        d.free = true;
        setFree(d, false);
        ui.ghost.replaceChildren(h('b', {}, nameOf(el)), d.canFree ? h('span', {}, 'Hold Alt to place it freely') : null);
        ui.cover.classList.remove('hidden');
        ui.toolbar.classList.add('away');
        d.raf = requestAnimationFrame(autoScroll);
        return true;
    }

    // Switch between "into the layout" (it waits, faded, in its place) and "freely" (it follows the mouse).
    function setFree(d, free) {
        if (d.free === free) return;
        d.free = free;
        const el = d.el;
        if (free) {
            putStyle(el, 'opacity', d.before.opacity);
            d.spot = null;
            showSpot(null);
        } else {
            putStyle(el, MOVE, d.before.move);
            d.x = d.x0;
            d.y = d.y0;
            el.style.setProperty('opacity', '0.4', 'important');
        }
        ui.ghost.classList.toggle('hidden', free);
    }

    function dragTo() {
        const d = drag;
        if (!d || !d.started || !d.last) return;
        const { x, y, shift, alt } = d.last;
        setFree(d, !!alt && d.canFree);
        if (!d.free) {
            d.spot = findSpot(x, y, d.el);
            showSpot(d.spot);
            ui.ghost.style.transform = `translate(${Math.round(x + 14)}px, ${Math.round(y + 18)}px)`;
            return;
        }
        // placing freely: put the item under the mouse. Measuring each time keeps it there even if the page scrolls.
        const dx = x - d.p0x;
        const dy = y - d.p0y;
        const lockY = shift && Math.abs(dx) >= Math.abs(dy); // Shift: straight across or straight up/down
        const lockX = shift && !lockY;
        const r = d.el.getBoundingClientRect();
        d.x = lockX ? d.x0 : Math.round(d.x) + (d.L0 + dx - r.left) / d.sx;
        d.y = lockY ? d.y0 : Math.round(d.y) + (d.T0 + dy - r.top) / d.sy;
        d.el.style.setProperty(MOVE, moveValue(d.m, d.x, d.y), 'important');
    }

    // ---- finding a place in the layout
    const PARENT_OF = { LI: 'ul,ol,menu', TR: 'table,thead,tbody,tfoot', TD: 'tr', TH: 'tr', DT: 'dl', DD: 'dl' };
    const NO_INSIDE = /^(IMG|PICTURE|VIDEO|AUDIO|IFRAME|CANVAS|INPUT|TEXTAREA|SELECT|BUTTON|HR|BR|EMBED|OBJECT|SOURCE|UL|OL|MENU|DL|TABLE|THEAD|TBODY|TFOOT|TR|COLGROUP|P|H[1-6]|A|LABEL|PRE)$/;

    // Can this area take the dragged item inside it? (A list takes list items, text doesn't take boxes, …)
    function canHold(box, el) {
        if (!box || box.nodeType !== 1 || box === el || el.contains(box) || isOurs(box) || box === document.documentElement) return false;
        if (box instanceof SVGElement) return false;
        const need = PARENT_OF[el.tagName];
        if (need) return box.matches(need);
        if (NO_INSIDE.test(box.tagName) || isTextual(box)) return false;
        return !/^(inline|contents|none)$/.test(getComputedStyle(box).display);
    }

    // Looks like the dragged item (another card, list item, section…): drop next to it rather than inside it.
    const similar = (a, b) => a !== b && a.tagName === b.tagName && (!/^(DIV|SPAN|A)$/.test(a.tagName) || String(a.className) === String(b.className));

    // The items laid out inside an area, in order (not hidden ones, not ones floating on top).
    const flowKids = (box, skip) => [...box.children].filter((k) => k !== skip && !isOurs(k) && k.getClientRects().length > 0
        && !/^(absolute|fixed)$/.test(getComputedStyle(k).position));

    function findSpot(x, y, el) {
        let t = document.elementsFromPoint(x, y).find((n) => !isOurs(n) && n !== el && !el.contains(n) && n !== document.documentElement);
        if (!t) return null;
        while (t.ownerSVGElement) t = t.ownerSVGElement;
        for (let s = t; s && s !== document.body; s = s.parentElement) {
            if (similar(s, el) && canHold(s.parentElement, el)) return spotIn(s.parentElement, el, x, y);
        }
        let box = t;
        while (box && !canHold(box, el)) box = box.parentElement;
        if (!box) return null;
        // right at the edge of an area: next to the area instead of inside it
        const r = box.getBoundingClientRect();
        const EDGE = 10;
        if (box !== document.body && (y - r.top < EDGE || r.bottom - y < EDGE || x - r.left < EDGE || r.right - x < EDGE)
            && canHold(box.parentElement, el)) box = box.parentElement;
        return spotIn(box, el, x, y);
    }

    function spotIn(box, el, x, y) {
        const kids = flowKids(box, el);
        const rects = kids.map((k) => k.getBoundingClientRect());
        const cs = getComputedStyle(box);
        const row = /flex/.test(cs.display)
            ? !cs.flexDirection.startsWith('column')
            : rects.some((r, j) => j > 0 && r.left >= rects[j - 1].right - 1 && r.top < rects[j - 1].bottom - 1);
        const i = row
            ? rects.filter((r) => r.bottom <= y || (r.top <= y && r.left + r.width / 2 <= x)).length
            : rects.filter((r) => r.top + r.height / 2 <= y).length;
        return { parent: box, before: kids[i] || null, line: lineFor(box, rects, i, row) };
    }

    // The blue line: between two items, before the first, after the last, or across an empty area.
    function lineFor(box, rects, i, row) {
        if (!rects.length) {
            const b = box.getBoundingClientRect();
            return { x: b.left + 8, y: b.top + b.height / 2 - 1.5, w: Math.max(24, b.width - 16), h: 3 };
        }
        const prev = rects[i - 1];
        const next = rects[i];
        const ref = next || prev;
        if (row) {
            const x = prev && next && Math.abs(prev.top - next.top) < 2 ? (prev.right + next.left) / 2 : next ? next.left - 4 : prev.right + 4;
            return { x: x - 1.5, y: ref.top, w: 3, h: ref.height };
        }
        const y = prev && next ? (prev.bottom + next.top) / 2 : next ? next.top - 4 : prev.bottom + 4;
        return { x: ref.left, y: y - 1.5, w: ref.width, h: 3 };
    }

    function showSpot(spot) {
        const l = ui.line;
        l.classList.toggle('hidden', !spot);
        if (!spot) return;
        const g = spot.line;
        l.style.transform = `translate(${Math.round(g.x)}px, ${Math.round(g.y)}px)`;
        l.style.width = Math.round(g.w) + 'px';
        l.style.height = Math.round(g.h) + 'px';
    }

    // Puts the item into its new place in the layout. Everything around it makes room.
    function placeInLayout(el, spot) {
        const from = el.parentElement;
        const to = spot.parent;
        if (!from || !to.isConnected || el.contains(to) || (spot.before && spot.before.parentElement !== to)) return false;
        if (from === to) { // dropped back where it was?
            const all = flowKids(to, null);
            const cur = all.indexOf(el);
            const at = spot.before ? all.indexOf(spot.before) : all.length;
            if (cur >= 0 && (at === cur || at === cur + 1)) return false;
        }
        // the areas whose content changes (just one if one is inside the other)
        const boxes = from === to || from.contains(to) ? [from] : to.contains(from) ? [to] : [from, to];
        // the item's own changes travel with it, as part of the new layout
        const absorb = state.filter((c) => relevant(c) && find(c.sel).some((n) => n === el || el.contains(n)));
        const name = nameOf(el);
        structural(boxes, () => {
            // it sits exactly in its new place: no leftover shift from placing it freely
            const o = ORIG.get(el);
            for (const c of absorb) {
                if (c.type === 'css' && find(c.sel).includes(el) && o && o.css[c.name]
                    && (c.name === MOVE || (c.name === 'display' && c.aux))) putStyle(el, c.name, o.css[c.name]);
            }
            to.insertBefore(el, spot.before);
            return el;
        }, 'Moved', name, absorb);
        say(name + ' moved', true);
        return true;
    }

    // Near the top or bottom edge, the page scrolls so the item can go anywhere on it.
    function autoScroll() {
        const d = drag;
        if (!d || !d.started) return;
        if (d.last && (!d.fixed || !d.free)) {
            const EDGE = 48;
            const y = d.last.y;
            const v = y < EDGE ? y - EDGE : y > innerHeight - EDGE ? y - (innerHeight - EDGE) : 0;
            if (v) {
                const by = Math.round(v / 3);
                try { window.scrollBy({ top: by, behavior: 'instant' }); } catch { window.scrollBy(0, by); }
                dragTo();
            }
        }
        d.raf = requestAnimationFrame(autoScroll);
    }

    function endDrag(cancel) {
        const d = drag;
        drag = null;
        if (!d || !d.started) return;
        cancelAnimationFrame(d.raf);
        if (ui) {
            for (const n of [ui.cover, ui.line, ui.ghost]) n.classList.add('hidden');
            ui.toolbar.classList.remove('away');
        }
        swallowClick = true;
        const el = d.el;
        const freeDone = !cancel && d.free && !(Math.round(d.x) === Math.round(d.x0) && Math.round(d.y) === Math.round(d.y0));
        if (!freeDone) {
            putStyle(el, MOVE, d.before.move);
            putStyle(el, 'display', d.before.display);
        }
        putStyle(el, 'opacity', d.before.opacity);
        el.getBoundingClientRect(); // the browser takes in the new place before its animations come back
        putStyle(el, 'transition', d.before.transition);
        if (freeDone) commit([moveChange(el, d.sel, moveValue(d.m, d.x, d.y)), ...d.extra], null);
        else if (cancel || d.free || !d.spot || !placeInLayout(el, d.spot)) renderToolbar();
    }

    // Arrow keys: move the selected item a little (Shift: more). Presses in a row are one undo step.
    function nudge(dx, dy) {
        const el = selected;
        const info = prepareMove(el, selSel);
        if (!info) { cantMove(el); return; }
        uiCommit([moveChange(el, selSel, moveValue(info.m, info.m.x.px + dx, info.m.y.px + dy)), ...info.extra], 'nudge:' + session, { sidebar: true });
    }

    function resetMove() {
        removeWhere((c) => relevant(c) && c.type === 'css' && c.sel === selSel
            && (c.name === MOVE || (c.name === 'display' && c.aux && c.value === 'inline-block')), 'Back in its place', true);
    }

    // Press on anything and drag it. Pressing inside the selected item drags the selected item.
    function onDragDown(e) {
        if (drag) endDrag(false); // a drag whose release never arrived
        swallowClick = false;
        if (!dragMode || e.button !== 0 || e.pointerType === 'touch' || !active() || isOurs(e.target)) return;
        if (editing && editing.contains(e.target)) return; // selecting words while typing
        let el = selected && selected !== document.body && selected.contains(e.target) ? selected : e.target;
        while (el.ownerSVGElement) el = el.ownerSVGElement; // a whole icon, not one line of it
        if (el.tagName === 'PICTURE' || el.tagName === 'SOURCE') el = (el.tagName === 'SOURCE' ? el.parentElement : el).querySelector('img') || el;
        if (el === document.body || el === document.documentElement) return;
        drag = { el, p0x: e.clientX, p0y: e.clientY, started: false };
    }

    function onDragMove(e) {
        const d = drag;
        if (!d) return;
        if (!(e.buttons & 1)) { endDrag(false); return; } // released outside the window
        if (!d.started) {
            if (Math.hypot(e.clientX - d.p0x, e.clientY - d.p0y) < 5) return; // still a click
            if (!startDrag()) { drag = null; swallowClick = true; return; }
        }
        e.preventDefault();
        d.last = { x: e.clientX, y: e.clientY, shift: e.shiftKey, alt: e.altKey };
        dragTo();
    }

    // letting go of Alt or Shift while dragging (and no browser menu from the Alt key)
    function onDragKeyUp(e) {
        if (!drag || !drag.started) return;
        e.preventDefault();
        e.stopPropagation();
        if (drag.last) { drag.last.shift = e.shiftKey; drag.last.alt = e.altKey; dragTo(); }
    }

    function onDragUp(e) {
        if (!drag) return;
        if (drag.started) { e.preventDefault(); endDrag(e.type === 'pointercancel'); } else drag = null;
    }

    const onDragScroll = () => { if (drag && drag.started) dragTo(); };
    // no built-in "drag a copy of the picture/link" while editing: dragging moves the item instead
    const onNativeDrag = (e) => { if (active() && !isOurs(e.target) && !(editing && editing.contains(e.target))) e.preventDefault(); };

    function deleteSelected() {
        const el = selected;
        if (!el || el === document.body) return;
        if (editing) { editing.blur(); stopEditing(); }
        const name = nameOf(el);
        commit([Object.assign(cssChange(el, selSel, 'display', 'none'), { what: 'Deleted' })], null);
        deselect();
        say(name + ' deleted', true);
    }

    function resetPage() {
        if (!state.some(relevant)) return;
        removeWhere(relevant, 'Page reset to the original', true);
    }

    // ---------------------------------------------------------------- sidebar
    function notify() {
        if (!ui) return;
        renderTabs();
        renderFoot();
        if (fromPanel || editing) return;
        renderBody();
        renderToolbar();
    }

    function renderTabs() {
        const counts = {
            changes: new Set(state.filter((c) => relevant(c) && !c.aux).map((c) => c.t)).size,
            images: imgList ? shownImages().length : null,
        };
        ui.tabs.replaceChildren(...[['design', 'Design'], ['changes', 'Changes'], ['images', 'Images']].map(([v, label]) =>
            h('button', { class: activeTab === v ? 'on' : '', onclick: () => { activeTab = v; if (v === 'images') findImages(); renderTabs(); renderBody(); } },
                label, counts[v] != null ? h('span', { class: 'count' }, String(counts[v])) : null)));
    }

    function renderFoot() {
        const dirty = isDirty();
        ui.status.replaceChildren(
            h('span', { class: 'dot' + (dirty ? ' dirty' : state.length ? '' : ' none') }),
            dirty ? 'Unsaved changes' : state.length ? 'All changes saved' : 'No changes yet');
        ui.btnSave.disabled = !dirty;
        ui.btnUndo.disabled = !history.length && !state.length;
        ui.btnRedo.disabled = !redoStack.length;
        ui.btnReset.disabled = !state.some(relevant);
        ui.btnDownload.disabled = !state.length;
        ui.editSwitch.classList.toggle('on', editMode);
        ui.editSwitch.setAttribute('aria-checked', String(editMode));
        ui.editTitle.textContent = editMode ? 'Editing is on' : 'Editing is off';
        ui.editText.textContent = editMode ? 'Click anything on the page to edit it.' : 'The website works normally.';
    }

    function renderBody() {
        if (!ui) return;
        if (pop && ui.body.contains(pop.anchor)) return; // don't rebuild under an open popover
        const top = ui.body.scrollTop;
        const kids = activeTab === 'changes' ? changesTab() : activeTab === 'images' ? imagesTab() : designTab();
        ui.body.replaceChildren(...kids);
        ui.body.scrollTop = top;
    }

    function emptyState() {
        const tip = (n, title, text) => h('div', { class: 'tip' }, h('span', { class: 'n' }, String(n)), h('div', {}, h('b', {}, title), h('div', {}, text)));
        return h('div', { class: 'empty' },
            h('h3', {}, editMode ? 'Click anything to edit it' : 'Editing is off'),
            h('div', {}, editMode ? 'Your changes are only visible in this browser.' : 'Turn editing on to start changing the page.'),
            h('div', { class: 'tips' },
                tip(1, 'Change text', 'Click any text on the page and start typing.'),
                tip(2, 'Style, move or delete', 'Use the bar above the selected item. Click Drag in it to move things around.'),
                tip(3, 'Fine-tune the design', 'Colors, spacing, borders and more appear here.'),
                tip(4, 'Download images', 'The Images tab lists every picture on the page.'),
                tip(5, 'Keep your work', 'Save keeps it in this browser. Download script lets you reuse it.')));
    }

    function section(title, ...kids) {
        return h('div', { class: 'sec' }, h('h4', {}, title), ...kids.flat().filter(Boolean));
    }

    // A labelled design setting. make(apply) returns the control; apply(value) changes the property.
    function field(label, name, make, also = []) {
        const lab = h('div', { class: 'flabel' }, h('span', {}, label));
        let resetBtn = null;
        const names = [name, ...also];
        const mark = () => {
            const m = names.some((n) => mine(n));
            lab.classList.toggle('mod', m);
            if (m && !resetBtn) {
                resetBtn = h('button', { class: 'reset', title: 'Back to the original', onclick: () => resetProps(names) }, 'Reset');
                lab.append(resetBtn);
            }
        };
        const apply = (value, extra = [], group) => {
            if (!selected || value == null || value === '') return;
            uiCommit([cssChange(selected, selSel, name, value), ...extra], group === undefined ? 'css:' + session + ':' + name : group);
            mark();
        };
        const f = h('div', { class: 'field' }, lab, make(apply));
        mark();
        return f;
    }

    function slider(value, { min, max, step = 1, unit = 'px', suffix, toCss }) {
        return (apply) => {
            const fmt = (v) => String(Math.round(v * 100) / 100);
            const r = h('input', { type: 'range', min, max, step, value: clamp(value, min, max) });
            const n = h('input', { type: 'text', value: fmt(value), inputMode: 'decimal', spellcheck: false });
            const out = (v) => apply(toCss ? toCss(v) : v + unit);
            r.addEventListener('input', () => { n.value = fmt(+r.value); out(+r.value); });
            const typed = () => {
                const v = parseFloat(n.value);
                if (isNaN(v)) { n.value = fmt(+r.value); return; }
                const c = clamp(v, min, max * 10);
                r.value = clamp(c, min, max);
                n.value = fmt(c);
                out(c);
            };
            n.addEventListener('change', typed);
            n.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') typed();
                if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    n.value = fmt((parseFloat(n.value) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : step));
                    typed();
                }
            });
            return h('div', { class: 'slider' }, r, h('label', { class: 'num' }, n, h('small', {}, suffix != null ? suffix : unit)));
        };
    }

    const FONTS = [
        { value: null, label: 'Original' },
        { value: 'Poppins, sans-serif', label: 'Poppins', font: 'Poppins, sans-serif' },
        { value: 'Arial, Helvetica, sans-serif', label: 'Arial', font: 'Arial, sans-serif' },
        { value: 'Helvetica, Arial, sans-serif', label: 'Helvetica', font: 'Helvetica, Arial, sans-serif' },
        { value: 'Verdana, Geneva, sans-serif', label: 'Verdana', font: 'Verdana, sans-serif' },
        { value: '"Trebuchet MS", sans-serif', label: 'Trebuchet', font: '"Trebuchet MS", sans-serif' },
        { value: 'Georgia, serif', label: 'Georgia', font: 'Georgia, serif' },
        { value: '"Times New Roman", Times, serif', label: 'Times New Roman', font: '"Times New Roman", serif' },
        { value: '"Courier New", Courier, monospace', label: 'Courier New', font: '"Courier New", monospace' },
    ];
    const WEIGHTS = [{ value: '300', label: 'Light' }, { value: '400', label: 'Regular' }, { value: '500', label: 'Medium' },
        { value: '600', label: 'Semibold' }, { value: '700', label: 'Bold' }, { value: '800', label: 'Extra bold' }];
    const SHADOWS = [{ value: null, label: 'Original' }, { value: 'none', label: 'None' },
        { value: '0 1px 3px rgba(15, 23, 42, 0.12)', label: 'Soft' }, { value: '0 8px 20px rgba(15, 23, 42, 0.14)', label: 'Medium' },
        { value: '0 18px 44px rgba(15, 23, 42, 0.22)', label: 'Strong' }];
    const BORDER_STYLES = [{ value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' }, { value: 'none', label: 'None' }];

    function designTab() {
        const el = selected && selected.isConnected ? selected : null;
        if (!el || !active()) return [emptyState()];
        const cs = getComputedStyle(el);
        const val = (name) => { const c = mine(name); return c ? c.value : cs.getPropertyValue(name).trim(); };
        const num = (name, d = 0) => { const v = parseFloat(val(name)); return isNaN(v) ? d : v; };
        const isBody = el === document.body;
        const isImg = el.tagName === 'IMG';
        const out = [];

        // which element, and the areas around it
        const chain = [];
        for (let p = el; p && p !== document.documentElement; p = p.parentElement) chain.unshift(p);
        const crumbs = chain.slice(-4);
        out.push(h('div', { class: 'selhead' },
            h('div', { class: 'nm' }, nameOf(el)),
            crumbs.length > 1 ? h('div', { class: 'crumbs' }, crumbs.map((p) => p === el
                ? h('span', { class: 'cur' }, nameOf(p))
                : h('button', { title: 'Select ' + nameOf(p), onclick: () => select(p) }, nameOf(p)))) : null));

        if (hasText(el)) {
            const fs = num('font-size', 16);
            const lhRaw = val('line-height');
            const lh = lhRaw === 'normal' ? 1.2 : /px$/.test(lhRaw) ? parseFloat(lhRaw) / fs : parseFloat(lhRaw) || 1.2;
            const ls = val('letter-spacing') === 'normal' ? 0 : num('letter-spacing');
            const fontCur = mine('font-family') ? mine('font-family').value : null;
            const w = String(Math.min(800, Math.max(300, Math.round(num('font-weight', 400) / 100) * 100)));
            const align = { start: 'left', end: 'right', '-webkit-center': 'center', '-webkit-left': 'left' }[val('text-align')] || val('text-align');
            const toggle = (label, name, onValue, offValue, isOn) => {
                const b = h('button', { class: 'chip' + (isOn ? ' on' : '') }, label);
                b.onclick = () => {
                    isOn = !isOn;
                    b.classList.toggle('on', isOn);
                    uiCommit([cssChange(el, selSel, name, isOn ? onValue : offValue)], null);
                };
                return b;
            };
            out.push(section('Text',
                field('Font', 'font-family', (apply) => dropdown(FONTS, fontCur, (v) => (v == null ? resetProps(['font-family']) : apply(v, [], null)))),
                h('div', { class: 'two' },
                    field('Weight', 'font-weight', (apply) => dropdown(WEIGHTS, w, (v) => apply(v, [], null))),
                    field('Color', 'color', (apply) => colorButton(toHex(val('color')), false, (v) => v && apply(v)))),
                field('Size', 'font-size', slider(Math.round(fs), { min: 8, max: 120 })),
                field('Alignment', 'text-align', (apply) => {
                    const s = h('div', { class: 'seg full' });
                    const draw = (cur) => s.replaceChildren(...[['left', 'Left'], ['center', 'Center'], ['right', 'Right'], ['justify', 'Justify']]
                        .map(([v, label]) => h('button', { class: v === cur ? 'on' : '', onclick: () => { draw(v); apply(v, [], null); } }, label)));
                    draw(align);
                    return s;
                }),
                h('div', { class: 'two' },
                    field('Line spacing', 'line-height', slider(Math.round(lh * 100) / 100, { min: 0.8, max: 3, step: 0.05, unit: '', suffix: '×', toCss: (v) => String(v) })),
                    field('Letter spacing', 'letter-spacing', slider(Math.round(ls * 10) / 10, { min: -2, max: 20, step: 0.5 }))),
                h('div', { class: 'chips' },
                    toggle('Italic', 'font-style', 'italic', 'normal', val('font-style') === 'italic'),
                    toggle('Underline', 'text-decoration-line', 'underline', 'none', /underline/.test(val('text-decoration-line'))),
                    toggle('Capitals', 'text-transform', 'uppercase', 'none', val('text-transform') === 'uppercase'))));
        }

        if (isImg) {
            const fit = val('object-fit');
            out.push(section('Image',
                field('Fit', 'object-fit', (apply) => dropdown(
                    [{ value: 'cover', label: 'Fill the space' }, { value: 'contain', label: 'Show whole image' }, { value: 'fill', label: 'Stretch' }],
                    ['cover', 'contain', 'fill'].includes(fit) ? fit : 'fill', (v) => apply(v, [], null))),
                h('button', { class: 'btn block', onclick: () => downloadImages([{ url: bestImage(el).url, el }]) }, 'Download image')));
        }

        if (!isImg) {
            const bgImg = val('background-image');
            const hasBgImg = bgImg && bgImg !== 'none';
            const bgImageBtn = h('button', { class: 'btn' }, hasBgImg ? 'Change image' : 'Add image');
            bgImageBtn.onclick = () => imagePopover(bgImageBtn, el, true);
            out.push(section('Background',
                field('Color', 'background-color', (apply) => colorButton(toHex(val('background-color')), true, (v) => apply(v || 'transparent'))),
                field('Image', 'background-image', (apply) => h('div', { class: 'row' }, bgImageBtn,
                    hasBgImg ? h('button', { class: 'btn', onclick: () => { apply('none', [], null); renderBody(); } }, 'Remove') : null), ['background-size', 'background-position']),
                hasBgImg ? field('Image fit', 'background-size', (apply) => dropdown(
                    [{ value: 'cover', label: 'Fill the space' }, { value: 'contain', label: 'Show whole image' }, { value: 'auto', label: 'Original size' }],
                    ['cover', 'contain', 'auto'].includes(val('background-size')) ? val('background-size') : 'auto', (v) => apply(v, [], null))) : null));
        }

        if (!isBody) {
            const pageW = document.documentElement.clientWidth;
            out.push(section('Spacing',
                field('Space inside', 'padding', slider(Math.round(num('padding-top')), { min: 0, max: 160 })),
                h('div', { class: 'two' },
                    field('Space above', 'margin-top', slider(Math.round(num('margin-top')), { min: 0, max: 240 })),
                    field('Space below', 'margin-bottom', slider(Math.round(num('margin-bottom')), { min: 0, max: 240 })))));
            out.push(section('Size',
                field('Width', 'width', slider(Math.round(el.getBoundingClientRect().width), { min: 0, max: Math.max(400, pageW) })),
                field('Height', 'height', slider(Math.round(el.getBoundingClientRect().height), { min: 0, max: Math.max(600, innerHeight * 1.5) }))));

            // where it is, compared with its own place in the page
            const mv = readMove(el, selSel);
            const range = Math.max(1000, pageW);
            const labels = [];
            const putBack = h('button', { class: 'btn sm', title: 'Back to its own place', onclick: () => resetMove() }, 'Put back');
            const markMoved = () => {
                const moved = !!mine(MOVE);
                for (const l of labels) l.classList.toggle('mod', moved);
                putBack.classList.toggle('hidden', !moved);
            };
            const posField = (label, value, axis) => {
                const lab = h('div', { class: 'flabel' }, h('span', {}, label));
                labels.push(lab);
                return h('div', { class: 'field' }, lab, slider(Math.round(value), { min: -range, max: range })((v) => {
                    const info = prepareMove(el, selSel);
                    if (!info) { cantMove(el); return; }
                    const n = parseFloat(v) || 0;
                    const value = moveValue(info.m, axis === 'x' ? n : info.m.x.px, axis === 'y' ? n : info.m.y.px);
                    uiCommit([moveChange(el, selSel, value), ...info.extra], 'move:' + session + ':' + axis);
                    markMoved();
                }));
            };
            out.push(section('Position',
                h('div', { class: 'two' }, posField('Left / right', mv.x.px, 'x'), posField('Up / down', mv.y.px, 'y')),
                h('div', { class: 'row' },
                    h('div', { class: 'hint grow' }, 'Or click Drag in the bar, then hold Alt while dragging it to place it freely.'),
                    putBack)));
            markMoved();

            const bw = num('border-top-width');
            const bstyle = val('border-top-style');
            out.push(section('Border',
                field('Thickness', 'border-width', (apply) => slider(bw, { min: 0, max: 20 })((v) => {
                    // a thickness needs a visible line style
                    const extra = parseFloat(v) > 0 && (getComputedStyle(el).borderTopStyle === 'none')
                        ? [cssChange(el, selSel, 'border-style', 'solid')] : [];
                    apply(v, extra);
                }), ['border-style']),
                h('div', { class: 'two' },
                    field('Color', 'border-color', (apply) => colorButton(toHex(val('border-top-color')), false, (v) => v && apply(v))),
                    field('Style', 'border-style', (apply) => dropdown(BORDER_STYLES, BORDER_STYLES.some((o) => o.value === bstyle) ? bstyle : 'none', (v) => apply(v, [], null)))),
                field('Corner roundness', 'border-radius', slider(Math.round(num('border-top-left-radius')), { min: 0, max: 100 }))));

            const shadow = mine('box-shadow') ? mine('box-shadow').value : cs.boxShadow === 'none' ? 'none' : null;
            out.push(section('Effects',
                field('Opacity', 'opacity', slider(Math.round(num('opacity', 1) * 100), { min: 0, max: 100, unit: '', suffix: '%', toCss: (v) => String(v / 100) })),
                field('Shadow', 'box-shadow', (apply) => dropdown(SHADOWS, shadow, (v) => (v == null ? resetProps(['box-shadow']) : apply(v, [], null))))));
        }
        return out;
    }

    const COLOR_PROPS = ['color', 'background-color', 'border-color'];
    const ON_OFF = { 'font-style': 'italic', 'text-decoration-line': 'underline', 'text-transform': 'uppercase' };

    // A value written the way a non-technical person would say it.
    function friendlyValue(c) {
        const v = String(c.value);
        if (c.name in ON_OFF) return v === ON_OFF[c.name] ? 'On' : 'Off';
        if (c.name === 'opacity') return Math.round(parseFloat(v) * 100) + '%';
        if (c.name === 'line-height') return v + '×';
        if (v === 'transparent' || v === 'none') return 'None';
        if (/^url\(/.test(v)) return 'Image';
        const known = [...FONTS, ...WEIGHTS, ...SHADOWS, ...BORDER_STYLES].find((o) => o.value === v);
        if (known) return known.label;
        const s = short(v, 30);
        return s.charAt(0).toUpperCase() + s.slice(1);
    }

    function changesTab() {
        const mineAll = state.filter(relevant);
        const groups = new Map();
        for (const c of mineAll) { if (!groups.has(c.t)) groups.set(c.t, []); groups.get(c.t).push(c); }
        const rows = [...groups.values()].filter((list) => list.some((c) => !c.aux)).reverse().map((list) => {
            const main = list.find((c) => !c.aux) || list[0];
            const more = list.filter((c) => !c.aux).length - 1;
            const what = (main.what || (main.type === 'html' || main.type === 'text' ? 'Text edited' : 'Changed')) + (more > 0 ? ` and ${more} more` : '');
            const detail = [];
            const isColor = main.type === 'css' && COLOR_PROPS.includes(main.name);
            if (isColor && toHex(main.value)) detail.push(swatch(toHex(main.value)));
            let text = what;
            if ((main.type === 'text' || main.type === 'html') && !/^(Duplicated|Moved)/.test(main.what || '')) text += ': “' + short(main.value, 40) + '”';
            else if (isColor) text += ': ' + (toHex(main.value) ? toHex(main.value).toUpperCase() : 'None');
            else if (main.type === 'css' && main.name !== 'display' && main.name !== MOVE) text += ': ' + friendlyValue(main);
            detail.push(h('span', {}, text));
            return h('div', {
                class: 'item',
                title: 'Click to select it on the page',
                onclick: () => {
                    const el = find(main.sel)[0];
                    if (!el || isDeleted(main.sel)) return;
                    setEditMode(true);
                    select(el);
                    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
                },
            },
            h('div', { class: 't' }, h('div', { class: 'l' }, main.label || 'Item'), h('div', { class: 'd' }, detail)),
            h('button', {
                class: 'btn sm',
                onclick: (e) => { e.stopPropagation(); removeWhere((x) => relevant(x) && x.t === main.t, 'Change removed', true); },
            }, 'Remove'));
        });
        const other = new Set(state.filter((c) => !relevant(c)).map((c) => c.t)).size;
        if (!rows.length) rows.push(h('div', { class: 'empty' }, h('h3', {}, 'No changes yet'), h('div', {}, 'Everything you change on this page appears here.')));
        if (other) rows.push(h('div', { class: 'note' }, `${other} more change${other === 1 ? '' : 's'} on other pages of this site.`));
        return rows;
    }

    // ---------------------------------------------------------------- images tab
    let imgList = null;     // pictures found on the page the last time we looked
    let imgLooking = false;
    let showSmall = false;  // icons are hidden unless switched on
    const shownImages = () => (imgList || []).filter((it) => showSmall || !it.small);

    function findImages() {
        if (imgLooking) return;
        imgLooking = true;
        scanImages().then((list) => { imgList = list; }, () => { imgList = imgList || []; }).then(() => {
            imgLooking = false;
            if (!ui) return;
            renderTabs();
            if (activeTab === 'images') renderBody();
        });
    }

    function showOnPage(el) {
        if (!el || !el.isConnected) return say('That image is gone from the page. Click Refresh.');
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        if (el.getRootNode() !== document) return; // inside a web component: it can be shown, not selected
        setEditMode(true);
        select(el, true);
    }

    function imagesTab() {
        if (!imgList) return [h('div', { class: 'empty' }, h('h3', {}, 'Looking for images…'), h('div', {}, 'This takes a moment on big pages.'))];
        const list = shownImages();
        const n = list.length;
        const small = imgList.filter((it) => it.small).length;
        const top = h('div', { class: 'sec' },
            h('div', { class: 'row' },
                h('div', { class: 'grow ihead' }, n === 1 ? '1 image on this page' : `${n} images on this page`),
                h('button', {
                    class: 'btn sm', disabled: imgLooking, title: 'Look again (scrolling the page can load more images)',
                    onclick: () => { findImages(); renderBody(); },
                }, imgLooking ? 'Looking…' : 'Refresh')),
            h('button', { class: 'btn primary block', disabled: !n, onclick: () => downloadImages(list) }, n === 1 ? 'Download image' : `Download all ${n}`),
            small ? h('label', { class: 'swrow' },
                switchCtl(showSmall, (v) => { showSmall = v; renderTabs(); renderBody(); }),
                `Include ${small} small image${small === 1 ? '' : 's'} (icons)`) : null);
        const rows = list.map((it) => h('div', { class: 'item', title: 'Click to find it on the page', onclick: () => showOnPage(it.el) },
            h('img', { class: 'pic', src: it.thumb, alt: '', loading: 'lazy', decoding: 'async' }),
            h('div', { class: 't' }, h('div', { class: 'l file' }, imageName(it.url)), h('div', { class: 'd' }, h('span', {}, imageInfo(it)))),
            h('button', { class: 'btn sm', title: 'Download this image', onclick: (e) => { e.stopPropagation(); downloadImages([it]); } }, 'Download')));
        if (!n) {
            rows.push(h('div', { class: 'empty' }, h('h3', {}, 'No images found'),
                h('div', {}, small ? 'Only small images (like icons) are on this page. Switch them on above.' : 'Scroll down the page to load more, then click Refresh.')));
        }
        rows.push(h('div', { class: 'note' }, bridge
            ? `Images are saved in Downloads › LiveEdit images › ${location.hostname || 'page'}.`
            : 'Some websites block downloads from the console. The LiveEdit browser extension can download images from any website.'));
        return [top, ...rows];
    }

    // ---------------------------------------------------------------- typing on the page
    function placeCaret(x, y) {
        try {
            let range = null;
            const p = document.caretPositionFromPoint && document.caretPositionFromPoint(x, y);
            if (p) { range = document.createRange(); range.setStart(p.offsetNode, p.offset); }
            if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
        } catch { /* caret goes to the start */ }
    }

    function startEditing(el, x, y) {
        editing = el;
        editBefore = el.innerHTML;
        remember(el, { type: 'html' });
        el.setAttribute('contenteditable', 'true');
        el.focus({ preventScroll: true });
        placeCaret(x, y);
    }

    function stopEditing() {
        const el = editing;
        if (!el) return;
        editing = null;
        el.removeAttribute('contenteditable');
        if (el.innerHTML !== editBefore) {
            commit([{ type: 'html', sel: selectorFor(el), value: el.innerHTML, label: nameOf(el), what: 'Text edited' }], null);
        } else notify();
        if (pendingRender) { pendingRender = false; render(); }
    }

    // ---------------------------------------------------------------- page events
    function onOver(e) {
        if (!active()) return;
        const el = e.target;
        hovered = isOurs(el) || el === document.documentElement ? null : el;
    }

    function onPress(e) {
        if (!ui || isOurs(e.target)) return;
        if (pop) closePopover();
        if (!active()) return;
        if (editing && editing.contains(e.target)) return; // let the caret move inside the text
        e.preventDefault();  // no link clicks, no text dragging, no focus changes on the page
        e.stopPropagation();
    }

    function onClick(e) {
        if (swallowClick) { // this click only ends a drag
            swallowClick = false;
            if (!isOurs(e.target)) { e.preventDefault(); e.stopPropagation(); }
            return;
        }
        if (!active() || isOurs(e.target)) return;
        const el = e.target;
        e.preventDefault(); // don't follow links or submit forms while editing
        e.stopPropagation();
        if (editing && editing.contains(el)) return;
        select(el);
        if (selected && isTextual(selected) && !dragMode) startEditing(selected, e.clientX, e.clientY); // Drag on: click only selects
    }

    function onFocusOut(e) {
        if (!editing || e.target !== editing) return;
        stopEditing();
    }

    function onKey(e) {
        if (!ui) return;
        if (drag && drag.started) { // while dragging: Esc puts it back, Alt places it freely, Shift keeps it straight
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') endDrag(true);
            else if ((e.key === 'Shift' || e.key === 'Alt') && drag.last) { drag.last.shift = e.shiftKey; drag.last.alt = e.altKey; dragTo(); }
            return;
        }
        if (e.key === 'Escape') {
            if (pop) { e.preventDefault(); closePopover(); return; }
            if (!active()) return;
            if (editing) { e.preventDefault(); editing.blur(); stopEditing(); renderToolbar(); return; }
            if (dragMode) { e.preventDefault(); setDragMode(false); return; }
            if (selected) { e.preventDefault(); deselect(); }
            return;
        }
        if (!active()) return;
        const t = e.composedPath()[0];
        if (editing || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
        const k = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) redo(); else undo(); }
        else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); e.stopPropagation(); redo(); }
        else if (e.key === 'Delete' && selected && selected !== document.body) { e.preventDefault(); e.stopPropagation(); deleteSelected(); }
        else if (ARROWS[e.key] && selected && selected !== document.body && !isDeleted(selSel) && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            const step = e.shiftKey ? 10 : 1;
            nudge(ARROWS[e.key][0] * step, ARROWS[e.key][1] * step);
        }
    }
    const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

    const LISTENERS = [
        [window, 'pointerdown', onDragDown],
        [window, 'pointermove', onDragMove],
        [window, 'pointerup', onDragUp],
        [window, 'pointercancel', onDragUp],
        [window, 'scroll', onDragScroll],
        [window, 'dragstart', onNativeDrag],
        [window, 'keyup', onDragKeyUp],
        [window, 'mouseover', onOver],
        [window, 'pointerdown', onPress],
        [window, 'mousedown', onPress],
        [window, 'pointerup', onPress],
        [window, 'mouseup', onPress],
        [window, 'dblclick', onPress],
        [window, 'click', onClick],
        [document, 'focusout', onFocusOut],
        [window, 'keydown', onKey],
    ];

    function place(box, el) {
        if (!el || !el.isConnected) { box.classList.add('hidden'); return null; }
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) { box.classList.add('hidden'); return null; }
        box.classList.remove('hidden');
        box.style.transform = `translate(${r.left}px, ${r.top}px)`;
        box.style.width = r.width + 'px';
        box.style.height = r.height + 'px';
        return el;
    }

    function tick() {
        if (!ui) return;
        const on = active();
        const dragging = !!(drag && drag.started);
        const dropBox = dragging && !drag.free && drag.spot ? drag.spot.parent : null; // the area a dragged item goes into
        const hv = dropBox || (on && !dragging && hovered && hovered !== selected && hovered.isConnected ? hovered : null);
        ui.hover.classList.toggle('drop', !!dropBox);
        if (place(ui.hover, hv)) {
            const n = nameOf(hv);
            if (ui.hoverTag.textContent !== n) ui.hoverTag.textContent = n;
        }
        place(ui.picked, on ? selected : null);
        ui.picked.classList.toggle('typing', !!editing);
        if (on && selected && !selected.isConnected) { selected = find(selSel)[0] || null; renderToolbar(); }
        positionToolbar();
        positionPopover();
        requestAnimationFrame(tick);
    }

    // ---------------------------------------------------------------- open / close
    function setEditMode(on) {
        if (!ui) return;
        editMode = !!on;
        if (!editMode) {
            endDrag(true);
            setDragMode(false);
            if (editing) { editing.blur(); stopEditing(); }
            closePopover();
            selected = null;
            hovered = null;
        }
        renderFoot();
        renderBody();
        renderToolbar();
    }

    function openPanel() {
        if (ui) { collapse(false); return; }
        if (!document.body) { document.addEventListener('DOMContentLoaded', openPanel, { once: true }); return; }
        ui = buildUI();
        for (const [target, type, fn] of LISTENERS) target.addEventListener(type, fn, true);
        window.addEventListener('resize', onWindowResize);
        collapsed = false;
        editMode = true;
        applyLayout();
        renderTabs();
        renderFoot();
        renderBody();
        renderToolbar();
        requestAnimationFrame(tick);
    }

    function closePanel() {
        if (!ui) return;
        endDrag(true);
        setDragMode(false);
        if (editing) { editing.blur(); stopEditing(); }
        closePopover();
        for (const [target, type, fn] of LISTENERS) target.removeEventListener(type, fn, true);
        window.removeEventListener('resize', onWindowResize);
        undock();
        ui.host.remove();
        ui = null;
        selected = null;
        hovered = null;
        log('closed. Open it again with LiveEdit.panel()' + (isDirty() ? ' (you have unsaved changes)' : ''));
    }

    function collapse(yes) {
        if (!ui) return;
        collapsed = yes;
        if (yes) {
            endDrag(true);
            setDragMode(false);
            if (editing) { editing.blur(); stopEditing(); }
            closePopover();
            hovered = null;
        }
        applyLayout();
        renderBody();
        renderToolbar();
    }

    // ================================================================ console commands
    function help() {
        console.log(`%cLiveEdit%c
Click anything on the page to edit it. The panel on the side does the rest.

Console commands (optional):
  LiveEdit.panel()        open the panel again
  LiveEdit.undo()         LiveEdit.redo()
  LiveEdit.save()         keep changes in this browser
  LiveEdit.download()     download a script with your changes
  LiveEdit.images()       download every image on this page
  LiveEdit.reset()        remove all changes on this site
  LiveEdit.text("h1", "Hello")      LiveEdit.css("h1", { color: "red" })      LiveEdit.hide(".banner")`, BADGE, '');
    }

    const withSel = (t) => {
        const sel = toSel(t);
        if (!find(sel).length) warn(`nothing on this page matches "${sel}" yet. Saved anyway; it applies when it appears.`);
        return sel;
    };
    const labelFor = (sel) => nameOf(find(sel)[0]);

    const commands = {
        help,
        panel: () => openPanel(),
        close: () => closePanel(),
        toggle: () => (ui && !collapsed ? closePanel() : openPanel()), // used by the browser extension button
        select: (t) => {
            const el = t instanceof Element ? t : find(toSel(t))[0];
            if (!el) throw new Error('nothing on this page matches that');
            openPanel();
            setEditMode(true);
            select(el);
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        },
        text: (t, value) => { const sel = withSel(t); commit([{ type: 'text', sel, value: String(value), label: labelFor(sel), what: 'Text edited' }], 'text changed: ' + sel); },
        html: (t, value) => { const sel = withSel(t); commit([{ type: 'html', sel, value: String(value), label: labelFor(sel), what: 'Content changed' }], 'content changed: ' + sel); },
        css: (t, styles) => {
            const sel = withSel(t);
            const el = find(sel)[0];
            const changes = Object.entries(typeof styles === 'string' ? parseCss(styles) : styles || {})
                .map(([k, v]) => cssChange(el, sel, kebab(k), v));
            if (!changes.length) throw new Error('give styles like {color: "red", fontSize: "40px"}');
            commit(changes, 'style changed: ' + sel);
        },
        attr: (t, name, value) => {
            const sel = withSel(t);
            commit([{ type: 'attr', sel, name: String(name), value: value == null ? null : String(value), label: labelFor(sel), what: String(name) }], `${name} changed: ${sel}`);
        },
        img: (t, url) => {
            const sel = withSel(t);
            const changes = [{ type: 'attr', sel, name: 'src', value: String(url), label: 'Image', what: 'Image replaced' }];
            for (const el of find(sel)) if (el.tagName === 'IMG') changes.push(...imageChanges(el, String(url)).slice(1));
            commit(changes, 'image changed: ' + sel);
        },
        link: (t, url) => { const sel = withSel(t); commit([{ type: 'attr', sel, name: 'href', value: String(url), label: labelFor(sel), what: 'Link address' }], 'link changed: ' + sel); },
        hide: (t) => { const sel = withSel(t); commit([{ type: 'css', sel, name: 'display', value: 'none', label: labelFor(sel), what: 'Deleted' }], 'deleted: ' + sel); },
        show: (t) => { const sel = toSel(t); removeWhere((c) => c.sel === sel && c.type === 'css' && c.name === 'display'); },
        list: () => console.table(state.map((c) => ({ page: c.page, item: c.label || '', change: c.what || c.type, value: short(c.value, 60) }))),
        undo,
        redo,
        reset: () => removeWhere(() => true, 'All changes removed', true),
        save,
        download: downloadScript,
        images: () => scanImages().then((list) => downloadImages(list.filter((it) => !it.small))),
        allPages: (v = true) => { allPages = !!v; log(allPages ? 'new changes apply on ALL pages of this site' : 'new changes apply on THIS page only'); },
    };

    // Every command prints a friendly message instead of a red error.
    const LiveEdit = {};
    for (const [name, fn] of Object.entries(commands)) {
        LiveEdit[name] = (...args) => { try { return fn(...args); } catch (e) { warn(e.message); } };
    }
    Object.defineProperty(LiveEdit, 'changes', { get: () => JSON.parse(JSON.stringify(state)), enumerable: true });
    Object.defineProperty(LiveEdit, 'script', { get: () => buildScript().code, enumerable: false });
    LiveEdit.version = '4.2.0';
    window.LiveEdit = LiveEdit;
    if (!('le' in window)) window.le = LiveEdit;

    // ================================================================ built-in font
    // Poppins (Latin), weights 400/500/600/700, WOFF2.
    // Poppins by the Poppins Project Authors (Indian Type Foundry), SIL Open Font License 1.1 — https://openfontlicense.org
    const POPPINS = {
        400: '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',
        500: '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',
        600: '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',
        700: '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',
    };

    // ================================================================ start
    applyAll();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyAll);
    const saved = state.filter(relevant).length;
    if (!FROM_TAG && !QUIET) openPanel();
    log((saved ? `applied ${saved} saved change(s). ` : '') + (QUIET ? 'Click the LiveEdit button to edit.' : 'Click anything on the page to edit it.'));
})();
