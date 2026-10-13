function trailingSlash(value) {
  return value.endsWith('/') ? value : `${value}/`;
}

function basePath(value) {
  const withLeadingSlash = value.startsWith('/') ? value : `/${value}`;
  return trailingSlash(withLeadingSlash);
}

export const siteBasePath = basePath(import.meta.env.VITE_SITE_BASE || '/');

const apiBaseUrl = new URL(
  import.meta.env.VITE_API_BASE_URL || `${siteBasePath}api/`,
  window.location.origin,
);

const eventImagesBaseUrl = new URL(
  import.meta.env.VITE_EVENT_IMAGES_BASE_URL || `${siteBasePath}eventimages/`,
  window.location.origin,
);

export function sitePath(path = '') {
  return `${siteBasePath}${String(path).replace(/^\/+/, '')}`;
}

export function apiUrl(endpoint) {
  return new URL(String(endpoint).replace(/^\/+/, ''), apiBaseUrl);
}

export function eventImageUrl(value) {
  if (!value) return value;

  const url = new URL(value, window.location.origin);
  if (url.origin === window.location.origin && url.pathname.startsWith('/eventimages/')) {
    return new URL(url.pathname.slice('/eventimages/'.length), eventImagesBaseUrl).toString();
  }

  return value;
}
