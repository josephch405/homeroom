// Minimal geometric north-star / hub emblem favicon for HQ.
// Designed to stay razor-sharp at 16x16 browser tab size without cluttered letterforms.

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#141929"/>
      <stop offset="100%" stop-color="#080A0F"/>
    </linearGradient>
    <linearGradient id="star" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="100%" stop-color="#8B8FF5"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="16" fill="url(#bg)"/>
  <path d="M32 10C33.6 24.4 39.6 30.4 54 32C39.6 33.6 33.6 39.6 32 54C30.4 39.6 24.4 33.6 10 32C24.4 30.4 30.4 24.4 32 10Z" fill="url(#star)"/>
  <circle cx="32" cy="32" r="4.5" fill="#0B0E17"/>
</svg>`;

export const FAVICON_DATA_URI = `data:image/svg+xml,${encodeURIComponent(FAVICON_SVG.replace(/\s+/g, " ").trim())}`;

export const FAVICON_LINK_TAG = `<link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">`;
