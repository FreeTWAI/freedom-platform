import { FREETWAI_STICKERS } from '../../../modules/member-communications/freetwai-stickers.js';
import { CHAT_STICKER_ATLAS } from '../../../modules/member-communications/stickers.js';

export const IMMUTABLE_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';
// Checked against the portal's Vite entryFileNames in static-cache-policy.test.ts.
export const FIXED_BUILD_FILES = ['journal', 'skill-social', 'storefront', 'storefront-gallery', 'storefront-variants']
  .map(name => `/assets/${name}.js`);
const REVALIDATE = 'public, no-cache';
const PUBLIC_IMAGE_PREFIXES = [
  '/brand/', '/art/versefolk-', '/art/rpg/', '/art/seasonal/', '/art/community-skills/', '/art/skills/', '/games/absurd-daily/',
];
const FAST_PATH_ASSET_EXTENSIONS = new Set(['js', 'css', 'woff', 'woff2', 'png', 'jpg', 'jpeg', 'webp', 'svg', 'ico']);
// Exact public catalog entries only. A hash-shaped URL elsewhere is not approval to cache it.
const HASHED_PUBLIC_STICKER_PATHS = new Set<string>([
  CHAT_STICKER_ATLAS,
  ...FREETWAI_STICKERS.flatMap(sticker => [sticker.image, sticker.thumbnail]),
].filter(path => /^\/art\/chat\/[^/]+\/[^/]+-[a-f0-9]{12}\.webp$/.test(path)));

export function isFastPathBuildAsset(pathname: string) {
  if (!pathname.startsWith('/assets/')) return false;
  const extensionAt = pathname.lastIndexOf('.');
  if (!FAST_PATH_ASSET_EXTENSIONS.has(pathname.slice(extensionAt + 1))) return false;
  const stem = pathname.slice('/assets/'.length, extensionAt);
  if (/[^A-Za-z0-9_-]/.test(stem)) return false;
  // Filename and hash share an alphabet, including '-'. The first separator
  // after a nonempty filename gives the longest possible hash. Scan once rather
  // than backtracking through overlapping filename/hash regex quantifiers.
  const separatorAt = stem.indexOf('-', 1);
  return separatorAt >= 1 && stem.length - separatorAt - 1 >= 8;
}

// Vite/Rolldown's default hash is eight base64url characters (including - and _).
// Only built asset types qualify. Fixed entry points must never be immutable.
export function isHashedBuildAsset(pathname: string) {
  // The fixed entry storefront-variants.js happens to end in eight base64url characters.
  if (FIXED_BUILD_FILES.includes(pathname)) return false;
  return /^\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|wasm|mp4|webm|mp3|ogg|wav)$/.test(pathname);
}

/** Call only for a successful, directly found GET/HEAD asset, never a shell fallback. */
export function isImmutablePublicAsset(pathname: string, contentType: string | null, rawPathname = pathname) {
  if (/text\/html/i.test(contentType ?? '')) return false;
  return isHashedBuildAsset(pathname)
    // Hono may decode pathname. Match sticker URLs exactly without changing build-asset rules.
    || (HASHED_PUBLIC_STICKER_PATHS.has(rawPathname)
      && (contentType ?? '').split(';', 1)[0].trim().toLowerCase() === 'image/webp');
}

/** Only called for a direct GET/HEAD hit with status 200, 206 or 304. */
export function publicAssetCacheControl(path: string, type: string | null, raw = path, host: 'node' | 'worker' = 'node') {
  if (isImmutablePublicAsset(path, type, raw)) return IMMUTABLE_ASSET_CACHE_CONTROL;
  if (path !== raw || /[%\\]/.test(raw) || raw.includes('//')) return;
  const mime = type?.split(';', 1)[0].trim().toLowerCase();
  if (path === '/manifest.webmanifest' && mime === 'application/manifest+json') return REVALIDATE;
  // Only public file locations and Vite's known fixed entries, never API paths.
  if (host === 'worker' && (FIXED_BUILD_FILES.includes(path)
    || /^\/(?:journal-assets\/|guild-tool\/v2\/|agent\/sdk\/v1\/)?[\w.-]+$/.test(path))) {
    if (path.endsWith('.css') && mime === 'text/css') return REVALIDATE;
    if (/\.m?js$/.test(path) && (mime === 'text/javascript' || mime === 'application/javascript')) return REVALIDATE;
  }
  if (path !== '/favicon.ico' && !PUBLIC_IMAGE_PREFIXES.some(prefix => path.startsWith(prefix))
    && !(path.startsWith('/journal-assets/') && /\.(?:png|webp)$/.test(path))) return;
  if ((mime === 'image/png' && path.endsWith('.png'))
    || (mime === 'image/jpeg' && /\.jpe?g$/.test(path))
    || (mime === 'image/webp' && path.endsWith('.webp'))
    || ((mime === 'image/x-icon' || mime === 'image/vnd.microsoft.icon') && path.endsWith('.ico'))) {
    return 'public, max-age=3600, stale-while-revalidate=86400';
  }
}
