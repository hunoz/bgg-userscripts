// ==UserScript==
// @name         BGG: My Status on Other Users' Collections
// @namespace    https://boardgamegeek.com/
// @version      1.1.0
// @description  Adds "My Status" and "My Comment" columns when viewing another user's BoardGameGeek collection.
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

  // Returns the comment text from a collection row ('' if none), keeping line breaks.
  function getCommentText(row) {
    const cell = row.querySelector('td.collection_comment');
    if (!cell) return '';
    const clone = cell.cloneNode(true);
    // Drop edit widgets / hidden UI that appear on your own collection page.
    clone.querySelectorAll('script,style,form,input,button,textarea,select,[style*="display:none"],[style*="display: none"]')
      .forEach((el) => el.remove());
    clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    clone.querySelectorAll('div,p,li').forEach((el) => el.append('\n'));
    return clone.textContent
      .split('\n')
      .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function getDataRows(table) {
    return Array.from(table.querySelectorAll('tr')).filter(
      (tr) => tr.querySelector('td') && !tr.querySelector('th')
    );
  }

  // ---------- fetching your own collection ----------

  function cacheKey(me, subtype) {
    return `bgg-mystatus-v3:${me.toLowerCase()}:${subtype || 'default'}`;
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
    const items = new Map(); // objectid -> { statuses: [{ text, html }], comment: string }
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
        const item = items.get(id) || { statuses: [], comment: '' };
        for (const line of getStatusLines(row)) {
          if (!item.statuses.some((l) => l.text === line.text)) item.statuses.push(line);
        }
        const comment = getCommentText(row);
        if (comment && !item.comment.split('\n\n').includes(comment)) {
          item.comment = item.comment ? `${item.comment}\n\n${comment}` : comment;
        }
        items.set(id, item);
      }
      onProgress && onProgress(page, items.size);

      const hasNext = doc.querySelector(`a[href*="pageID=${page + 1}"]`);
      if (!hasNext) break;
      await sleep(PAGE_DELAY_MS);
    }
    return items;
  }

  // ---------- UI ----------

  function findHeaderIndex(headers, cls, textRe) {
    return headers.findIndex((th) => th.classList.contains(cls) || textRe.test(th.textContent));
  }

  function addColumns(table) {
    const headerRow = Array.from(table.querySelectorAll('tr')).find((tr) => tr.querySelector('th'));
    if (!headerRow) return null;
    const headers = Array.from(headerRow.children);

    // Status column goes after their Status (or after the name if Status is hidden).
    let statusIdx = findHeaderIndex(headers, 'collection_status', /^\s*status\s*$/i);
    if (statusIdx < 0) statusIdx = findHeaderIndex(headers, 'collection_objectname', /^$/);
    if (statusIdx < 0) statusIdx = headers.length - 1;

    // Comment column goes after their Comment (or at the end if Comment is hidden).
    let commentIdx = findHeaderIndex(headers, 'collection_comment', /^\s*comments?\s*$/i);
    if (commentIdx < 0) commentIdx = headers.length - 1;

    // Capture anchor cells by original index before inserting anything.
    const statusTh = document.createElement('th');
    statusTh.className = 'collection_mystatus';
    statusTh.style.whiteSpace = 'nowrap';
    statusTh.innerHTML = 'My Status <a href="#" title="Refresh your collection" style="text-decoration:none">&#x21bb;</a>';

    const commentTh = document.createElement('th');
    commentTh.className = 'collection_mycomment';
    commentTh.textContent = 'My Comment';

    const rows = getDataRows(table).map((row) => ({
      row,
      id: getObjectId(row),
      statusAnchor: row.children[statusIdx],
      commentAnchor: row.children[commentIdx],
    }));

    // Insert comment first so that if both share an anchor, the order is anchor, status, comment.
    headers[commentIdx].after(commentTh);
    headers[statusIdx].after(statusTh);

    const statusCells = new Map(); // td -> objectid
    const commentCells = new Map(); // td -> objectid
    for (const { id, statusAnchor, commentAnchor } of rows) {
      if (commentAnchor) {
        const td = document.createElement('td');
        td.className = 'collection_comment collection_mycomment'; // reuse BGG's comment-cell CSS
        td.style.whiteSpace = 'pre-wrap';
        commentAnchor.after(td);
        commentCells.set(td, id);
      }
      if (statusAnchor) {
        const td = document.createElement('td');
        td.className = 'collection_status collection_mystatus'; // reuse BGG's status-cell CSS
        td.style.fontSize = '0.9em';
        td.textContent = 'Loading…';
        statusAnchor.after(td);
        statusCells.set(td, id);
      }
    }
    return { statusTh, statusCells, commentCells };
  }

  function renderStatuses(cells, items) {
    for (const [td, id] of cells) {
      const item = id ? items.get(id) : undefined;
      td.textContent = '';
      td.style.color = '';
      td.style.fontStyle = '';
      if (!item) {
        td.textContent = NOT_IN_COLLECTION;
        td.style.color = '#999';
        td.style.fontStyle = 'italic';
      } else if (item.statuses.length === 0) {
        td.textContent = '(no status)';
        td.style.color = '#999';
      } else {
        for (const line of item.statuses) {
          const div = document.createElement('div');
          div.innerHTML = sanitize(line.html);
          // Force one status per line even if BGG's element is inline.
          for (const child of div.children) child.style.display = 'block';
          td.appendChild(div);
        }
      }
    }
  }

  function renderComments(cells, items) {
    for (const [td, id] of cells) {
      const item = id ? items.get(id) : undefined;
      td.textContent = (item && item.comment) || '';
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

    const ui = addColumns(table);
    if (!ui) return;

    const subtype = new URLSearchParams(location.search).get('subtype');
    const key = cacheKey(me, subtype);

    async function load(force) {
      let items = force ? null : loadCache(key);
      if (!items) {
        setAll(ui.statusCells, 'Loading…');
        setAll(ui.commentCells, '');
        try {
          items = await fetchMyCollection(me, subtype, (page, n) =>
            setAll(ui.statusCells, `Loading… (page ${page}, ${n} items)`)
          );
          saveCache(key, items);
        } catch (err) {
          console.error('[BGG My Status]', err);
          setAll(ui.statusCells, 'Error loading');
          return;
        }
      }
      renderStatuses(ui.statusCells, items);
      renderComments(ui.commentCells, items);
    }

    ui.statusTh.querySelector('a').addEventListener('click', (e) => {
      e.preventDefault();
      load(true);
    });

    load(false);
  }

  main();
})();
