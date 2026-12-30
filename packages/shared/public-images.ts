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

export const visiblePhotosScript = '<script src="/visible-photos.js" defer></script>';

// With scripting disabled (or an unknown media feature) the browser uses the real
// img immediately. The empty SVG has no intrinsic ratio, so the img dimensions win.
export function deferredPhoto(img: string) {
  return `<picture data-defer-photo><source media="(scripting: enabled)" srcset="data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'/%3E">${img}</picture>`;
}
