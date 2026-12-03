// Auto job updater — runs on GitHub Actions (see .github/workflows/update-jobs.yml)
// Reads the official recruitment websites + Google News, and writes jobs-auto.json
// that index.html shows in the "Upcoming Jobs" tab. No npm packages needed (Node 18+).
//
// Run locally:  node scripts/scrape.mjs

import https from "node:https";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "jobs-auto.json");

// ---------------- Official websites to watch ----------------
const SOURCES = [
  { board: "WB", org: "WBPSC", url: "https://psc.wb.gov.in/whats_new.jsp" },
  { board: "WB", org: "WBPSC", url: "https://psc.wb.gov.in/advertisement.jsp" },
  { board: "WB", org: "WBPSC", url: "https://psc.wb.gov.in/" },
  { board: "WB", org: "WBPRB", url: "https://prb.wb.gov.in/" },
  { board: "WB", org: "WBSSC", url: "https://www.westbengalssc.com/" },
  { board: "WB", org: "WBHRB", url: "https://www.wbhrb.in/" },
  { board: "WB", org: "Calcutta HC", url: "https://www.calcuttahighcourt.gov.in/" },
  { board: "SSC", org: "SSC", url: "https://ssc.gov.in/" }
];

// ---------------- Google News searches (covers JS-only & geo-blocked sites too) ----------------
const YEAR = new Date().getFullYear();
const WB_RE = /west bengal|\bwb\b|wbpsc|wbssc|wbp\b|wbprb|wbhrb|kolkata|bengal|calcutta|wbcs|high court/i;
const SSC_RE = /\bssc\b|staff selection/i;
const NEWS_FEEDS = [
  { board: "WB", tag: "WBPSC", q: `WBPSC notification ${YEAR}`, must: WB_RE },
  { board: "WB", tag: "WBSSC", q: `WBSSC recruitment notification ${YEAR}`, must: WB_RE },
  { board: "WB", tag: "WB Police", q: `WB Police OR WBPRB recruitment ${YEAR}`, must: WB_RE },
  { board: "WB", tag: "Calcutta HC", q: `Calcutta High Court recruitment ${YEAR}`, must: WB_RE },
  { board: "WB", tag: "West Bengal", q: `West Bengal government job notification ${YEAR}`, must: WB_RE },
  { board: "SSC", tag: "SSC", q: `SSC notification ${YEAR} apply online`, must: SSC_RE },
  { board: "SSC", tag: "SSC", q: `Staff Selection Commission recruitment ${YEAR}`, must: SSC_RE }
];

const NOTICE_WORDS = /recruit|advertisement|advt|notification|vacanc|notice|examination|exam\b|result|answer key|admit|e-?call|call letter|interview|counsel+ing|merit|panel|selection|post of|posts of|apply|application|walk-?in/i;
const SKIP_WORDS = /^(home|about|contact|faq|login|sign in|register|click here|download|view all|more|read more|archive|sitemap|help|rti|tender)s?$|^(login|log in|sign in)\b/i;
const JOB_WORDS = /recruit|vacanc|notification|apply|admit|result|exam|post|bharti|job|form|answer key|merit|interview|calendar/i;

const KEEP_DAYS = 120;
const MAX_PER_ORG = 400;
const NEWS_MAX_AGE_DAYS = 45;
const DAY = 86400000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------- HTTP helper (follows redirects, tolerates broken gov SSL chains) ----------------
function get(url, { insecure = false, redirects = 5, timeout = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https") ? https : http;
    const req = lib.get(url, {
      timeout,
      rejectUnauthorized: !insecure,
      ...(insecure ? { secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT } : {}),
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-IN,en;q=0.9"
      }
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).href, { insecure, redirects: redirects - 1, timeout }));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error("HTTP " + res.statusCode));
      }
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

async function fetchText(url, retries = 1) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await get(url);
    } catch (e) {
      if (/certificate|self.signed|unable to verify|SSL|CERT|EPROTO|renegotiation/i.test(e.message)) {
        try {
          return await get(url, { insecure: true });
        } catch (sslErr) {
          if (attempt === retries) throw sslErr;
        }
      } else if (attempt === retries) {
        throw e;
      }
      await sleep(1500);
    }
  }
}

// ---------------- HTML helpers ----------------
const decode = s => s
  .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
  .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const clean = s => decode(s.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

function extractLinks(html, base) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const href = (attrs.match(/href\s*=\s*"([^"]*)"/i) || attrs.match(/href\s*=\s*'([^']*)'/i) || [])[1];
    if (!href || /^(javascript:|#|mailto:|tel:)/i.test(href.trim())) continue;
    let text = clean(m[2]);
    const title = (attrs.match(/title\s*=\s*"([^"]*)"/i) || [])[1];
    if (text.length < 15 && title) text = decode(title).trim();
    let link;
    try { link = new URL(href.trim().replace(/ /g, "%20"), base).href; } catch { continue; }
    out.push({ text, link });
  }
  return out;
}

function categorise(t) {
  if (/answer key/i.test(t)) return "answer-key";
  if (/admit|e-?call|call letter|hall ticket/i.test(t)) return "admit-card";
  if (/result|merit|panel|waiting list|recommend|selected/i.test(t)) return "result";
  if (/interview|personality test|counsel+ing|verification/i.test(t)) return "interview";
  if (/syllabus|scheme of exam/i.test(t)) return "syllabus";
  if (/important announcement|corrigendum|addendum|rescheduling|postpone|edit window|edit option/i.test(t)) return "notice";
  if (/advertisement|advt|recruit|vacanc|notification for|post of|posts of|apply|application|walk-?in/i.test(t)) return "recruitment";
  return "notice";
}

function findDate(text, link) {
  const ok = (y, m, d) => {
    const dt = new Date(Date.UTC(+y, +m - 1, +d));
    return dt.getUTCMonth() === +m - 1 && +y >= 2015 && dt.getTime() <= Date.now() + 2 * DAY ? dt.toISOString().slice(0, 10) : null;
  };
  let m = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/);
  if (m) { const r = ok(m[3], m[2], m[1]); if (r) return r; }
  const file = decodeURIComponent(link.split(/[?#]/)[0].split("/").pop() + " " + (link.split("?")[1] || ""));
  m = file.match(/(?:^|\D)(20\d{2})(\d{2})(\d{2})(?:\d{4,6})?(?:\D|$)/);
  if (m) { const r = ok(m[1], m[2], m[3]); if (r) return r; }
  m = file.match(/(?:^|\D)(\d{2})(\d{2})(20\d{2})\d{4,6}(?:\D|$)/);
  if (m) { const r = ok(m[3], m[2], m[1]); if (r) return r; }
  return null;
}

// ---------------- Collect ----------------
async function scrapeSources() {
  const items = [], report = [];
  for (const src of SOURCES) {
    try {
      const html = await fetchText(src.url);
      const links = extractLinks(html, src.url)
        .filter(l => l.text.length >= 20 && l.text.length <= 350 && !SKIP_WORDS.test(l.text) && NOTICE_WORDS.test(l.text));
      links.forEach(l => items.push({ board: src.board, org: src.org, title: l.text, link: l.link, category: categorise(l.text), published: findDate(l.text, l.link) }));
      report.push(`✔ ${src.org.padEnd(12)} ${String(links.length).padStart(3)} notices  ${src.url}`);
    } catch (e) {
      report.push(`✖ ${src.org.padEnd(12)} failed (${e.message})  ${src.url}`);
    }
  }
  return { items, report };
}

async function scrapeNews(prevNews = []) {
  const all = [];
  for (const f of NEWS_FEEDS) {
    await sleep(2000);
    try {
      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(f.q)}&hl=en-IN&gl=IN&ceid=IN:en`;
      let xml;
      try { xml = await fetchText(url, 0); }
      catch (e) { if (!/429/.test(e.message)) throw e; await sleep(15000); xml = await fetchText(url, 0); }
      for (const it of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
        const tag = n => { const m = it.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)<\\/${n}>`)); return m ? decode(m[1].replace(/<!\[CDATA\[|\]\]>/g, "")).trim() : ""; };
        let title = tag("title"), source = tag("source");
        const parts = title.split(" - ");
        if (parts.length > 1) { const last = parts.pop(); source = source || last; title = parts.join(" - "); }
        const time = Date.parse(tag("pubDate")) || 0;
        const link = tag("link") || tag("guid");
        if (f.must && !f.must.test(`${title} ${source}`)) continue;
        all.push({ board: f.board, tag: f.tag, title: title.trim(), link, source, time });
      }
    } catch (e) {
      console.log(`✖ news "${f.q}" failed (${e.message})`);
    }
  }
  const seen = new Set(), cutoff = Date.now() - NEWS_MAX_AGE_DAYS * DAY;
  return [...all, ...prevNews]
    .filter(i => i.title && /^https?:\/\//.test(i.link) && i.time > cutoff && JOB_WORDS.test(i.title))
    .filter(i => { const k = i.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.time - a.time)
    .slice(0, 50);
}

// ---------------- Merge with previous run (keeps "first seen" dates) ----------------
const sortKey = i => i.firstSeen === "baseline" ? "" : String(i.firstSeen || "");
function merge(prev, fresh, now) {
  const key = i => (i.org + "|" + i.title.toLowerCase().replace(/[^a-z0-9]/g, "")).slice(0, 200);
  const map = new Map((prev || []).map(i => [key(i), i]));
  const freshKeys = new Set();
  for (const i of fresh) {
    const k = key(i);
    if (freshKeys.has(k)) continue;
    freshKeys.add(k);
    const old = map.get(k);
    map.set(k, { ...i, firstSeen: old?.firstSeen || now, lastSeen: now });
  }
  const isFirstRun = !prev || prev.length === 0;
  const active = [...map.values()]
    .filter(i => Date.parse(i.lastSeen) > Date.now() - KEEP_DAYS * DAY)
    .map(i => isFirstRun ? { ...i, firstSeen: "baseline" } : i);

  // Keep the most recently seen notices per org so MAX_PER_ORG doesn't drop older active notices
  active.sort((a, b) => String(b.lastSeen || "").localeCompare(String(a.lastSeen || "")));
  const perOrg = {};
  const trimmed = active.filter(i => (perOrg[i.org] = (perOrg[i.org] || 0) + 1) <= MAX_PER_ORG);

  return trimmed.sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
}

// ---------------- Main ----------------
const now = new Date().toISOString();
let prev = {};
if (fs.existsSync(OUT)) {
  try {
    prev = JSON.parse(fs.readFileSync(OUT, "utf8"));
  } catch (e) {
    console.error(`✖ Failed to parse existing ${OUT}: ${e.message}`);
    process.exit(1);
  }
}

const { items, report } = await scrapeSources();
report.forEach(r => console.log(r));
const news = await scrapeNews(prev.news || []);
console.log(`✔ news: ${news.length} items`);

const notices = items.length ? merge(prev.notices, items, now) : (prev.notices || []);
const out = {
  updatedAt: now,
  notices,
  news: news.length ? news : (prev.news || []),
  sources: report
};

const before = JSON.stringify({ n: prev.notices, w: prev.news });
const after = JSON.stringify({ n: out.notices, w: out.news });
if (before === after && prev.updatedAt) {
  console.log("No changes.");
} else {
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  const newCount = notices.filter(i => i.firstSeen === now).length;
  console.log(`Saved ${OUT} — ${notices.length} notices (${newCount} new), ${out.news.length} news.`);
}