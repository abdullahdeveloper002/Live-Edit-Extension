// LiveEdit extension: clicking the toolbar button (or pressing Alt+Shift+E)
// opens LiveEdit on the current tab, and clicking again closes it.

async function run(tab) {
    if (!tab || tab.id == null) return;
    const target = { tabId: tab.id };
    try {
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
