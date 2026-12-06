#!/usr/bin/env node
/**
 * Monthly Google Search Console report for obedienceart.com.
 *
 *   node scripts/search-report.mjs             # last 28 days of data, compared with the 28 days before
 *   node scripts/search-report.mjs --days 90   # any window length
 *
 * Writes Markdown to stdout and to search-report.md. Read-only: it never changes the site or Search Console.
 * It flags "striking distance" queries (average position 8-20), which CLAUDE.md says to improve first.
 *
 * Needs (never hard-code them):
 *   GSC_SERVICE_ACCOUNT_JSON  the JSON key of a Google Cloud service account that was added to the
 *                             Search Console property as a "Restricted" user (read-only)
 *   GSC_SITE                  optional, default "sc-domain:obedienceart.com" (a Domain property)
 */
import { createSign } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const raw = (process.env.GSC_SERVICE_ACCOUNT_JSON ?? '').replace(/^﻿/, '').trim();
if (!raw) {
  console.error('Missing GSC_SERVICE_ACCOUNT_JSON. See the header of this file.');
  process.exit(1);
}
const key = JSON.parse(raw);
const site = (process.env.GSC_SITE || 'sc-domain:obedienceart.com').trim();

// 1. Swap a signed JWT for a short-lived, read-only access token (no Google SDK needed).
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
  iss: key.client_email,
  scope: 'https://www.googleapis.com/auth/webmasters.readonly',
  aud: 'https://oauth2.googleapis.com/token',
  iat: now,
  exp: now + 600,
})}`;
const jwt = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url')}`;
const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
});
const token = (await tokenRes.json()).access_token;
if (!token) {
  console.error('Google sign-in failed:', tokenRes.status, '(check the JSON key in GSC_SERVICE_ACCOUNT_JSON)');
  process.exit(1);
}

// 2. Date windows. Search Console data lags 2-3 days, so the window ends 3 days ago.
const i = process.argv.indexOf('--days');
const days = i > -1 ? Number(process.argv[i + 1]) : 28;
const DAY = 86_400_000;
const day = (d) => d.toISOString().slice(0, 10);
const end = new Date(Date.now() - 3 * DAY);
const start = new Date(end - (days - 1) * DAY);
const prevEnd = new Date(start - DAY);
const prevStart = new Date(prevEnd - (days - 1) * DAY);

async function query(from, to, dimensions = [], rowLimit = 25) {
  const res = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ startDate: day(from), endDate: day(to), dimensions, rowLimit, type: 'web' }),
  });
  const json = await res.json();
  if (!res.ok) {
    console.error('Search Console API error:', res.status, JSON.stringify(json.error ?? json));
    console.error('Is the service account added to the property, and is GSC_SITE right?');
    process.exit(1);
  }
  return json.rows ?? [];
}

const [total] = await query(start, end);
const [prev] = await query(prevStart, prevEnd);
// The API returns rows in no useful order, so sort by impressions (most searched first).
const byImpressions = (rows) => rows.sort((x, y) => y.impressions - x.impressions || y.clicks - x.clicks);
const queries = byImpressions(await query(start, end, ['query'], 250));
const pages = byImpressions(await query(start, end, ['page'], 250)).slice(0, 25);

// 3. Markdown.
const n = (x) => Math.round(x ?? 0).toLocaleString('en-GB');
const pct = (x) => `${((x ?? 0) * 100).toFixed(1)}%`;
const pos = (x) => (x ? x.toFixed(1) : '-');
const change = (a, b) => (!b ? (a ? 'new' : '0%') : `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%`);
const t = total ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
const p = prev ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
const table = (rows, label, fmt = (k) => k) =>
  rows.length
    ? `| ${label} | Clicks | Impressions | CTR | Avg position |\n|---|---:|---:|---:|---:|\n` +
      rows.map((r) => `| ${fmt(r.keys[0])} | ${n(r.clicks)} | ${n(r.impressions)} | ${pct(r.ctr)} | ${pos(r.position)} |`).join('\n')
    : '_No data yet._';
// Keep a visible marker on http:// rows so a duplicate http/https home page stands out.
const shortUrl = (u) => (u.startsWith('http://') ? 'http:// ' : '') + (u.replace(/^https?:\/\/obedienceart\.com/, '') || '/');
const striking = queries.filter((r) => r.position >= 8 && r.position <= 20).sort((a, b) => b.impressions - a.impressions).slice(0, 15);

const md = `## Search: ${day(start)} to ${day(end)} (${days} days)

| | This period | Previous ${days} days | Change |
|---|---:|---:|---:|
| Clicks | ${n(t.clicks)} | ${n(p.clicks)} | ${change(t.clicks, p.clicks)} |
| Impressions | ${n(t.impressions)} | ${n(p.impressions)} | ${change(t.impressions, p.impressions)} |
| CTR | ${pct(t.ctr)} | ${pct(p.ctr)} | |
| Avg position | ${pos(t.position)} | ${pos(p.position)} | |

### Improve first: queries at position 8-20
${table(striking, 'Query')}

### Top queries
${table(queries.slice(0, 25), 'Query')}

### Top pages
${table(pages, 'Page', shortUrl)}

_Source: Google Search Console API (web search, property ${site}). Data lags 2-3 days; small numbers swing a lot._
`;

await writeFile('search-report.md', md);
console.log(md);
