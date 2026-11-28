# Public SEO rendering

The editable HTML files remain at the repository root. `scripts/prepare-public-pages.cjs`
copies the 18 public templates into the Functions deployment bundle before deployment
and before `npm test`. Never edit generated `functions/public-pages/` files.

Firebase Hosting serves exact static files before rewrites. These 18 template files
are therefore excluded from the Hosting upload and their exact public routes are
rewritten to `publicPage`. Authentication, dashboards, maintenance, registration,
early-access codes, wallet operations, Firestore rules and Storage rules remain on
their existing routes and implementations. Unknown paths still use the existing 404.

## Behavior

- Public articles/services render their actual published content into the same HTML
  elements used by the current browser scripts. No alternate bot-only page exists.
- Only published records and selected public fields are rendered. Draft revisions,
  private user records and contact details are not serialized into a bootstrap object.
- Settings are checked on every request. HTML is not shared/CDN cached, so a prior
  open/published response is not reused after closing the platform or unpublishing.
- Closed modes return an unfilled, noindex, pending-access template with HTTP 503 and
  Retry-After. The existing auth guard still allows admins and early-access accounts
  according to the unchanged access policy. Browser read errors cannot fail open
  over a known server-side closed mode.
- Database failures return a visible retryable 503, never a false 404. Missing and
  unpublished articles/services return a real 404 with noindex.
- All document reads on one page share an eight-second deadline; an unresponsive
  backend cannot leave the HTTP request waiting indefinitely.
- Public www routes and index.html permanently redirect to https://piklance.com,
  retaining IDs and query parameters. Authentication/private routes are deliberately
  not redirected. Canonicals omit tracking parameters but retain the content ID.
- Descriptions, Open Graph and article structured data are escaped. Supported article
  body formatting retains headings/paragraphs/bullets and supports safe HTTP(S) links,
  both plain URLs and `[label](url)`. The same parser is bundled for server/browser.
- The blog index sends the latest nine published cards and featured article in the
  initial HTML. Existing client cursor pagination, categories and search are retained.
  Failed client hydration leaves the initial cards readable. Older pages are still
  available through client pagination and all published URLs remain in the sitemap.
- Article covers are actual images with `alt`, reserved dimensions and the existing
  image-loading behavior. Optional `seoTitle`, `seoDescription` and `coverAlt` fields
  fall back to the existing title/excerpt. Old clients do not clear saved SEO fields.
- Up to three related links are selected from the latest twelve published metadata
  records, prioritizing category/tag matches. No bodies/private records are queried;
  an optional recommendation failure does not take the article offline.

## Checks

Run `npm test` in `functions`, all scripts from the Repository safety workflow, and
`node scripts/prepare-public-pages.cjs`. For a local browser preview run
`node scripts/preview-public-pages.cjs`. The preview uses anonymous read-only
Firestore REST requests, not Admin credentials; it supports no database writes.
It is for reading the existing public content, not for submitting orders or forms.

## Deployment and rollback

Deploy Functions + Hosting together for the first release. `pinTag: true` pins the
publicPage revision to the Hosting release so subsequent Hosting rollback restores
the matching renderer. Preparation hooks keep the templates in sync with the UI.
Do not manually publish Hosting with these templates omitted unless publicPage is
deployed/pinned in that release. A complete revert of this commit restores static
Hosting, without deleting data or migrating any schema.

After deployment, verify root, article, service, invalid IDs, www redirect and sign-in,
and run a Google live inspection including its rendered screenshot and HTML. Local
tests cannot establish Google's production rendering or guarantee indexing/ranking.
The public routes use Cloud Functions for HTML; monitor latency/read costs and
errors. Blog/article metadata queries are bounded (9 + 1 and 12 records respectively),
with an aggregate blog count; financial/admin collections are never queried here.

No database migration, URL change, permission change or indexing request is required.
