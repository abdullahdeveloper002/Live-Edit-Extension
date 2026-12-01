// LiveEdit extension: clicking the toolbar button (or pressing Alt+Shift+E)
// opens LiveEdit on the current tab, and clicking again closes it.
// It also saves the images LiveEdit asks for (Images tab, Download buttons) into one folder.

async function run(tab) {
    if (!tab || tab.id == null) return;
    const target = { tabId: tab.id };
    try {
        // The bridge lets LiveEdit (which runs inside the page) ask this extension to download images.
        await chrome.scripting.executeScript({ target, files: ['bridge.js'] });
        // Already running on this page? Then just open/close the panel.
        const [first] = await chrome.scripting.executeScript({
            target,
            world: 'MAIN',
            func: () => {
                if (window.LiveEdit && typeof window.LiveEdit.toggle === 'function') {
                    window.LiveEdit.toggle();
                    return true;
                }
                return false;
            },
        });
        if (!first || !first.result) {
            // Not running yet: load LiveEdit into the page (same as pasting it into the console).
            await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['live-edit.js'] });
        }
        await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
        await chrome.action.setTitle({ tabId: tab.id, title: 'LiveEdit: edit this page' });
    } catch (err) {
        // Chrome blocks extensions on its own pages (chrome://, the Web Store, the new tab page).
        await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#dc2626' });
        await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
        await chrome.action.setTitle({ tabId: tab.id, title: 'LiveEdit cannot run on this page. Open a normal website and try again.' });
    }
}

chrome.action.onClicked.addListener(run);

// ---------------------------------------------------------------- saved changes come back after a refresh
// Once you click LiveEdit in a tab, Chrome lets the extension keep working in that tab while it stays on the
// same website. So when the page reloads (or you open another page of that site), LiveEdit is loaded again
// quietly: your saved changes show and the panel stays closed. Click the button to edit again.

const restoring = new Map(); // tab id -> the restore in progress (they run one after another)

function restoreSaved(tabId) {
    const target = { tabId };
    const next = (restoring.get(tabId) || Promise.resolve()).then(async () => {
        const [check] = await chrome.scripting.executeScript({
            target,
            world: 'MAIN',
            func: () => {
                if (window.LiveEdit) return false; // already running in this page
                let has = false;
                try {
                    const saved = JSON.parse(localStorage.getItem('liveedit:changes'));
                    if (Array.isArray(saved)) has = saved.some((c) => c && (c.page === '*' || c.page === location.pathname)); // older format
                    else if (saved && saved.pages) has = [location.pathname, 'All pages'].some((p) => Array.isArray(saved.pages[p]) && saved.pages[p].length > 0);
                } catch { /* nothing saved */ }
                if (has) window.__liveEditQuiet = true; // show the changes without opening the panel
                return has;
            },
        });
        if (!check || !check.result) return;
        await chrome.scripting.executeScript({ target, files: ['bridge.js'] });
        await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['live-edit.js'] });
    }).catch(() => { /* the page went away, or the extension isn't allowed on it */ });
    restoring.set(tabId, next);
    next.then(() => { if (restoring.get(tabId) === next) restoring.delete(tabId); });
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status !== 'loading' && info.status !== 'complete') return;
    // Chrome only shows the extension the address of tabs where LiveEdit was clicked (on this website).
    if (tab && /^(https?|file):/i.test(tab.url || '')) restoreSaved(tabId);
});

// ---------------------------------------------------------------- downloading images
// The extension can save images from any website (a web page itself often isn't allowed to).
// Files go to Downloads/LiveEdit images/<website>/, named by the browser so they get the right ending (.jpg, .png…).

const clean = (s) => String(s || '').replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 120);
const expected = new Map(); // image address -> folders it should be saved in (usually one)

function expect(url, folder) {
    expected.set(url, [...(expected.get(url) || []), folder]);
}

function take(url) {
    const queue = expected.get(url);
    if (!queue) return null;
    const folder = queue.shift();
    if (!queue.length) expected.delete(url);
    return folder;
}

async function saveImages(urls, sender) {
    let site = '';
    try { site = new URL(sender.origin || sender.url).hostname; } catch { /* not a normal website */ }
    const folder = 'LiveEdit images/' + (clean(site) || 'page');
    const list = urls.filter((u) => /^https?:\/\//i.test(u)).slice(0, 1000);
    let ok = 0;
    let next = 0;
    const worker = async () => {
        while (next < list.length) {
            const url = list[next++];
            expect(url, folder);
            try {
                await chrome.downloads.download({ url, conflictAction: 'uniquify', saveAs: false });
                ok++;
            } catch {
                take(url);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker)); // a few at a time
    return { ok, failed: urls.length - ok, folder };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'liveedit-download' || !Array.isArray(msg.urls) || !sender.tab) return;
    saveImages(msg.urls.map(String), sender).then(sendResponse, () => sendResponse({ ok: 0, failed: msg.urls.length, folder: '' }));
    return true; // answer later
});

// Put our downloads in the folder. Other downloads are left alone.
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    if (item.byExtensionId !== chrome.runtime.id) return;
    const folder = take(item.url) || 'LiveEdit images';
    const name = clean(String(item.filename || '').split(/[\\/]/).pop()) || 'image';
    suggest({ filename: folder + '/' + name, conflictAction: 'uniquify' });
});
