import {DEFAULT_PUBLIC_IMAGE} from './html.js';

function logo(sizes: string, widths: number[], className = '', lazy = false) {
  const srcset = widths.map(width => `/brand/freedom-workshop-${width}.webp ${width}w`).join(', ');
  return `<img${className ? ` class="${className}"` : ''} src="${DEFAULT_PUBLIC_IMAGE}" alt="自由工坊" width="1280" height="720" srcset="${srcset}" sizes="${sizes}"${lazy ? ' loading="lazy"' : ''}>`;
}

// Match the rendered widths in social-post.css, services.css, shops.css and highlightsCss.
const headerWidths = [160, 192, 320, 352];
export const publicLogo = {
  post: logo('(max-width: 480px) 96px, 112px', headerWidths),
  services: logo('(min-width: 700px) 114px, 100px', headerWidths, 'service-logo'),
  shop: logo('(max-width: 600px) 86px, 100px', headerWidths, 'shop-logo'),
  footer: logo('64px', [64, 128, 192], 'shop-logo', true),
  highlights: logo('min(220px, 70vw)', [220, 440, 660], 'hl-logo'),
};

export const visiblePhotosScript = '<link rel="stylesheet" href="/visible-photos.css"><script src="/visible-photos.js" defer></script>';

// Keep the real lazy src usable even if the observer script never arrives.
export function deferredPhoto(img: string) {
  return `<picture data-defer-photo>${img}</picture>`;
}
