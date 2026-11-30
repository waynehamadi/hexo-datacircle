'use strict';

// Registers the plugin's tags, helpers and filter on a Hexo instance.

const api = require('./api');
const tables = require('./tables');

const {NAME, SoftError, SEARCH_KEYS, slugify} = api;
const KNOWN = ['apis', 'best', 'plans', 'providers', 'on_error', 'api'];

// A post or page that holds one of the tags.
const USES_TAGS = /\{%-?\s*datacircle_(apis|best|plans|provider)\b/;

function fail(message) {
  throw new Error(`${NAME}: ${message}`);
}

// The datacircle section of _config.yml, checked.
function options(config) {
  const o = {...(config ?? {})};
  for (const key of Object.keys(o)) {
    if (!KNOWN.includes(key)) fail(`unknown option "${key}" under datacircle in _config.yml. The options are: ${KNOWN.join(', ')}.`);
  }
  o.api = String(o.api ?? api.API).replace(/\/+$/, '');
  o.apis = o.apis ?? false;
  if (typeof o.apis !== 'boolean') fail('apis must be true or false.');

  o.best = (o.best ?? []).map((b) => {
    const entry = typeof b === 'string' ? {api: b} : b;
    if (!entry || typeof entry.api !== 'string' || !entry.api) {
      fail(`each entry of best is an API's slug or name, or {api, limit}: ${JSON.stringify(b)}.`);
    }
    return entry;
  });

  o.plans = o.plans ?? {};
  if (typeof o.plans !== 'object' || Array.isArray(o.plans)) {
    fail('plans names each search, as cheapest: {api: email-finder, sort: price}.');
  }
  for (const [name, search] of Object.entries(o.plans)) {
    for (const key of Object.keys(search ?? {})) {
      if (!SEARCH_KEYS.includes(key)) fail(`plans.${name} has "${key}". A search takes ${SEARCH_KEYS.join(', ')}.`);
    }
  }

  o.providers = o.providers ?? [];
  if (!Array.isArray(o.providers) || o.providers.some((p) => typeof p !== 'string' || !slugify(p))) {
    fail('providers is a list of providers\' slugs or names, as [bright-data].');
  }

  o.on_error = o.on_error ?? 'throw';
  if (!['throw', 'warn'].includes(o.on_error)) fail('on_error is throw or warn.');
  return o;
}

// A tag's words: "key:value" for the keys it takes, the rest in order.
function tagArgs(tag, args, keys, order) {
  const out = {};
  const rest = [];
  for (const a of args) {
    const m = /^([a-z]+):([\s\S]*)$/.exec(a);
    if (m && keys.includes(m[1])) out[m[1]] = m[2];
    else rest.push(a);
  }
  for (const key of order) {
    if (rest.length && out[key] === undefined) out[key] = rest.shift();
  }
  if (rest.length) {
    fail(`{% ${tag} %} does not take "${rest.join(' ')}". It takes ${keys.map((k) => `${k}:...`).join(', ')}; put a name with spaces in quotes.`);
  }
  return out;
}

module.exports = function register(hexo) {
  hexo.config.datacircle = hexo.config.datacircle ?? {};
  const settings = () => options(hexo.config.datacircle);

  // A soft failure is null under on_error: warn, with a warning; else it stops the build.
  async function soft(what, fn) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof SoftError) || settings().on_error !== 'warn') throw e;
      hexo.log.warn(`${e.message}. The page shows no table for ${what}.`);
      return null;
    }
  }

  // What _config.yml asks for, loaded before each generate for the helpers.
  let loaded = null;

  async function load(o) {
    const data = {loadedAt: new Date().toISOString(), best: {}, plans: {}, providers: {}};
    if (o.apis) data.apis = await soft('every API', () => api.call(o.api, '/apis'));
    await Promise.all([
      ...o.best.map(async ({api: name, limit}) => {
        const found = await soft(`the API ${name}`, () => api.best(o.api, name, limit));
        data.best[found ? found.slug : slugify(name)] = found;
      }),
      ...Object.entries(o.plans).map(async ([name, search]) => {
        data.plans[name] = await soft(`the search ${name}`, () => api.plans(o.api, search ?? {}));
      }),
      ...o.providers.map(async (name) => {
        data.providers[slugify(name)] = await soft(`the provider ${name}`, () => api.provider(o.api, name));
      }),
    ]);
    return data;
  }

  hexo.extend.filter.register('before_generate', async function () {
    const o = settings();
    // Hexo keeps a post's HTML between builds: each post or page with a tag renders again, with fresh tables.
    for (const model of ['Post', 'Page']) {
      for (const doc of hexo.model(model).toArray()) {
        if (doc.content != null && USES_TAGS.test(doc._content ?? '')) {
          doc.content = undefined;
          await doc.save();
        }
      }
    }
    loaded = await load(o);
  }, 5);

  // Tags, for posts and pages: each calls the API as Hexo renders it.

  hexo.extend.tag.register('datacircle_apis', async function (args) {
    tagArgs('datacircle_apis', args, [], []);
    const o = settings();
    const apis = await soft('every API', () => api.call(o.api, '/apis'));
    return apis ? tables.apisTable(apis) : tables.unavailable();
  }, {async: true});

  hexo.extend.tag.register('datacircle_best', async function (args) {
    const {api: name, limit} = tagArgs('datacircle_best', args, ['api', 'limit'], ['api', 'limit']);
    if (!name) fail('{% datacircle_best %} takes an API\'s slug or name, as {% datacircle_best email-finder 5 %}.');
    const o = settings();
    const found = await soft(`the API ${name}`, () => api.best(o.api, name, limit));
    return found ? tables.bestTable(found) : tables.unavailable();
  }, {async: true});

  hexo.extend.tag.register('datacircle_plans', async function (args) {
    const search = tagArgs('datacircle_plans', args, SEARCH_KEYS, ['api']);
    const o = settings();
    const found = await soft('a search', () => api.plans(o.api, search));
    return found ? tables.plansTable(found) : tables.unavailable();
  }, {async: true});

  hexo.extend.tag.register('datacircle_provider', async function (args) {
    const name = args.join(' ').trim();
    if (!name) fail('{% datacircle_provider %} takes a provider\'s slug or name, as {% datacircle_provider bright-data %}.');
    const o = settings();
    const found = await soft(`the provider ${name}`, () => api.provider(o.api, name));
    return found ? tables.providerTable(found) : tables.unavailable();
  }, {async: true});

  // Helpers, for a theme's layouts: each reads what _config.yml loaded.

  function data() {
    if (!loaded) fail('its data loads when Hexo generates or serves the site.');
    return loaded;
  }

  function findBest(name) {
    const {best} = data();
    const want = String(name ?? '').trim().toLowerCase();
    const slug = Object.keys(best).find((s) => s === want || s === slugify(want) || best[s]?.api.toLowerCase() === want);
    if (slug === undefined) fail(`no data for the API "${name}". Add it to best under datacircle in _config.yml: best: [${name}].`);
    return best[slug];
  }

  function findPlans(name) {
    const {plans} = data();
    if (!(name in plans)) {
      const names = Object.keys(plans);
      fail(`no search named "${name}" in plans under datacircle in _config.yml` + (names.length ? ` (it names ${names.join(', ')}).` : '.'));
    }
    return plans[name];
  }

  function findProvider(name) {
    const {providers} = data();
    const slug = slugify(name ?? '');
    if (!(slug in providers)) fail(`no data for the provider "${name}". Add it to providers under datacircle in _config.yml: providers: [${slug}].`);
    return providers[slug];
  }

  function findApis() {
    const {apis} = data();
    if (apis === undefined) fail('every API loads only with apis: true under datacircle in _config.yml.');
    return apis;
  }

  hexo.extend.helper.register('datacircle_data', () => data());
  hexo.extend.helper.register('datacircle_per_thousand', (n) => tables.perThousand(n));

  hexo.extend.helper.register('datacircle_apis', () => {
    const apis = findApis();
    return apis ? tables.apisTable(apis) : tables.unavailable();
  });

  hexo.extend.helper.register('datacircle_best', (name, limit) => {
    const found = findBest(name);
    const n = typeof limit === 'object' && limit !== null ? limit.limit : limit;
    return found ? tables.bestTable(found, n) : tables.unavailable();
  });

  hexo.extend.helper.register('datacircle_plans', (name) => {
    const found = findPlans(name);
    return found ? tables.plansTable(found) : tables.unavailable();
  });

  hexo.extend.helper.register('datacircle_provider', (name) => {
    const found = findProvider(name);
    return found ? tables.providerTable(found) : tables.unavailable();
  });
};

module.exports.options = options;
module.exports.tagArgs = tagArgs;
