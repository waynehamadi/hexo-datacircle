'use strict';

// Calls to Datacircle's open API, which needs no key.
// Each answer is kept 10 minutes, so a build calls each address once
// and hexo server calls it again at most every 10 minutes.

const {name: NAME, version: VERSION} = require('../package.json');

const API = 'https://api.datacircle.dev/v1';
const KEEP_MS = 10 * 60 * 1000;
const AT_ONCE = 4;

// A call the API refused (a 4xx) is the site's mistake and always stops the build.
// A call that failed (no answer, a 5xx, a 429 after three waits) is soft: on_error: warn builds on without it.
class SoftError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const kept = new Map();
let running = 0;
const waiting = [];

async function slot(fn) {
  if (running >= AT_ONCE) await new Promise((resolve) => waiting.push(resolve));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function fetchJson(url) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': `${NAME}/${VERSION}`}});
    } catch (e) {
      if (attempt < 3) { await sleep(2000 * attempt); continue; }
      throw new SoftError(`${NAME}: GET ${url} failed: ${e.cause?.message ?? e.message}`);
    }
    if (res.status === 429 && attempt < 4) {
      const wait = Number(res.headers.get('retry-after'));
      await sleep(1000 * Math.min(Number.isFinite(wait) && wait > 0 ? wait : 5, 65));
      continue;
    }
    if (res.status >= 500 && attempt < 3) { await sleep(2000 * attempt); continue; }
    const body = await res.text();
    let json;
    try { json = JSON.parse(body); } catch { json = undefined; }
    if (res.ok && json !== undefined) return json;
    const words = json?.error ?? body.slice(0, 200);
    const Err = res.status >= 400 && res.status < 500 && res.status !== 429 ? Error : SoftError;
    throw new Err(`${NAME}: GET ${url} answered ${res.status}: ${words}`);
  }
}

// GET base + path, from what was kept when it is under 10 minutes old.
function call(base, path) {
  const url = base + path;
  const hit = kept.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.answer;
  const answer = slot(() => fetchJson(url));
  kept.set(url, {at: Date.now(), answer});
  answer.catch(() => kept.delete(url));
  return answer;
}

function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// An API's slug from its slug or its name, in any case, as /apis gives them.
async function apiSlug(base, api) {
  const list = await call(base, '/apis');
  const want = String(api).trim().toLowerCase();
  const hit = list.find((a) => a.slug.toLowerCase() === want || a.api.toLowerCase() === want);
  if (!hit) throw new Error(`${NAME}: no API has the slug or name "${api}". Its slugs: ${list.map((a) => a.slug).join(', ')}.`);
  return hit.slug;
}

async function best(base, api, limit) {
  const slug = await apiSlug(base, api);
  const q = limit === undefined ? '' : `?${new URLSearchParams({limit: String(limit)})}`;
  return call(base, `/apis/${encodeURIComponent(slug)}/best${q}`);
}

const SEARCH_KEYS = ['api', 'query', 'sort', 'limit', 'offset'];

async function plans(base, search) {
  const q = new URLSearchParams();
  for (const key of SEARCH_KEYS) {
    const v = search[key];
    if (v !== undefined && v !== null && v !== '') q.set(key, String(v));
  }
  const found = await call(base, `/plans${String(q) ? `?${q}` : ''}`);
  return {...found, search: {...search}};
}

// A provider's answer holds each of its plans on each API: each API keeps its count and its best plan.
async function provider(base, name) {
  const found = await call(base, `/providers/${encodeURIComponent(slugify(name))}`);
  return {...found, apis: found.apis.map(({plans: list, ...a}) => {
    const top = list.reduce((b, p) => (b === null || (p.score != null && (b.score == null || p.score > b.score)) ? p : b), null);
    return {...a, plans: list.length, best: top};
  })};
}

module.exports = {API, NAME, SEARCH_KEYS, SoftError, call, slugify, apiSlug, best, plans, provider, _kept: kept};
