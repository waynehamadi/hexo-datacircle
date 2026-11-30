// Tests of hexo-datacircle: node tests/run.mjs --site <a Hexo site with hexo-datacircle installed> [--live] [--server]
// Each build runs the site's own `hexo generate` in a copy of it, against a stand-in API on 127.0.0.1
// (or, with --live, api.datacircle.dev). --server runs `hexo server` on 127.0.0.1 too.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile, spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const site = path.resolve(argv[argv.indexOf('--site') + 1] ?? '');
if (!argv.includes('--site') || !fs.existsSync(path.join(site, 'node_modules/hexo-datacircle'))) {
  console.error('usage: node tests/run.mjs --site <hexo site with hexo-datacircle installed> [--live] [--server]');
  process.exit(2);
}
const hexoVersion = JSON.parse(fs.readFileSync(path.join(site, 'node_modules/hexo/package.json'))).version;
const pluginDir = fs.realpathSync(path.join(site, 'node_modules/hexo-datacircle'));
console.log(`Hexo ${hexoVersion}, hexo-datacircle from ${pluginDir}`);

let failed = 0;
function check(ok, what, extra = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || !extra ? '' : `\n     ${String(extra).slice(0, 600)}`}`);
  if (!ok) failed++;
}

// The stand-in API.

const state = {gen: 1, down: false, once429: new Set(), calls: []};
const page = (s) => `https://datacircle.dev/${s}`;
const plan = (provider, name, score, perThousand, extra = {}) => ({provider, plan: name, score, perThousand, page: page(`p/${provider.toLowerCase().replace(/\W+/g, '-')}`), ...extra});

function answer(url) {
  const u = new URL(url, 'http://x');
  const p = u.pathname.replace(/^\/v1/, '');
  if (p === '/apis') {
    return [200, [
      {api: 'Employee email', slug: 'email-finder', plans: 3, providers: 3, sheetPage: page('email-finder-api-pricing'), bestPage: page('best-email-finder-api'), best: {provider: 'GetProspect', plan: 'Growth 50k', score: 80 + state.gen, perThousand: 7.98}},
      {api: 'Employee phone', slug: 'phone-finder', plans: 2, providers: 2, sheetPage: page('phone-finder-api-pricing'), bestPage: null, best: null},
    ]];
  }
  let m = /^\/apis\/([^/]+)\/best$/.exec(p);
  if (m) {
    const limit = Number(u.searchParams.get('limit') ?? 10);
    if (!(limit >= 1 && limit <= 50)) return [400, {error: 'limit must be from 1 to 50'}];
    if (m[1] === 'email-finder') {
      const plans = [
        plan('GetProspect', 'Growth 50k', 80 + state.gen, 7.98, {rank: 1}),
        plan('Prospeo', 'Starter', 79.5, 0.0166, {rank: 2}),
        plan('Hunter', 'Free', null, 0, {rank: null}),
      ].slice(0, limit);
      return [200, {api: 'Employee email', slug: 'email-finder', sheetPage: page('email-finder-api-pricing'), bestPage: page('best-email-finder-api'), total: 3, plans}];
    }
    if (m[1] === 'phone-finder') {
      const plans = [
        plan('<img src=x onerror=alert(1)>', 'A & B "plan"', 70, 75, {rank: 1, page: 'javascript:alert(1)'}),
        plan('Lusha', 'Pro', 60, null, {rank: 2}),
      ].slice(0, limit);
      return [200, {api: 'Employee phone', slug: 'phone-finder', sheetPage: page('phone-finder-api-pricing'), bestPage: null, total: 2, plans}];
    }
    return [404, {error: `no API has the slug ${m[1]}`}];
  }
  if (p === '/plans') {
    const sort = u.searchParams.get('sort') ?? 'score';
    if (!['score', 'provider', 'price'].includes(sort)) return [400, {error: 'sort must be one of: score, provider, price'}];
    const api = u.searchParams.get('api');
    const query = u.searchParams.get('query') ?? '';
    const name = api ? 'Employee email' : 'Employee profile';
    const plans = [plan('Bright Data', `Found ${query || 'all'} ${sort}`, 41.2, 1.5, {rank: 324, api: name}), plan('Hunter', 'Free', null, 0, {rank: null, api: name})];
    return [200, {total: 2, offset: 0, ...(api ? {sheetPage: page('email-finder-api-pricing'), bestPage: page('best-email-finder-api')} : {}), plans}];
  }
  m = /^\/providers\/([^/]+)$/.exec(p);
  if (m) {
    if (m[1] !== 'bright-data') return [404, {error: `no provider has the slug ${m[1]}: find one by name at /v1/plans?query=<its name>, each plan's provider`}];
    return [200, {provider: 'Bright Data', slug: 'bright-data', website: 'https://brightdata.com', apis: [
      {api: 'Employee profile', slug: 'linkedin-profile', rank: 87, sheetPage: page('linkedin-profile-api-pricing'), bestPage: page('best-linkedin-profile-api'),
        plans: [plan('Bright Data', 'Scale', 38, 1.05), plan('Bright Data', 'Pay as you go', 41.2, 1.5), plan('Bright Data', 'Other', null, 2)]},
      {api: 'Web scraping', slug: 'web-scraping', rank: null, sheetPage: page('web-scraping-api-pricing'), bestPage: null, plans: [plan('Bright Data', 'Unlocker', null, 1.5)]},
    ]}];
  }
  return [404, {error: 'not found'}];
}

const server = http.createServer((req, res) => {
  state.calls.push(req.url);
  const p = req.url.split('?')[0];
  if (state.once429.has(p)) {
    state.once429.delete(p);
    res.writeHead(429, {'Content-Type': 'application/json', 'Retry-After': '1'});
    return res.end('{"error": "60 calls a minute"}');
  }
  if (state.down) {
    res.writeHead(503, {'Content-Type': 'text/plain'});
    return res.end('down');
  }
  const [status, body] = answer(req.url);
  res.writeHead(status, {'Content-Type': 'application/json'});
  res.end(JSON.stringify(body));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const STAND_IN = `http://127.0.0.1:${server.address().port}/v1`;

// A site of the test's own: the site's package.json and node_modules, a theme whose layouts call the helpers.

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hexo-dc-'));
let n = 0;

function makeSite({config = '', posts = {}, layouts = {}}) {
  const dir = path.join(tmp, `site${++n}`);
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(site, 'package.json'), path.join(dir, 'package.json'));
  fs.symlinkSync(path.join(site, 'node_modules'), path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, '_config.yml'), [
    'title: Test', 'url: http://example.com', 'theme: plain', 'source_dir: source', 'public_dir: public',
    'permalink: posts/:title/', 'external_link:', '  enable: false', config,
  ].join('\n') + '\n');
  const theme = path.join(dir, 'themes/plain/layout');
  fs.mkdirSync(theme, {recursive: true});
  const base = {
    'layout.ejs': '<!doctype html><html><body><%- body %></body></html>',
    'index.ejs': '<% page.posts.each(function (post) { %><%- post.content %><% }) %>',
    'post.ejs': '<main><%- page.content %></main>',
    'page.ejs': '<main><%- page.content %></main>',
    ...layouts,
  };
  for (const [name, body] of Object.entries(base)) fs.writeFileSync(path.join(theme, name), body);
  fs.mkdirSync(path.join(dir, 'source/_posts'), {recursive: true});
  for (const [name, body] of Object.entries(posts)) {
    const file = path.join(dir, 'source', name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, body);
  }
  return dir;
}

const hexoBin = path.join(site, 'node_modules/.bin/hexo');

function hexo(dir, ...args) {
  return new Promise((resolve) => {
    execFile(hexoBin, args, {cwd: dir, env: {...process.env, NO_COLOR: '1', FORCE_COLOR: '0'}, timeout: 180000},
      (err, stdout, stderr) => resolve({code: err ? (err.code ?? 1) : 0, out: stdout + stderr}));
  });
}

const read = (dir, file) => {
  const f = path.join(dir, 'public', file);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
};
const tablesIn = (html) => [...html.matchAll(/<table class="datacircle">[\s\S]*?<\/table>/g)].map((m) => m[0]);
const captions = (html) => tablesIn(html).map((t) => /<caption>([\s\S]*?)<\/caption>/.exec(t)[1].replace(/<[^>]+>/g, ''));
const rows = (t) => (t.match(/<tr>/g) ?? []).length - 1;
const post = (body) => `---\ntitle: T\ndate: 2026-12-01 08:00:00\n---\n${body}\n`;

const ALL_TAGS = post([
  '{% datacircle_best email-finder 2 %}',
  '{% datacircle_best "Employee phone" limit:5 %}',
  '{% datacircle_plans api:email-finder sort:price limit:5 %}',
  '{% datacircle_plans query:"bright data" %}',
  '{% datacircle_provider Bright Data %}',
  '{% datacircle_apis %}',
].join('\n\n'));

const CONFIG = (api, extra = '') => `datacircle:\n  api: ${api}\n  apis: true\n  best:\n    - email-finder\n    - api: Employee phone\n      limit: 2\n  plans:\n    cheapest:\n      api: email-finder\n      sort: price\n  providers:\n    - Bright Data\n${extra}`;

const GTM_LAYOUT = [
  '<%- datacircle_best("email-finder", 2) %>',
  '<%- datacircle_best("Employee phone", {limit: 1}) %>',
  '<%- datacircle_plans("cheapest") %>',
  '<%- datacircle_provider("bright-data") %>',
  '<%- datacircle_apis() %>',
  '<% const top = datacircle_data().best["email-finder"].plans[0]; %><p id="top"><%= top.provider %> <%= top.score %> <%= datacircle_per_thousand(top.perThousand) %></p>',
].join('\n');

// Units: options and tag words.

const register = require(path.join(pluginDir, 'lib/register.js'));
const tables = require(path.join(pluginDir, 'lib/tables.js'));
const throwsWith = (fn, words) => { try { fn(); return false; } catch (e) { return e.message.includes(words); } };

check(throwsWith(() => register.options({colour: 1}), 'unknown option "colour"'), 'an unknown option is refused, naming it');
check(throwsWith(() => register.options({on_error: 'skip'}), 'on_error is throw or warn'), 'on_error takes throw or warn');
check(throwsWith(() => register.options({plans: {a: {sorted: 'price'}}}), 'plans.a has "sorted"'), 'a search with an unknown key is refused');
check(JSON.stringify(register.tagArgs('t', ['email-finder', 'limit:3'], ['api', 'limit'], ['api', 'limit'])) === '{"limit":"3","api":"email-finder"}', 'tag words: key:value and in order');
check(throwsWith(() => register.tagArgs('datacircle_best', ['Employee', 'phone', '3'], ['api', 'limit'], ['api', 'limit']), 'put a name with spaces in quotes'), 'tag words: too many say to quote a name');
check(tables.perThousand(7.98) === '$7.98' && tables.perThousand(0.0166) === '$0.0166' && tables.perThousand(0) === '$0' && tables.perThousand(null) === '–', 'prices of 1,000');

if (!flag('--live')) {
  // 1. Every tag and helper, each call once a build.
  {
    const dir = makeSite({config: CONFIG(STAND_IN), posts: {'_posts/gtm.md': ALL_TAGS, 'gtm/index.md': '---\ntitle: G\nlayout: gtm\n---\nx\n'}, layouts: {'gtm.ejs': GTM_LAYOUT}});
    state.calls = [];
    const r = await hexo(dir, 'generate');
    check(r.code === 0, 'hexo generate builds a site with every tag and helper', r.out);
    const html = read(dir, 'gtm/index.html');
    const p = read(dir, 'posts/gtm/index.html');
    const cp = captions(p);
    check(cp.length === 6, 'the post has six tables', cp.join(' | '));
    check(cp[0] === 'The best Employee email APIs. Scores and prices from Datacircle.' && rows(tablesIn(p)[0]) === 2, 'datacircle_best by slug, with a limit');
    check(cp[1] === 'The best Employee phone APIs. Scores and prices from Datacircle.' && rows(tablesIn(p)[1]) === 2, 'datacircle_best by name in quotes');
    check(cp[2] === 'Employee email API plans, cheapest first. Scores and prices from Datacircle.' && p.includes('Found all price'), 'datacircle_plans with api and sort');
    check(cp[3] === 'API plans, best first. Scores and prices from Datacircle.' && p.includes('Found bright data score') && /<th>API<\/th>/.test(tablesIn(p)[3]), 'datacircle_plans with a query in quotes shows each plan\'s API');
    check(cp[4] === 'Bright Data on every API it sells. Ranks and scores from Datacircle.' && tablesIn(p)[4].includes('Pay as you go') && rows(tablesIn(p)[4]) === 2, 'datacircle_provider by name: each API\'s best plan');
    check(cp[5] === 'Every GTM API and its best plan. Scores and prices from Datacircle.' && rows(tablesIn(p)[5]) === 2, 'datacircle_apis');
    check(tablesIn(p)[0].includes('href="https://datacircle.dev/best-email-finder-api">Datacircle</a>'), 'a table\'s caption links its page on datacircle.dev');
    check(p.includes('&lt;img src=x onerror=alert(1)&gt;') && !p.includes('<img src=x') && !p.includes('javascript:') && p.includes('A &amp; B &quot;plan&quot;'), 'names are escaped, a link that is not http(s) is dropped');
    const ch = captions(html);
    check(ch.length === 5 && rows(tablesIn(html)[0]) === 2 && rows(tablesIn(html)[1]) === 1, 'the theme\'s helpers draw five tables, a limit cutting what loaded', ch.join(' | '));
    check(/<p id="top">GetProspect 81 \$7\.98<\/p>/.test(html), 'datacircle_data and datacircle_per_thousand in a layout', html.slice(-400));
    const counts = {};
    for (const c of state.calls) counts[c] = (counts[c] ?? 0) + 1;
    check(Object.values(counts).every((v) => v === 1), 'each address is called once a build', JSON.stringify(counts));

    // 2. A second build without hexo clean draws fresh tables.
    state.gen = 2; // each hexo generate is its own process: nothing is kept between builds
    const r2 = await hexo(dir, 'generate');
    check(r2.code === 0 && read(dir, 'posts/gtm/index.html').includes('<td>82</td>') && read(dir, 'gtm/index.html').includes('GetProspect 82'), 'a second hexo generate, with no hexo clean, draws fresh tables', r2.out);
    state.gen = 1;
  }

  // 3. A 429 is waited for.
  {
    const dir = makeSite({config: `datacircle:\n  api: ${STAND_IN}\n`, posts: {'_posts/a.md': post('{% datacircle_provider bright-data %}')}});
    state.once429.add('/v1/providers/bright-data');
    const t0 = Date.now();
    const r = await hexo(dir, 'generate');
    check(r.code === 0 && captions(read(dir, 'posts/a/index.html')).length === 1 && Date.now() - t0 >= 1000, 'after a 429 it waits Retry-After and calls again', r.out);
  }

  // 4. The API down: the build stops, or with on_error: warn goes on with a link.
  {
    state.down = true;
    const dir = makeSite({config: `datacircle:\n  api: ${STAND_IN}\n  best: [email-finder]\n`, posts: {'_posts/a.md': post('{% datacircle_best email-finder %}')}, layouts: {'index.ejs': '<%- datacircle_best("email-finder") %>'}});
    const r = await hexo(dir, 'generate');
    check(r.code !== 0 && r.out.includes('answered 503'), 'with the API down the build stops, saying why', r.out);
    const dir2 = makeSite({config: `datacircle:\n  api: ${STAND_IN}\n  on_error: warn\n  best: [email-finder]\n`, posts: {'_posts/a.md': post('{% datacircle_best email-finder %}\n\n{% datacircle_apis %}')}, layouts: {'index.ejs': '<%- datacircle_best("email-finder") %>'}});
    const r2 = await hexo(dir2, 'generate');
    const p = read(dir2, 'posts/a/index.html');
    check(r2.code === 0 && r2.out.includes('The page shows no table for') && (p.match(/See the scores and prices on/g) ?? []).length === 2 && read(dir2, 'index.html').includes('See the scores and prices on'),
      'with on_error: warn the build goes on, each table a link to datacircle.dev, with a warning', r2.out);
    state.down = false;
  }

  // 5. Mistakes stop the build with words that say what to do.
  const mistakes = [
    ['an unknown API in a tag', {posts: {'_posts/a.md': post('{% datacircle_best nope-finder %}')}}, 'no API has the slug or name "nope-finder"'],
    ['an unknown provider in a tag', {posts: {'_posts/a.md': post('{% datacircle_provider Nope Inc %}')}}, 'no provider has the slug nope-inc'],
    ['a sort the API refuses', {posts: {'_posts/a.md': post('{% datacircle_plans sort:cheap %}')}}, 'sort must be one of: score, provider, price'],
    ['an unknown option', {config: 'datacircle:\n  colour: red\n', posts: {'_posts/a.md': post('x')}}, 'unknown option "colour"'],
  ];
  for (const [what, spec, words] of mistakes) {
    const dir = makeSite({config: spec.config ?? `datacircle:\n  api: ${STAND_IN}\n`, posts: spec.posts, layouts: spec.layouts});
    const r = await hexo(dir, 'generate');
    const stopped = r.code !== 0 || !fs.existsSync(path.join(dir, 'public/index.html'));
    check(stopped && r.out.includes(words), `${what}: the build stops, saying so`, r.out);
  }
  // A layout's error is Hexo's to handle: it logs it and writes that page empty, as for any layout.
  {
    const dir = makeSite({config: `datacircle:\n  api: ${STAND_IN}\n`, layouts: {'index.ejs': '<%- datacircle_best("email-finder") %>'}, posts: {'_posts/a.md': post('x')}});
    const r = await hexo(dir, 'generate');
    check(/ERROR/.test(r.out) && r.out.includes('Add it to best under datacircle in _config.yml') && read(dir, 'index.html') === '',
      'a helper whose data _config.yml does not load: Hexo logs an error saying what to add, the page empty', r.out);
  }
} else {
  // On live: the README's tags and helpers, against api.datacircle.dev.
  const dir = makeSite({config: CONFIG('https://api.datacircle.dev/v1'), posts: {'_posts/gtm.md': ALL_TAGS, 'gtm/index.md': '---\ntitle: G\nlayout: gtm\n---\nx\n'}, layouts: {'gtm.ejs': GTM_LAYOUT}});
  const r = await hexo(dir, 'generate');
  check(r.code === 0, 'hexo generate on live', r.out);
  const p = read(dir, 'posts/gtm/index.html');
  const html = read(dir, 'gtm/index.html');
  const t = tablesIn(p);
  check(t.length === 6 && rows(t[0]) === 2 && rows(t[1]) >= 1 && rows(t[2]) === 5 && rows(t[3]) >= 1 && rows(t[4]) >= 1 && rows(t[5]) > 100, 'on live: six tables in the post', captions(p).join(' | '));
  check(tablesIn(html).length === 5 && /<p id="top">\S.* \d+(\.\d+)? \$[\d.,]+<\/p>/.test(html), 'on live: the theme\'s five tables and its line', html.slice(-300));
  check(t[0].includes('https://datacircle.dev/best-email-finder-api'), 'on live: a caption links its best page');
}

if (flag('--server')) {
  const dir = makeSite({config: CONFIG(flag('--live') ? 'https://api.datacircle.dev/v1' : STAND_IN), posts: {'_posts/gtm.md': ALL_TAGS, 'gtm/index.md': '---\ntitle: G\nlayout: gtm\n---\nx\n'}, layouts: {'gtm.ejs': GTM_LAYOUT}});
  const port = 40000 + Math.floor(Math.random() * 20000);
  const child = spawn(hexoBin, ['server', '-i', '127.0.0.1', '-p', String(port)], {cwd: dir, env: {...process.env, NO_COLOR: '1'}});
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 120 && !log.includes('Hexo is running'); i++) await new Promise((r) => setTimeout(r, 500));
  const get = async (p) => (await fetch(`http://127.0.0.1:${port}${p}`)).text();
  check(log.includes(`127.0.0.1:${port}`), 'hexo server listens on 127.0.0.1 alone', log.slice(-300));
  const p = await get('/posts/gtm/');
  const g = await get('/gtm/');
  check(tablesIn(p).length === 6 && tablesIn(g).length === 5, 'hexo server serves the post\'s six tables and the theme\'s five', log.slice(-500));
  // An edit of the post: hexo server renders it again with its tables.
  fs.appendFileSync(path.join(dir, 'source/_posts/gtm.md'), '\nEdited.\n\n{% datacircle_best email-finder 1 %}\n');
  let p2 = '';
  for (let i = 0; i < 40 && !p2.includes('Edited.'); i++) { await new Promise((r) => setTimeout(r, 500)); p2 = await get('/posts/gtm/'); }
  check(p2.includes('Edited.') && tablesIn(p2).length === 7, 'hexo server renders an edited post again, with its tables', log.slice(-500));
  child.kill('SIGINT');
  await new Promise((r) => child.on('exit', r));
}

server.close();
fs.rmSync(tmp, {recursive: true, force: true});
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
