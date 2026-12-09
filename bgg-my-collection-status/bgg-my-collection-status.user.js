// ==UserScript==
// @name         BGG: My Status on Other Users' Collections
// @namespace    https://boardgamegeek.com/
// @version      1.0.1
// @description  Adds a "My Status" column next to the Status column when viewing another user's BoardGameGeek collection.
// @match        https://boardgamegeek.com/collection/user/*
// @match        https://www.boardgamegeek.com/collection/user/*
// @run-at       document-idle
// @grant        none
// @homepageURL  https://github.com/hunoz/bgg-userscripts/tree/main/bgg-my-collection-status
// @updateURL    https://raw.githubusercontent.com/hunoz/bgg-userscripts/main/bgg-my-collection-status/bgg-my-collection-status.user.js
// @downloadURL  https://raw.githubusercontent.com/hunoz/bgg-userscripts/main/bgg-my-collection-status/bgg-my-collection-status.user.js
// ==/UserScript==

(function () {
  'use strict';

  const CACHE_TTL_MS = 15 * 60 * 1000; // re-fetch your collection at most every 15 minutes
  const MAX_PAGES = 50;                // safety cap for very large collections
  const PAGE_DELAY_MS = 400;           // be polite between page fetches
  const NOT_IN_COLLECTION = 'Not In Collection';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- who is viewing / being viewed ----------

  function getViewedUsername() {
    const m = location.pathname.match(/^\/collection\/user\/([^/?#]+)/i);
    return m ? decodeURIComponent(m[1]) : null;
  }

  function getCookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }

  async function getLoggedInUsername() {
    const fromCookie = getCookie('bggusername');
    if (fromCookie) return fromCookie;
    // Fallback: BGG's site API used by the modern header.
    try {
      const res = await fetch('/api/users/current', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        const name = data && (data.username || (data.user && data.user.username));
        if (name) return name;
      }
    } catch (_) { /* not logged in / endpoint unavailable */ }
    return null;
  }

  // ---------- parsing collection tables ----------

  function getObjectId(row) {
    const nameCell = row.querySelector('td.collection_objectname') || row;
    for (const a of nameCell.querySelectorAll('a[href]')) {
      const m = a.getAttribute('href').match(/^(?:https?:\/\/[^/]+)?\/[a-z]+\/(\d+)(?:\/|$)/i);
      if (m) return m[1];
    }
    return null;
  }

  const normText = (s) => (s || '').replace(/\s+/g, ' ').trim();

  // Returns one entry per status: { text, html }, where html is BGG's own markup
  // for that status (so its classes / inline colors render exactly like BGG's).
  function getStatusLines(row) {
    const cell = row.querySelector('td.collection_status');
    if (!cell) return [];

    // Descend through single wrapper elements to reach the per-status nodes.
    let container = cell;
    for (;;) {
      const meaningful = Array.from(container.childNodes).filter(
        (n) => normText(n.textContent) && n.nodeName !== 'BR'
      );
      if (meaningful.length === 1 && meaningful[0].nodeType === 1 && meaningful[0].children.length > 0) {
        container = meaningful[0];
      } else break;
    }

    const lines = [];
    for (const node of container.childNodes) {
      const text = normText(node.textContent);
      if (!text || node.nodeName === 'BR') continue;
      if (lines.some((l) => l.text === text)) continue;
      const html = node.nodeType === 1 ? node.outerHTML : escapeHtml(text);
      lines.push({ text, html: sanitize(html) });
    }
    return lines;
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Keep only presentational markup (tags, class, style) from BGG's status cell.
  function sanitize(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    tpl.content.querySelectorAll('script,style,iframe,object,embed,form,input,button').forEach((el) => el.remove());
    tpl.content.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        if (!['class', 'style', 'title'].includes(attr.name)) el.removeAttribute(attr.name);
      }
    });
    return tpl.innerHTML;
  }

  function getDataRows(table) {
    return Array.from(table.querySelectorAll('tr')).filter(
      (tr) => tr.querySelector('td') && !tr.querySelector('th')
    );
  }

  // ---------- fetching your own collection ----------

  function cacheKey(me, subtype) {
    return `bgg-mystatus-v2:${me.toLowerCase()}:${subtype || 'default'}`;
  }

  function loadCache(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const { ts, data } = JSON.parse(raw);
      if (Date.now() - ts > CACHE_TTL_MS) return null;
      return new Map(Object.entries(data));
    } catch (_) {
      return null;
    }
  }

  function saveCache(key, map) {
    try {
      localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data: Object.fromEntries(map) }));
    } catch (_) { /* storage full; ignore */ }
  }

  async function fetchMyCollection(me, subtype, onProgress) {
    const statuses = new Map(); // objectid -> [{ text, html }, ...]
    const parser = new DOMParser();

    for (let page = 1; page <= MAX_PAGES; page++) {
      const params = new URLSearchParams({ all: '1', pageID: String(page) });
      if (subtype) params.set('subtype', subtype);
      const url = `/collection/user/${encodeURIComponent(me)}?${params}`;

      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
      const doc = parser.parseFromString(await res.text(), 'text/html');
      const table = doc.querySelector('#collectionitems');
      if (!table) break;

      const rows = getDataRows(table);
      if (rows.length === 0) break;

      for (const row of rows) {
        const id = getObjectId(row);
        if (!id) continue;
        // The same game can appear multiple times (e.g. different versions) — merge.
        const lines = statuses.get(id) || [];
        for (const line of getStatusLines(row)) {
          if (!lines.some((l) => l.text === line.text)) lines.push(line);
        }
        statuses.set(id, lines);
      }
      onProgress && onProgress(page, statuses.size);

      const hasNext = doc.querySelector(`a[href*="pageID=${page + 1}"]`);
      if (!hasNext) break;
      await sleep(PAGE_DELAY_MS);
    }
    return statuses;
  }

  // ---------- UI ----------

  function addColumn(table) {
    const headerRow = Array.from(table.querySelectorAll('tr')).find((tr) => tr.querySelector('th'));
    if (!headerRow) return null;

    const headers = Array.from(headerRow.children);
    let statusIdx = headers.findIndex(
      (th) => th.classList.contains('collection_status') || /^\s*status\s*$/i.test(th.textContent)
    );
    // If the user hid the Status column, put ours right after the name column.
    if (statusIdx < 0) statusIdx = headers.findIndex((th) => th.classList.contains('collection_objectname'));
    if (statusIdx < 0) statusIdx = headers.length - 1;

    const th = document.createElement('th');
    th.className = 'collection_mystatus';
    th.style.whiteSpace = 'nowrap';
    th.innerHTML = 'My Status <a href="#" title="Refresh your collection" style="text-decoration:none">&#x21bb;</a>';
    headers[statusIdx].after(th);

    const cells = new Map(); // td -> objectid
    for (const row of getDataRows(table)) {
      const anchor = row.children[statusIdx];
      if (!anchor) continue;
      const td = document.createElement('td');
      td.className = 'collection_status collection_mystatus'; // reuse BGG's status-cell CSS
      td.style.fontSize = '0.9em';
      td.textContent = 'Loading…';
      anchor.after(td);
      cells.set(td, getObjectId(row));
    }
    return { th, cells };
  }

  function render(cells, statuses) {
    for (const [td, id] of cells) {
      const lines = id ? statuses.get(id) : undefined;
      td.textContent = '';
      td.style.color = '';
      td.style.fontStyle = '';
      if (!lines) {
        td.textContent = NOT_IN_COLLECTION;
        td.style.color = '#999';
        td.style.fontStyle = 'italic';
      } else if (lines.length === 0) {
        td.textContent = '(no status)';
        td.style.color = '#999';
      } else {
        for (const line of lines) {
          const div = document.createElement('div');
          div.innerHTML = sanitize(line.html);
          // Force one status per line even if BGG's element is inline.
          for (const child of div.children) child.style.display = 'block';
          td.appendChild(div);
        }
      }
    }
  }

  function setAll(cells, text) {
    for (const td of cells.keys()) td.textContent = text;
  }

  // ---------- main ----------

  async function main() {
    const table = document.querySelector('#collectionitems');
    if (!table) return;

    const viewed = getViewedUsername();
    const me = await getLoggedInUsername();
    if (!me || !viewed || me.toLowerCase() === viewed.toLowerCase()) return;

    const ui = addColumn(table);
    if (!ui) return;

    const subtype = new URLSearchParams(location.search).get('subtype');
    const key = cacheKey(me, subtype);

    async function load(force) {
      let statuses = force ? null : loadCache(key);
      if (!statuses) {
        setAll(ui.cells, 'Loading…');
        try {
          statuses = await fetchMyCollection(me, subtype, (page, n) =>
            setAll(ui.cells, `Loading… (page ${page}, ${n} items)`)
          );
          saveCache(key, statuses);
        } catch (err) {
          console.error('[BGG My Status]', err);
          setAll(ui.cells, 'Error loading');
          return;
        }
      }
      render(ui.cells, statuses);
    }

    ui.th.querySelector('a').addEventListener('click', (e) => {
      e.preventDefault();
      load(true);
    });

    load(false);
  }

  main();
})();
