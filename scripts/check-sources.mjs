// Checks every official link and writes suggestions for the admin to review.
// It never changes what users see: only docs/data/suggestions.json and source-state.json are written.
// Run with: npm run check:sources   (the scheduled GitHub Action runs it weekly)
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const DIR = process.env.DATA_DIR ?? new URL('../data/', import.meta.url).pathname;
const read = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(`${DIR}/${f}`, 'utf8'));
  } catch {
    return fallback;
  }
};
const data = read('regions.json');
const state = read('source-state.json', {});
let suggestions = read('suggestions.json', []);
const now = new Date().toISOString();

const normalize = (u) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}${x.search}`.toLowerCase();
  } catch {
    return u;
  }
};

function pageText(html) {
  const main = html.match(/<main[\s\S]*?<\/main>/i)?.[0] ?? html;
  return main
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function get(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ReadyShelfLinkCheck/1.0)', Accept: 'text/html,*/*', 'Accept-Language': 'en' },
    });
    return { status: res.status, finalUrl: res.url, body: res.ok ? await res.text() : '' };
  } catch (e) {
    return { status: 0, finalUrl: url, body: '', error: String(e.cause?.code ?? e.name ?? e) };
  } finally {
    clearTimeout(timer);
  }
}

function suggest(type, code, fields) {
  const id = `${type}:${code}`;
  const old = suggestions.find((s) => s.id === id);
  // A dismissed suggestion stays dismissed until the facts change.
  if (old?.status === 'dismissed' && old.fingerprint === fields.fingerprint) return;
  suggestions = suggestions.filter((s) => s.id !== id);
  suggestions.push({ id, type, code, status: 'open', detectedAt: old?.fingerprint === fields.fingerprint ? old.detectedAt : now, ...fields });
}
const clear = (type, code) => {
  suggestions = suggestions.filter((s) => !(s.id === `${type}:${code}` && s.status === 'open'));
};

// A link the admin confirmed by hand (with a screenshot) is not flagged as unreachable for 90 days.
const MANUAL_DAYS = 90;
const checkedByHand = (c) => !!c.manualCheck && Date.now() - Date.parse(c.manualCheck) < MANUAL_DAYS * 86400000;
const targets = data.countries.map((c) => ({ code: c.code, name: c.name, url: c.url, key: c.code, watchContent: false, manual: checkedByHand(c) }));
for (const [code, list] of Object.entries(data.checklists)) {
  const existing = targets.find((t) => t.code === code && normalize(t.url) === normalize(list.sourceUrl));
  if (existing) existing.watchContent = true;
  else targets.push({ code, name: `${code} checklist source`, url: list.sourceUrl, key: `${code}#source`, watchContent: true });
}

let ok = 0;
for (const t of targets) {
  const prev = state[t.key] ?? {};
  const r = await get(t.url);
  const entry = { url: t.url, checkedAt: now, status: r.status, finalUrl: r.finalUrl, fails: 0, hash: prev.url === t.url ? prev.hash : undefined };

  if (r.status >= 200 && r.status < 300) {
    ok++;
    clear('unreachable', t.key);
    if (normalize(r.finalUrl) !== normalize(t.url)) {
      suggest('redirect', t.key, { name: t.name, currentUrl: t.url, suggestedUrl: r.finalUrl, fingerprint: r.finalUrl, detail: 'The link now redirects. Consider pointing straight at the new address.' });
    } else clear('redirect', t.key);
    if (t.watchContent) {
      const hash = createHash('sha256').update(pageText(r.body)).digest('hex').slice(0, 16);
      if (entry.hash && entry.hash !== hash) {
        suggest('content-changed', t.key, { name: t.name, currentUrl: t.url, fingerprint: hash, detail: 'The official page text changed since the last check. Review the checklist against it.' });
      }
      entry.hash = hash;
    }
  } else {
    entry.fails = (prev.url === t.url ? prev.fails ?? 0 : 0) + 1;
    // One failure can be a blip; two checks in a row is worth a look.
    if (t.manual) clear('unreachable', t.key);
    else if (entry.fails >= 2) {
      const why = r.status ? `HTTP ${r.status}` : r.error;
      suggest('unreachable', t.key, { name: t.name, currentUrl: t.url, fingerprint: String(why), detail: `The link failed ${entry.fails} checks in a row (${why}). Some sites block automated checks, so open it yourself before changing anything.` });
    }
  }
  state[t.key] = entry;
  console.log(`${String(r.status || r.error).padEnd(12)} ${t.key.padEnd(10)} ${t.url}`);
}
for (const key of Object.keys(state)) if (!targets.some((t) => t.key === key)) delete state[key];
suggestions = suggestions.filter((s) => targets.some((t) => t.key === s.code));

fs.writeFileSync(`${DIR}/source-state.json`, JSON.stringify(state, null, 2) + '\n');
fs.writeFileSync(`${DIR}/suggestions.json`, JSON.stringify(suggestions, null, 2) + '\n');
console.log(`\n${ok}/${targets.length} links reachable, ${suggestions.filter((s) => s.status === 'open').length} open suggestions.`);
