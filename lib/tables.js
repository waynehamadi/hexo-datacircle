'use strict';

// The HTML of each table. Each caption links the page on datacircle.dev its data comes from (CC BY 4.0).

const HOME = 'https://datacircle.dev';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'})[c]);
}

// A link only to an http(s) address; else the text alone.
function link(href, text) {
  return /^https?:\/\//i.test(String(href ?? '')) ? `<a href="${esc(href)}">${esc(text)}</a>` : esc(text);
}

// The price of 1,000 results: "$7.98", "$0.0166", "$0", or "–" when unknown.
function perThousand(n) {
  if (n === null || n === undefined) return '–';
  if (n === 0) return '$0';
  const digits = n < 0.1 ? 4 : 2;
  return `$${n.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits})}`;
}

const dash = (v) => (v === null || v === undefined ? '–' : esc(v));

function table(caption, heads, rows) {
  return [
    '<table class="datacircle">',
    `<caption>${caption}</caption>`,
    `<thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`,
    '<tbody>',
    ...rows.map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`),
    '</tbody>',
    '</table>',
  ].join('\n');
}

function planTable(plans, caption, source, showApi = false) {
  return table(
    `${esc(caption)} Scores and prices from ${link(source, 'Datacircle')}.`,
    ['Rank', ...(showApi ? ['API'] : []), 'Provider', 'Plan', 'Score', '$ per 1,000'],
    plans.map((p) => [
      dash(p.rank), ...(showApi ? [esc(p.api)] : []), link(p.page, p.provider), esc(p.plan), dash(p.score), perThousand(p.perThousand),
    ]),
  );
}

// One API's best plans, from GET /apis/{slug}/best.
function bestTable(best, limit) {
  const plans = limit ? best.plans.slice(0, Number(limit)) : best.plans;
  return planTable(plans, `The best ${best.api} APIs.`, best.bestPage ?? best.sheetPage ?? HOME);
}

const ORDER = {score: 'best first', price: 'cheapest first', provider: 'by provider'};

// The plans one search found, from GET /plans.
function plansTable(found) {
  const order = ORDER[found.search.sort ?? 'score'] ?? 'best first';
  const one = found.search.api && found.plans[0]?.api;
  return planTable(
    found.plans,
    one ? `${one} API plans, ${order}.` : `API plans, ${order}.`,
    (found.search.api && found.sheetPage) || HOME,
    !found.search.api,
  );
}

// One provider on every API it sells, from GET /providers/{slug}.
function providerTable(p) {
  return table(
    `${esc(p.provider)} on every API it sells. Ranks and scores from ${link(HOME, 'Datacircle')}.`,
    ['API', 'Rank', 'Best plan', 'Score', '$ per 1,000'],
    p.apis.map((a) => [
      link(a.bestPage ?? a.sheetPage, a.api),
      dash(a.rank),
      a.best ? link(a.best.page, a.best.plan) : '–',
      a.best ? dash(a.best.score) : '–',
      a.best ? perThousand(a.best.perThousand) : '–',
    ]),
  );
}

// Every API and its best plan, from GET /apis.
function apisTable(apis) {
  return table(
    `Every GTM API and its best plan. Scores and prices from ${link(HOME, 'Datacircle')}.`,
    ['API', 'Plans', 'Providers', 'Best plan', 'Score', '$ per 1,000'],
    apis.map((a) => [
      link(a.sheetPage, a.api),
      dash(a.plans),
      dash(a.providers),
      a.best ? link(a.bestPage ?? a.sheetPage, `${a.best.provider} ${a.best.plan}`) : '–',
      a.best ? dash(a.best.score) : '–',
      a.best ? perThousand(a.best.perThousand) : '–',
    ]),
  );
}

// What a table shows when its call failed under on_error: warn.
function unavailable() {
  return `<p class="datacircle">See the scores and prices on ${link(HOME, 'Datacircle')}.</p>`;
}

module.exports = {esc, perThousand, bestTable, plansTable, providerTable, apisTable, unavailable};
