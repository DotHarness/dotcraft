import { errors } from './errors.js';

const WEB_STORE_HOSTS = new Set(['chrome.google.com', 'chromewebstore.google.com', 'microsoftedge.microsoft.com']);
const LISTED_PROTOCOLS = new Set(['http:', 'https:', 'file:']);
const RESTRICTED_PROTOCOLS = new Set([
  'chrome:', 'chrome-untrusted:', 'chrome-search:', 'chrome-extension:', 'edge:', 'devtools:', 'view-source:'
]);

export function tabUrl(tab) {
  return tab.url || tab.pendingUrl || '';
}

function parsedUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function isRestrictedUrl(value) {
  const url = parsedUrl(value);
  if (!url) return false;
  if (RESTRICTED_PROTOCOLS.has(url.protocol)) return true;
  return WEB_STORE_HOSTS.has(url.hostname) && (url.hostname !== 'chrome.google.com' || url.pathname.startsWith('/webstore'));
}

export function isListedUrl(value) {
  const url = parsedUrl(value);
  return Boolean(url && LISTED_PROTOCOLS.has(url.protocol) && !isRestrictedUrl(url.href));
}

export function isChromiumErrorPage(value) {
  return /^chrome-error:\/\//i.test(value);
}

export function navigationUrl(input) {
  const trimmed = String(input ?? '').trim();
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed)) throw errors.invalidArgument(`Invalid browser URL: ${input}`);
  if (trimmed === 'about:blank') return trimmed;
  const local = /^(localhost|127\.0\.0\.1|\[?::1\]?)(:\d+)?(\/|$)/i.test(trimmed);
  const withScheme = local
    ? `http://${trimmed}`
    : /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = parsedUrl(withScheme);
  if (!url) throw errors.invalidArgument(`Invalid browser URL: ${input}`);
  if (!LISTED_PROTOCOLS.has(url.protocol)) throw errors.navigationFailed(`Blocked browser scheme: ${url.protocol}`);
  if (isRestrictedUrl(url.href)) throw errors.navigationFailed('Extensions cannot control this page.');
  return url.toString();
}
