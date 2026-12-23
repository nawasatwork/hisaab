/**
 * Runs in <head>, synchronously, before the first paint (see the Next 16
 * "preventing flash before hydration" guide). It resolves the saved
 * preference (light | dark | system) to a concrete data-theme on <html>, so
 * the page never flashes the wrong theme.
 *
 * Kept tiny and dependency-free: it's inlined into every HTML response.
 * Note for M8: a strict CSP will need a nonce for this inline script.
 */
export const THEME_STORAGE_KEY = "hisaab-theme";

export const themeScript = `(function(){try{var p=localStorage.getItem("${THEME_STORAGE_KEY}");var d=p==="light"||p==="dark"?p:(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.setAttribute("data-theme",d)}catch(e){}})()`;
