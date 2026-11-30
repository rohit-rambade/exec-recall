#!/usr/bin/env node
/**
 * Exec Recall builder
 * Reads content/<tech>/*.md and writes the website into public/:
 *   public/site-data.js                 all notes, used by the app (search, rendering)
 *   public/index.html                   home page
 *   public/<tech>/index.html            technology overview
 *   public/<tech>/<topic>/index.html    one pre-rendered page per topic (SEO friendly)
 *   public/credits/index.html, public/404.html, public/sitemap.xml, public/robots.txt
 *
 *   node build.js          build once
 *   node build.js --watch  rebuild whenever content/ or template.html changes
 *
 * Folder rules
 *   content/_site.json          { title, url, repo, branch, author, seoTitle, description, heading, headingAccent, tagline }
 *   content/<tech>/_meta.json   optional: { title, description, icon, color, position, order: [...], credits: [...] }
 *   content/<tech>/*.md         one topic per file (files starting with "_" are ignored)
 *
 * Topic order (first match wins)
 *   1. front matter  "order: 3"
 *   2. position in _meta.json "order" list (matched by title or file name, case/punctuation-insensitive)
 *   3. numeric file prefix  "03-linq.md"
 *   4. alphabetical
 */
const fs = require("fs");
const path = require("path");
const { marked } = require("./public/assets/vendor/marked.min.js");

const ROOT = __dirname;
const CONTENT = path.join(ROOT, "content");
const PUBLIC = path.join(ROOT, "public");
const TEMPLATE = path.join(ROOT, "template.html");
const MANIFEST = path.join(PUBLIC, ".generated.json");

const norm = (s) => String(s).toLowerCase().replace(/\.md$/, "").replace(/[^a-z0-9#+]/g, "");
const slugify = (s) =>
  String(s).toLowerCase().replace(/^\d+[-_. ]+/, "").replace(/\.md$/, "")
    .replace(/[#]/g, "sharp").replace(/\+/g, "plus")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "topic";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function parseFrontMatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fm: {}, body: text };
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^\s*([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (kv) fm[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim();
  }
  return { fm, body: text.slice(m[0].length) };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { if (fs.existsSync(file)) console.warn(`! Could not parse ${file}: ${e.message}`); return {}; }
}

/* First real paragraph of a topic, as plain text, for the meta description. */
function describe(md, fallback) {
  const body = md.replace(/```[\s\S]*?```/g, "").split(/\r?\n\s*\r?\n/);
  for (const block of body) {
    const b = block.trim();
    if (!b || /^(#|\||>|-|\*|\d+\.|<|!\[)/.test(b)) continue;
    const text = b.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[`*_~]/g, "").replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim();
    if (text.length > 40) return clip(text);
  }
  return clip(fallback);
}
const clip = (t, n = 160) => (t.length <= n ? t : t.slice(0, t.lastIndexOf(" ", n - 1)).replace(/[,;:.\s]+$/, "") + "…");

function loadSite() {
  const techs = [];
  for (const dir of fs.readdirSync(CONTENT, { withFileTypes: true })) {
    if (!dir.isDirectory() || dir.name.startsWith("_") || dir.name.startsWith(".")) continue;
    const techDir = path.join(CONTENT, dir.name);
    const meta = readJson(path.join(techDir, "_meta.json"));
    const orderList = (meta.order || []).map(norm);
    const usedIds = new Set();

    const topics = fs.readdirSync(techDir)
      .filter((f) => f.toLowerCase().endsWith(".md") && !f.startsWith("_"))
      .map((file) => {
        const raw = fs.readFileSync(path.join(techDir, file), "utf8").replace(/^﻿/, "");
        const { fm, body } = parseFrontMatter(raw);
        const h1 = body.match(/^#\s+(.+?)\s*#*\s*$/m);
        const title = fm.title || (h1 ? h1[1].replace(/\\(.)/g, "$1") : file.replace(/^\d+[-_. ]+/, "").replace(/\.md$/i, ""));
        let id = slugify(fm.slug || file);
        while (usedIds.has(id)) id += "-2";
        usedIds.add(id);

        let rank = Infinity;
        if (fm.order !== undefined && !isNaN(+fm.order)) rank = +fm.order;
        else {
          const i = orderList.findIndex((o) => o === norm(title) || o === norm(file));
          if (i >= 0) rank = i;
          else { const p = file.match(/^(\d+)/); if (p) rank = 1000 + +p[1]; }
        }
        return { id, title, file: `content/${dir.name}/${file}`, rank, md: body,
                 description: fm.description || describe(body, title),
                 updated: fs.statSync(path.join(techDir, file)).mtime.toISOString().slice(0, 10) };
      })
      .sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title))
      .map(({ rank, ...t }) => t);

    techs.push({
      id: slugify(dir.name),
      title: meta.title || dir.name,
      shortTitle: meta.shortTitle || "",
      description: meta.description || "",
      icon: meta.icon || dir.name.slice(0, 2).toUpperCase(),
      color: meta.color || "#6366f1",
      position: meta.position ?? 999,
      credits: Array.isArray(meta.credits) ? meta.credits : [],
      topics,
    });
  }
  techs.sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
  return { ...readJson(path.join(CONTENT, "_site.json")), generated: new Date().toISOString(), techs };
}

/* ---------- static pages (pre-rendered for search engines; the app takes over in the browser) ---------- */
function renderPages(site) {
  const template = fs.readFileSync(TEMPLATE, "utf8").replace(/\r\n/g, "\n");
  const siteUrl = String(site.url || "").replace(/\/+$/, "");
  const siteName = site.title || "Exec Recall";
  const author = site.author || "";
  const creditsOk = (t) => (t.credits || []).filter((c) => c && c.name && /^https?:\/\//i.test(c.url || ""));
  const latest = (list) => list.reduce((m, d) => (d > m ? d : m), "");
  const pages = [];

  // page = { path: "csharp/linq/", title, description, type, jsonld, main, sidebar, activeTech, noindex, lastmod }
  const add = (p) => pages.push(p);

  const homeLastmod = latest(site.techs.flatMap((t) => t.topics.map((x) => x.updated)));
  add({
    path: "", title: site.seoTitle || siteName, description: site.description || site.tagline || "", type: "website", lastmod: homeLastmod,
    jsonld: [{ "@context": "https://schema.org", "@type": "WebSite", name: siteName, url: siteUrl + "/", description: site.description || "",
               ...(author ? { author: { "@type": "Person", name: author } } : {}) }],
    main: (L) => `<section class="hero"><h1>${esc(site.heading || "Exec")} <span>${esc(site.headingAccent || "Recall")}</span></h1>
      <p>${esc(site.tagline || "")}</p></section>
      <section class="cards">${site.techs.map((t) => `<a class="card" href="${L(t.id + "/")}" style="--tech:${esc(t.color)}">
        <div class="card-top"><span class="tech-icon">${esc(t.icon)}</span><h2>${esc(t.title)}</h2></div>
        <p>${esc(t.description)}</p><div class="card-meta"><span>${t.topics.length} topics</span></div></a>`).join("")}</section>`,
  });

  for (const tech of site.techs) {
    const crumbsLd = (extra = []) => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: siteUrl + "/" },
      { "@type": "ListItem", position: 2, name: tech.title, item: `${siteUrl}/${tech.id}/` }, ...extra] });
    const sidebar = (L, active) => `<div class="side-head"><span class="tech-icon">${esc(tech.icon)}</span><span><h3>${esc(tech.title)}</h3></span></div>
      <ul class="side-list">${tech.topics.map((t) => `<li><a href="${L(`${tech.id}/${t.id}/`)}"${active === t.id ? ' class="active"' : ""}><span>${esc(t.title)}</span></a></li>`).join("")}</ul>`;
    const credits = creditsOk(tech);

    add({
      path: `${tech.id}/`, title: `${tech.title} Notes · ${siteName}`, description: tech.description || `${tech.title} revision notes.`, type: "website",
      activeTech: tech.id, lastmod: latest(tech.topics.map((t) => t.updated)), sidebar: (L) => sidebar(L, null),
      jsonld: [crumbsLd(), { "@context": "https://schema.org", "@type": "CollectionPage", name: `${tech.title} Notes`, url: `${siteUrl}/${tech.id}/`,
        description: tech.description, hasPart: tech.topics.map((t) => ({ "@type": "TechArticle", headline: t.title, url: `${siteUrl}/${tech.id}/${t.id}/` })) }],
      main: (L) => `<div class="crumbs"><a href="${L("")}">Home</a><span>/</span><span>${esc(tech.title)}</span></div>
        <div class="overview-head" style="--tech:${esc(tech.color)}"><span class="tech-icon">${esc(tech.icon)}</span><h1>${esc(tech.title)}</h1></div>
        <p class="overview-desc">${esc(tech.description)}</p>
        <div class="topic-grid">${tech.topics.map((t, i) => `<a class="topic-card" href="${L(`${tech.id}/${t.id}/`)}"><span class="num">${String(i + 1).padStart(2, "0")}</span>
          <span><div class="t">${esc(t.title)}</div><div class="s">${esc(t.description)}</div></span></a>`).join("")}</div>`,
    });

    tech.topics.forEach((topic, i) => {
      const prev = tech.topics[i - 1], next = tech.topics[i + 1];
      const url = `${siteUrl}/${tech.id}/${topic.id}/`;
      add({
        path: `${tech.id}/${topic.id}/`, title: `${topic.title} · ${tech.title} · ${siteName}`, description: topic.description, type: "article",
        activeTech: tech.id, lastmod: topic.updated, sidebar: (L) => sidebar(L, topic.id),
        jsonld: [crumbsLd([{ "@type": "ListItem", position: 3, name: topic.title, item: url }]),
          { "@context": "https://schema.org", "@type": "TechArticle", headline: topic.title, description: topic.description, url,
            dateModified: topic.updated, inLanguage: "en", isPartOf: { "@type": "WebSite", name: siteName, url: siteUrl + "/" },
            ...(author ? { author: { "@type": "Person", name: author } } : {}) }],
        main: (L) => `<div class="article"><div class="crumbs"><a href="${L("")}">Home</a><span>/</span><a href="${L(tech.id + "/")}">${esc(tech.title)}</a><span>/</span><span>${esc(topic.title)}</span></div>
          <article class="md" id="md">${marked.parse(topic.md)}</article>
          ${credits.map((c) => `<p class="credit-line">${c.line ? esc(c.line) : `Based on ${esc(c.course || "the work")} by ${esc(c.name)}`} · <a href="${L("credits/")}">Credits</a></p>`).join("")}
          <nav class="pager">${prev ? `<a class="prev" href="${L(`${tech.id}/${prev.id}/`)}"><small>← Previous</small>${esc(prev.title)}</a>` : ""}
          ${next ? `<a class="next" href="${L(`${tech.id}/${next.id}/`)}"><small>Next →</small>${esc(next.title)}</a>` : ""}</nav></div>`,
      });
    });
  }

  add({
    path: "credits/", title: `Credits · ${siteName}`, description: `The courses, creators and tools behind the ${siteName} notes.`, type: "website", lastmod: homeLastmod,
    main: (L) => `<div class="crumbs"><a href="${L("")}">Home</a><span>/</span><span>Credits</span></div><div class="credits-page"><h1>Credits</h1>
      ${site.techs.filter((t) => creditsOk(t).length).map((t) => `<h2>${esc(t.title)}</h2>${creditsOk(t).map((c) =>
        `<p>${esc(c.sentence || `${c.course ? `“${c.course}”` : "Work"} by ${c.name}${c.platform ? ` on ${c.platform}` : ""}.`)} <a href="${esc(c.url)}">${esc(c.linkLabel || "Visit ↗")}</a></p>`).join("")}`).join("")}</div>`,
  });

  add({
    path: "404.html", file: "404.html", absolute: true, noindex: true, title: `Page not found · ${siteName}`, description: "This page does not exist.", type: "website",
    main: (L) => `<div class="empty-state"><h2>Page not found</h2><p><a href="${L("")}">Go home</a></p></div>`,
  });

  // write files
  const written = [];
  for (const p of pages) {
    const depth = p.absolute ? 0 : p.path.split("/").filter(Boolean).length;
    const root = p.absolute ? "/" : "../".repeat(depth);
    const L = (target) => root + target || "./";
    const canonical = p.noindex ? "" : `${siteUrl}/${p.path}`;
    const head = [
      `  <title>${esc(p.title)}</title>`,
      `  <meta name="description" content="${esc(p.description)}">`,
      p.noindex ? `  <meta name="robots" content="noindex">` : `  <link rel="canonical" href="${esc(canonical)}">`,
      `  <meta property="og:type" content="${p.type}">`,
      `  <meta property="og:site_name" content="${esc(siteName)}">`,
      `  <meta property="og:title" content="${esc(p.title)}">`,
      `  <meta property="og:description" content="${esc(p.description)}">`,
      canonical ? `  <meta property="og:url" content="${esc(canonical)}">` : "",
      `  <meta property="og:locale" content="en_US">`,
      `  <meta name="twitter:card" content="summary">`,
      `  <meta name="twitter:title" content="${esc(p.title)}">`,
      `  <meta name="twitter:description" content="${esc(p.description)}">`,
      author ? `  <meta name="author" content="${esc(author)}">` : "",
      p.type === "article" && p.lastmod ? `  <meta property="article:modified_time" content="${p.lastmod}">` : "",
      ...(p.jsonld || []).map((j) => `  <script type="application/ld+json">${JSON.stringify(j).replace(/</g, "\\u003c")}</script>`),
    ].filter(Boolean).join("\n");
    const tabs = site.techs.map((t) => `<a class="tech-tab${p.activeTech === t.id ? " active" : ""}" href="${L(t.id + "/")}">${esc(t.shortTitle || t.title)}</a>`).join("");
    const html = template
      .replace(/<!-- Template[^\n]*-->\n/, "")
      .replace("{{HEAD}}", () => head)
      .replace(/\{\{ROOT\}\}/g, root)
      .replace("{{HOME}}", L(""))
      .replace("{{CREDITS}}", L("credits/"))
      .replace(/{{REPO}}/g, esc(site.repo || "https://github.com"))
      .replace("{{TABS}}", () => tabs)
      .replace("{{SIDEBAR}}", () => (p.sidebar ? p.sidebar(L) : ""))
      .replace("{{MAIN}}", () => p.main(L));
    const rel = p.file || path.join(p.path, "index.html");
    fs.mkdirSync(path.join(PUBLIC, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(PUBLIC, rel), html);
    written.push(rel.split(path.sep).join("/"));
  }

  // sitemap + robots
  if (siteUrl) {
    const urls = pages.filter((p) => !p.noindex).map((p) =>
      `  <url><loc>${esc(`${siteUrl}/${p.path}`)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ""}</url>`).join("\n");
    fs.writeFileSync(path.join(PUBLIC, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  } else console.warn('! No "url" in content/_site.json: sitemap.xml and canonical links skipped');
  fs.writeFileSync(path.join(PUBLIC, "robots.txt"), `User-agent: *\nAllow: /\n${siteUrl ? `\nSitemap: ${siteUrl}/sitemap.xml\n` : ""}`);
  written.push("sitemap.xml", "robots.txt");
  return written;
}

function build() {
  if (!fs.existsSync(CONTENT)) fs.mkdirSync(CONTENT, { recursive: true });
  const site = loadSite();

  // remove pages from the previous build (topics may have been renamed or deleted)
  const old = readJson(MANIFEST).files || [];
  for (const f of old) { try { fs.unlinkSync(path.join(PUBLIC, f)); } catch (e) {} }
  for (const d of new Set(old.map((f) => path.dirname(path.join(PUBLIC, f))).sort((a, b) => b.length - a.length))) {
    try { if (d !== PUBLIC && !fs.readdirSync(d).length) fs.rmdirSync(d); } catch (e) {}
  }

  fs.writeFileSync(path.join(PUBLIC, "site-data.js"), "/* Generated by build.js. Do not edit by hand. */\nwindow.SITE_DATA = " + JSON.stringify(site) + ";\n");
  const files = ["site-data.js", ...renderPages(site)];
  fs.writeFileSync(MANIFEST, JSON.stringify({ note: "Files written by build.js; removed and rewritten on each build.", files }, null, 2) + "\n");

  const total = site.techs.reduce((n, t) => n + t.topics.length, 0);
  console.log(`✓ Built public/: ${site.techs.length} technologies, ${total} topics, ${files.length - 3} pages + sitemap.xml + robots.txt`);
  for (const t of site.techs) console.log(`  ${t.title.padEnd(14)} ${t.topics.length} topic(s)`);
}

build();

if (process.argv.includes("--watch")) {
  let timer;
  const rebuild = () => { clearTimeout(timer); timer = setTimeout(() => { try { build(); } catch (e) { console.error(e.message); } }, 200); };
  console.log("Watching content/ and template.html for changes… (Ctrl+C to stop)");
  fs.watch(CONTENT, { recursive: true }, rebuild);
  fs.watch(TEMPLATE, rebuild);
}
