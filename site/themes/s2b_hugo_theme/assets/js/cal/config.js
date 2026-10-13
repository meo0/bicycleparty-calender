const SITE_TITLE = "Bicycle Party";

const SITE_BASE_PATH = {{ .Site.Params.deployment.basePath | jsonify | safeJS }};
const API_BASE_URL = new URL(
  {{ .Site.Params.deployment.apiBaseURL | jsonify | safeJS }},
  window.location.origin
);
const EVENT_IMAGES_BASE_URL = new URL(
  {{ .Site.Params.deployment.eventImagesBaseURL | jsonify | safeJS }},
  window.location.origin
);

const API_EVENTS_URL = new URL('events.php', API_BASE_URL);
const API_ICS_URL = new URL('ical.php', API_BASE_URL);
const API_MANAGE_URL = new URL('manage_event.php', API_BASE_URL);
const API_RETRIEVE_URL = new URL('retrieve_event.php', API_BASE_URL);
const API_DELETE_URL = new URL('delete_event.php', API_BASE_URL);

const API_HEADERS = {
  'Accept': 'application/json'
};

function sitePath(path = '') {
  return SITE_BASE_PATH + String(path).replace(/^\/+/, '');
}

function siteUrl(path = '') {
  return new URL(sitePath(path), window.location.origin).toString();
}

function eventImageUrl(value) {
  if (!value) return value;
  const url = new URL(value, window.location.origin);
  const imageMarker = 'eventimages/';
  const markerIndex = url.pathname.indexOf(imageMarker);
  if (url.origin === window.location.origin && markerIndex >= 0) {
    return new URL(
      url.pathname.slice(markerIndex + imageMarker.length),
      EVENT_IMAGES_BASE_URL
    ).toString();
  }
  return value;
}

const AREA = Object.freeze({
    'P' : 'つくば中心部',
    'V' : '筑波北部',
    'W' : '筑波西部',
    'E' : '筑波東部',
    'C' : '筑波南部',
});

const AUDIENCE = Object.freeze({
    'G' : '一般',
    'F' : '家族向け',
    'A' : '大人限定 (20歳以上)',
});

const AUDIENCE_DESCRIPTION = Object.freeze({
    'G' : '一般 — 大人向けですが子供も歓迎',
    'F' : '家族向け — 大人は子供を連れて参加',
    'A' : '大人限定 (20歳以上) — 大人のみ',
});

const RIDE_LENGTH = Object.freeze({
    '--'   : '--',
    '0-3'  : '0-5 km',
    '3-8'  : '5-13 km',
    '8-15' : '13-25 km',
    '15+'  : '25 km以上',
});

const DEFAULT_TIME = '17:00:00';
const DEFAULT_AREA = 'P';
const DEFAULT_AUDIENCE = 'G';
const DEFAULT_RIDE_LENGTH = '--';

// total number of days to fetch, inclusive of start and end dates;
// minimum of 1, maximum set by server
const DEFAULT_DAYS_TO_FETCH = 10;

