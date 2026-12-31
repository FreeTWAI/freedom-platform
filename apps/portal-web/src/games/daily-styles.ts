/// <reference types="vite/client" />
import href from './daily.css?url';

// Vite remembers a failed CSS import. Own the link so Retry can request it again.
export let dailyStylesReady = false;
let sheet: Promise<boolean> | undefined;
let cancelPending: (() => void) | undefined;
let attempt = 0;
export function prepareDailyStyles() {
    return sheet ??= new Promise<boolean>(resolve => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        // A browser can coalesce requests for the same URL while the first is stalled.
        link.href = attempt ? `${href}?retry=${attempt}` : href;
        link.onload = () => { cancelPending = undefined; dailyStylesReady = true; resolve(true); };
        link.onerror = cancelPending = () => {
            link.onload = link.onerror = null;
            cancelPending = undefined;
            link.remove();
            resolve(false);
        };
        document.head.append(link);
    });
}

export async function loadDailyStyles(retry: boolean) {
    if (retry && cancelPending) {
        cancelPending();
        sheet = undefined;
        attempt++;
    }
    const request = prepareDailyStyles();
    if (!await request) {
        if (sheet === request) sheet = undefined;
        throw new Error('Daily styles unavailable');
    }
}
