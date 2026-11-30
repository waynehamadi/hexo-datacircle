# Datacircle for Hexo

Find the best GTM APIs. We benchmark all the GTM APIs and we put the results on our website. See them on [datacircle.dev](https://datacircle.dev).

This Hexo plugin puts our results in your posts, pages and theme as tables. It loads them from our open API at https://api.datacircle.dev/v1 when Hexo generates or serves your site. You need no key and no account.

| Tag, for posts and pages | Helper, for a theme's layouts | Call |
| --- | --- | --- |
| `{% datacircle_best %}` | `datacircle_best()` | `GET /apis/{slug}/best` |
| `{% datacircle_plans %}` | `datacircle_plans()` | `GET /plans` |
| `{% datacircle_provider %}` | `datacircle_provider()` | `GET /providers/{slug}` |
| `{% datacircle_apis %}` | `datacircle_apis()` | `GET /apis` |

## Install

You need Hexo 7 or 8.

```bash
npm install hexo-datacircle
```

Hexo loads the plugin by itself. The tags need nothing more.

## Tags

In any post or page:

```markdown
{% datacircle_best email-finder 5 %}

{% datacircle_best "Employee phone" limit:3 %}

{% datacircle_plans api:email-finder sort:price limit:10 %}

{% datacircle_plans query:"bright data" %}

{% datacircle_provider Bright Data %}

{% datacircle_apis %}
```

- **datacircle_best** shows one API's plans, best first, by our score out of 100. Give the API's slug, like `email-finder`, or its name in quotes, like `"Employee email"`. Then give how many plans to show, from 1 to 50. Leave it out and you get 10.
- **datacircle_plans** shows the plans a search finds. It takes `api:` (a slug or a name), `query:` (words from the provider name or the plan name), `sort:` (`score`, `provider` or `price`), `limit:` (1 to 50) and `offset:`. Put words with spaces in quotes.
- **datacircle_provider** shows one provider's rank and best plan on each API it sells. Give its slug, like `bright-data`, or its name, like `Bright Data`.
- **datacircle_apis** shows every API on our sheet, with the best plan for each.

Each table has the class `datacircle`. The caption links the source page on datacircle.dev. The data is under CC BY 4.0. Keep the link.

## Helpers

A theme's layouts can show the same tables. List the data they show under `datacircle` in `_config.yml`:

```yaml
datacircle:
  apis: true
  best:
    - email-finder
    - api: Employee phone
      limit: 5
  plans:
    cheapest:
      api: email-finder
      sort: price
      limit: 10
  providers:
    - bright-data
```

- **apis**: every API with its best plan. `false` by default.
- **best**: the APIs whose best plans to load. Give each API's slug or name. Give `{api, limit}` to load from 1 to 50 plans. Leave `limit` out and you get 10.
- **plans**: your searches, each with a name. A search takes `api`, `query`, `sort`, `limit` and `offset`, as the tag does.
- **providers**: the providers to load, each by slug or name.
- **on_error**: `throw` (the default) or `warn`. See [Errors](#errors).

Then, in an EJS layout or widget:

```ejs
<%- datacircle_best('email-finder', 5) %>
<%- datacircle_plans('cheapest') %>
<%- datacircle_provider('bright-data') %>
<%- datacircle_apis() %>
```

In a Nunjucks layout, write `{{ datacircle_best('email-finder', 5) }}`.

To write your own HTML, use the data:

```ejs
<% const top = datacircle_data().best['email-finder'].plans[0]; %>
<p>
  <a href="<%= top.page %>"><%= top.provider %> <%= top.plan %></a> scores <%= top.score %>/100,
  at <%= datacircle_per_thousand(top.perThousand) %> for 1,000 emails.
</p>
```

- `datacircle_data()` gives `apis`, `best` (by slug), `plans` (by name), `providers` (by slug) and `loadedAt`, the time of the calls.
- Each plan comes with `provider`, `plan`, `rank`, `score` and `perThousand`, the price of 1,000 results in dollars. The `page` field links the plan's page on datacircle.dev. The [spec](https://api.datacircle.dev/v1/openapi.json) lists every field.
- `datacircle_per_thousand(n)` writes a price, like `$7.98`.

A helper whose data `_config.yml` doesn't load throws an error that says what to add. Hexo logs it, as it logs any error in a layout, and writes that page empty.

## Fresh data

The plugin calls the API each time you run `hexo generate`, with no `hexo clean` needed: each post or page with a tag renders again. `hexo server` calls each address again at most every 10 minutes. To update the tables on your site, generate it again, like once a day in your CI.

## Errors

A call the API refuses stops the build with the API's own words, like `sort must be one of: score, provider, price`. An unknown API or provider stops the build too.

When the API doesn't answer, the build stops. With `on_error: warn` under `datacircle`, the build goes on, and each table without data shows a link to datacircle.dev.

The API takes 60 calls a minute from one address. The plugin makes each call once a build, at most 4 at a time. After a 429, it waits and calls again.

## Links

- Website: https://datacircle.dev
- API: https://api.datacircle.dev/v1
- Spec: https://api.datacircle.dev/v1/openapi.json

MIT License.
