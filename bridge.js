// LiveEdit runs inside the web page, where it can't use the extension's downloads directly.
// This helper runs next to it (in the extension's private space for this tab) and passes
// LiveEdit's "download these images" requests on to the extension (background.js).
(() => {
    const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch { return false; } };
    // Already here? (After the extension is reloaded, the old helper stops working, so a new one takes over.)
    if (typeof window.__liveEditBridge === 'function' && window.__liveEditBridge()) return;
    window.__liveEditBridge = alive;

    const post = (msg) => window.postMessage(msg, '*');

    function onMessage(e) {
        const d = e.source === window && e.data;
        if (!d || typeof d !== 'object' || typeof d.__liveedit !== 'string') return;
        if (!alive()) { window.removeEventListener('message', onMessage); return; } // extension reloaded or removed
        if (d.__liveedit === 'hello') post({ __liveedit: 'bridge' });
        else if (d.__liveedit === 'download' && Array.isArray(d.urls)) {
            const id = String(d.id);
            const fail = () => post({ __liveedit: 'download-done', id, error: true });
            post({ __liveedit: 'download-ack', id });
            try {
                chrome.runtime.sendMessage({ type: 'liveedit-download', urls: d.urls.slice(0, 1000).map(String) })
                    .then((r) => (r ? post({ __liveedit: 'download-done', id, ok: r.ok, failed: r.failed, folder: r.folder }) : fail()), fail);
            } catch { fail(); }
        }
    }

    window.addEventListener('message', onMessage);
    post({ __liveedit: 'bridge' }); // LiveEdit may already be running on this page
})();
