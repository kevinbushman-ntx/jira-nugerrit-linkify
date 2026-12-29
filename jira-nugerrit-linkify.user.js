// ==UserScript==
// @name         Jira ticket linkifier for NuGerrit
// @namespace    https://github.com/script-click-jira
// @version      1.4.0
// @description  Linkify Jira keys in NuGerrit commit messages. On /q/ search pages, badge each change that the Jenkins service account marked LKG in the changelog.
// @include      /^https:\/\/nugerrit\.ntnxdpro\.com(?:\/.*)?$/
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const JIRA_BASE = 'https://jira.nutanix.com/browse/';
  const JIRA_SEARCH_BASE = 'https://jira.nutanix.com/issues/?jql=';
  const TICKET_RE = /\b[A-Z]{2,}-\d+\b/g;
  const TICKET_LIST_RE = /\b(?:[A-Z]{2,}-\d+\s*,\s*)+[A-Z]{2,}-\d+\b/g;

  /**
   * PolyGerrit puts the commit message in gr-formatted-text as <pre class="plaintext">…</pre>.
   * Skipping PRE prevented any linkification there. Still skip real code via CODE / inline code.
   */
  const SKIP_TAGS = new Set(['A', 'SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE']);

  function shouldSkipTextNode(textNode) {
    let el = textNode.parentElement;
    while (el) {
      if (SKIP_TAGS.has(el.tagName)) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  function linkifyTextNode(textNode) {
    if (!textNode || !textNode.isConnected || textNode.nodeType !== Node.TEXT_NODE) {
      return;
    }
    const text = textNode.nodeValue;
    if (!text || text.length < 4) {
      return;
    }
    TICKET_RE.lastIndex = 0;
    if (!TICKET_RE.test(text)) {
      return;
    }

    const parent = textNode.parentNode;
    if (!parent) {
      return;
    }

    const frag = document.createDocumentFragment();
    let lastIndex = 0;

    function createTicketLink(key) {
      const a = document.createElement('a');
      a.href = JIRA_BASE + key;
      a.textContent = key;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('data-jira-linkified', '1');
      return a;
    }

    function createListLink(keys) {
      const jql = 'key in (' + keys.join(',') + ')';
      const a = document.createElement('a');
      a.href = JIRA_SEARCH_BASE + encodeURIComponent(jql);
      a.textContent = '[Open all]';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('data-jira-linkified', '1');
      a.setAttribute('data-jira-list-linkified', '1');
      return a;
    }

    function renderTicketLinksOnly(segmentText) {
      let segmentLastIndex = 0;
      TICKET_RE.lastIndex = 0;
      let match;
      while ((match = TICKET_RE.exec(segmentText)) !== null) {
        if (match.index > segmentLastIndex) {
          frag.appendChild(document.createTextNode(segmentText.slice(segmentLastIndex, match.index)));
        }
        frag.appendChild(createTicketLink(match[0]));
        segmentLastIndex = match.index + match[0].length;
      }
      if (segmentLastIndex < segmentText.length) {
        frag.appendChild(document.createTextNode(segmentText.slice(segmentLastIndex)));
      }
    }

    TICKET_LIST_RE.lastIndex = 0;
    let listMatch;
    while ((listMatch = TICKET_LIST_RE.exec(text)) !== null) {
      if (listMatch.index > lastIndex) {
        renderTicketLinksOnly(text.slice(lastIndex, listMatch.index));
      }

      const listText = listMatch[0];
      renderTicketLinksOnly(listText);

      const keys = listText.match(/\b[A-Z]{2,}-\d+\b/g);
      if (keys && keys.length >= 2) {
        frag.appendChild(document.createTextNode(' '));
        frag.appendChild(createListLink(keys));
      }

      lastIndex = listMatch.index + listText.length;
    }

    if (lastIndex < text.length) {
      renderTicketLinksOnly(text.slice(lastIndex));
    }
    parent.replaceChild(frag, textNode);
  }

  function isLinkifyTreeRoot(node) {
    return node instanceof Element || node instanceof ShadowRoot;
  }

  function collectTextNodes(root) {
    const out = [];
    if (!isLinkifyTreeRoot(root)) {
      return out;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.parentNode) {
          return NodeFilter.FILTER_REJECT;
        }
        if (shouldSkipTextNode(node)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n;
    while ((n = walker.nextNode())) {
      out.push(n);
    }
    return out;
  }

  function processSubtree(root) {
    if (!isLinkifyTreeRoot(root)) {
      return;
    }
    const nodes = collectTextNodes(root);
    for (let i = nodes.length - 1; i >= 0; i--) {
      linkifyTextNode(nodes[i]);
    }
    const elWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, null);
    let el;
    while ((el = elWalker.nextNode())) {
      if (el.shadowRoot) {
        processSubtree(el.shadowRoot);
      }
    }
  }

  const observedTrees = new WeakSet();

  const pendingElementRoots = new Set();

  function enqueueAddedRoots(mutations) {
    for (const mu of mutations) {
      for (const node of mu.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          pendingElementRoots.add(node);
        } else if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
          for (const child of node.childNodes) {
            if (child.nodeType === Node.ELEMENT_NODE) {
              pendingElementRoots.add(child);
            }
          }
        }
      }
    }
  }

  let debounceTimer = null;

  /**
   * gr-change-view exposes the commit message block as #commitMessage (inside shadow DOM).
   */
  function findCommitMessageRoots() {
    const roots = [];
    function visit(node) {
      if (node instanceof Element) {
        if (node.id === 'commitMessage') {
          roots.push(node);
        }
        for (let i = 0; i < node.children.length; i++) {
          visit(node.children[i]);
        }
        if (node.shadowRoot) {
          visit(node.shadowRoot);
        }
      } else if (node instanceof ShadowRoot) {
        for (let i = 0; i < node.children.length; i++) {
          visit(node.children[i]);
        }
      }
    }
    if (document.body) {
      visit(document.body);
    }
    return roots;
  }

  function linkifyDescriptionAreas() {
    const roots = findCommitMessageRoots();
    for (let i = 0; i < roots.length; i++) {
      hookTree(roots[i]);
    }
  }

  function scheduleLinkify(mutations) {
    enqueueAddedRoots(mutations);
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(function () {
      debounceTimer = null;
      for (const el of pendingElementRoots) {
        if (el.isConnected) {
          hookTree(el);
        }
      }
      pendingElementRoots.clear();
      linkifyDescriptionAreas();
    }, 200);
  }

  const mutationObserver = new MutationObserver(function (mutations) {
    scheduleLinkify(mutations);
  });

  function ensureObserversOnTree(root) {
    if (!isLinkifyTreeRoot(root) || observedTrees.has(root)) {
      return;
    }
    observedTrees.add(root);
    mutationObserver.observe(root, { childList: true, subtree: true });
    const elWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, null);
    let el;
    while ((el = elWalker.nextNode())) {
      if (el.shadowRoot) {
        ensureObserversOnTree(el.shadowRoot);
      }
    }
  }

  function hookTree(root) {
    processSubtree(root);
    ensureObserversOnTree(root);
  }

  function init() {
    const body = document.body;
    if (!body) {
      return;
    }

    if (!observedTrees.has(body)) {
      observedTrees.add(body);
      mutationObserver.observe(body, { childList: true, subtree: true });
    }

    linkifyDescriptionAreas();

    let bootstrapTicks = 0;
    const bootstrapId = window.setInterval(function () {
      linkifyDescriptionAreas();
      if (++bootstrapTicks >= 40) {
        window.clearInterval(bootstrapId);
      }
    }, 400);
  }

  /**
   * Search rows do not include the changelog. One GET /changes/?o=MESSAGES
   * for the visible change numbers is enough; do not open each change page.
   * Marker: changelog text "Marked as LKG by <jenkins url>" from the
   * svc.eng.jenkins svc_account account.
   */
  const LKG_CHUNK = 20;
  const LKG_MESSAGE_RE = /Marked as LKG by\s+(https?:\/\/[^\s<>"']+)/i;
  const lkgCache = new Map();
  const lkgInflight = new Set();
  const lkgObserved = new WeakSet();
  let lkgTimer = null;
  let lkgBootstrapId = null;
  let lkgBootstrapLeft = 0;
  let lkgHistoryHooked = false;

  function isSearchPage() {
    return /^\/q(?:\/|$)/.test(window.location.pathname);
  }

  function isLkgMarkerAccount(author) {
    if (!author) {
      return false;
    }
    const name = String(author.name || '');
    const username = String(author.username || '');
    const email = String(author.email || '');
    const blob = (name + ' ' + username + ' ' + email).toLowerCase();
    if (!blob.trim()) {
      return false;
    }
    if (blob.indexOf('svc.eng.jenkins') !== -1) {
      return true;
    }
    return username.toLowerCase() === 'svc_account' && blob.indexOf('jenkins') !== -1;
  }

  function extractLkgMark(messages) {
    let found = null;
    if (!messages || !messages.length) {
      return null;
    }
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      const text = msg && msg.message ? String(msg.message) : '';
      const match = LKG_MESSAGE_RE.exec(text);
      if (!match) {
        continue;
      }
      const author = msg.author || null;
      const identified = author && (author.name || author.username || author.email);
      if (identified && !isLkgMarkerAccount(author)) {
        continue;
      }
      found = {
        url: match[1].replace(/[),.;\]]+$/, ''),
        date: msg.date ? String(msg.date) : '',
        authorLabel: (author && (author.name || author.username)) || 'svc.eng.jenkins svc_account',
      };
    }
    return found;
  }

  function parseGerritJson(text) {
    const body = String(text).replace(/^\)\]\}'\s*/, '');
    return JSON.parse(body);
  }

  function collectChangeListItems(node, out) {
    if (node instanceof Element) {
      if (node.tagName === 'GR-CHANGE-LIST-ITEM') {
        out.push(node);
      }
      if (node.shadowRoot) {
        // Only the app shell and change-list trees. Observing every icon
        // shadow root would rescan on unrelated UI updates.
        const tag = node.tagName;
        if (
          tag === 'BODY' ||
          tag === 'GR-APP' ||
          tag.indexOf('GR-CHANGE-LIST') === 0
        ) {
          watchLkgRoot(node.shadowRoot);
        }
        collectChangeListItems(node.shadowRoot, out);
      }
      const children = node.children;
      for (let i = 0; i < children.length; i++) {
        collectChangeListItems(children[i], out);
      }
    } else if (node instanceof ShadowRoot || node instanceof DocumentFragment) {
      const children = node.children;
      for (let i = 0; i < children.length; i++) {
        collectChangeListItems(children[i], out);
      }
    }
  }

  function changeNumberOf(item) {
    const change = item.change;
    if (change && change._number != null) {
      return String(change._number);
    }
    const root = item.shadowRoot;
    if (!root) {
      return null;
    }
    const anchors = root.querySelectorAll('a[href*="/+/"]');
    for (let i = 0; i < anchors.length; i++) {
      const href = anchors[i].getAttribute('href') || '';
      const match = href.match(/\/\+\/(\d+)/);
      if (match) {
        return match[1];
      }
    }
    return null;
  }

  function lkgBadgeStyle(status) {
    const common = [
      'position:absolute',
      'right:4px',
      'top:50%',
      'transform:translateY(-50%)',
      'z-index:2',
      'padding:0 6px',
      'border-radius:3px',
      'font-size:11px',
      'font-weight:600',
      'line-height:18px',
      'white-space:nowrap',
      'text-decoration:none',
      'box-sizing:border-box',
    ];
    if (status === 'yes') {
      common.push('background:#e6f4ea', 'color:#0d652d', 'border:1px solid #137333', 'cursor:pointer');
    } else if (status === 'no') {
      common.push('background:#f1f3f4', 'color:#5f6368', 'border:1px solid #dadce0', 'cursor:default');
    } else {
      common.push('background:#fef7e0', 'color:#b06000', 'border:1px solid #f9ab00', 'cursor:default');
    }
    return common.join(';');
  }

  function renderLkgBadge(item, num, info) {
    const root = item.shadowRoot;
    if (!root) {
      return;
    }
    const existing = root.querySelector('[data-lkg-badge]');
    if (existing) {
      if (existing.getAttribute('data-lkg-for') === num) {
        return;
      }
      existing.remove();
    }
    const cell = root.querySelector('td.cell.subject, a.cell.subject, td.subject, a.subject')
      || root.querySelector('td.cell.number, a.cell.number, td.number');
    if (!cell) {
      return;
    }

    const insideAnchor = cell.tagName === 'A' || cell.closest('a');
    const badge = !insideAnchor && info.url ? document.createElement('a') : document.createElement('span');
    badge.setAttribute('data-lkg-badge', '1');
    badge.setAttribute('data-lkg-for', num);
    badge.textContent = info.status === 'yes' ? 'LKG' : (info.status === 'no' ? 'No LKG' : 'LKG ?');
    badge.title = info.title;
    badge.style.cssText = lkgBadgeStyle(info.status);
    if (info.url && badge.tagName === 'A') {
      badge.href = info.url;
      badge.target = '_blank';
      badge.rel = 'noopener noreferrer';
      badge.addEventListener('click', function (event) {
        event.stopPropagation();
      });
    } else if (info.url) {
      badge.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        window.open(info.url, '_blank', 'noopener,noreferrer');
      });
    }

    const content = cell.querySelector('.content');
    const spacer = cell.querySelector('.spacer');
    const pad = info.status === 'yes' ? '48px' : '68px';
    if (content) {
      content.style.boxSizing = 'border-box';
      content.style.paddingRight = pad;
    }
    if (spacer) {
      spacer.style.boxSizing = 'border-box';
      spacer.style.paddingRight = pad;
    }
    cell.style.position = 'relative';
    const mount = cell.tagName === 'A' && cell.querySelector('.container')
      ? cell.querySelector('.container')
      : cell;
    mount.appendChild(badge);
  }

  function paintLkgBadges() {
    if (!isSearchPage() || !document.body) {
      return;
    }
    const items = [];
    collectChangeListItems(document.body, items);
    const missing = [];
    const seen = new Set();
    for (let i = 0; i < items.length; i++) {
      const num = changeNumberOf(items[i]);
      if (!num) {
        continue;
      }
      if (lkgCache.has(num)) {
        renderLkgBadge(items[i], num, lkgCache.get(num));
      } else if (!lkgInflight.has(num) && !seen.has(num)) {
        seen.add(num);
        missing.push(num);
      }
    }
    if (missing.length) {
      fetchLkgMarks(missing);
    }
  }

  function scheduleLkgScan() {
    if (lkgTimer !== null) {
      window.clearTimeout(lkgTimer);
    }
    lkgTimer = window.setTimeout(function () {
      lkgTimer = null;
      try {
        paintLkgBadges();
      } catch (err) {
        console.warn('[nugerrit-lkg]', err);
      }
    }, 200);
  }

  function watchLkgRoot(root) {
    if (!root || lkgObserved.has(root)) {
      return;
    }
    lkgObserved.add(root);
    lkgObserver.observe(root, { childList: true, subtree: true });
  }

  const lkgObserver = new MutationObserver(function () {
    scheduleLkgScan();
  });

  function cacheFromChanges(changes, requestedIds) {
    const returned = new Set();
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i];
      if (!change || change._number == null) {
        continue;
      }
      const num = String(change._number);
      returned.add(num);
      const mark = extractLkgMark(change.messages);
      if (mark) {
        const when = mark.date ? ' at ' + mark.date : '';
        lkgCache.set(num, {
          status: 'yes',
          url: mark.url,
          title: 'Marked as LKG by ' + mark.authorLabel + when + '\n' + mark.url,
        });
      } else {
        lkgCache.set(num, {
          status: 'no',
          url: null,
          title: 'No changelog message "Marked as LKG by <jenkins url>" from svc.eng.jenkins svc_account.',
        });
      }
    }
    for (let i = 0; i < requestedIds.length; i++) {
      const id = requestedIds[i];
      if (!returned.has(id)) {
        lkgCache.set(id, {
          status: 'error',
          url: null,
          title: 'Gerrit did not return this change when loading changelog messages.',
        });
      }
    }
  }

  function fetchLkgChunk(ids) {
    const params = new URLSearchParams();
    params.append('o', 'MESSAGES');
    params.append('o', 'DETAILED_ACCOUNTS');
    params.set('n', String(ids.length));
    params.set('q', ids.map(function (id) { return 'change:' + id; }).join(' OR '));
    const url = window.location.origin + '/changes/?' + params.toString();
    return fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    }).then(function (response) {
      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }
      return response.text();
    }).then(function (text) {
      const data = parseGerritJson(text);
      if (!Array.isArray(data)) {
        throw new Error('unexpected changes payload');
      }
      cacheFromChanges(data, ids);
    });
  }

  function fetchLkgMarks(ids) {
    const queue = [];
    for (let i = 0; i < ids.length; i++) {
      if (!lkgCache.has(ids[i]) && !lkgInflight.has(ids[i])) {
        lkgInflight.add(ids[i]);
        queue.push(ids[i]);
      }
    }
    if (!queue.length) {
      return;
    }
    const chunks = [];
    for (let i = 0; i < queue.length; i += LKG_CHUNK) {
      chunks.push(queue.slice(i, i + LKG_CHUNK));
    }
    let chain = Promise.resolve();
    chunks.forEach(function (chunk) {
      chain = chain.then(function () {
        return fetchLkgChunk(chunk).catch(function (err) {
          console.warn('[nugerrit-lkg]', err);
          for (let i = 0; i < chunk.length; i++) {
            lkgCache.set(chunk[i], {
              status: 'error',
              url: null,
              title: 'Could not load changelog messages (' + (err && err.message ? err.message : 'request failed') + ').',
            });
          }
        }).then(function () {
          for (let i = 0; i < chunk.length; i++) {
            lkgInflight.delete(chunk[i]);
          }
          scheduleLkgScan();
        });
      });
    });
  }

  function armLkgBootstrap() {
    lkgBootstrapLeft = 24;
    if (lkgBootstrapId !== null) {
      return;
    }
    lkgBootstrapId = window.setInterval(function () {
      scheduleLkgScan();
      if (--lkgBootstrapLeft <= 0) {
        window.clearInterval(lkgBootstrapId);
        lkgBootstrapId = null;
      }
    }, 500);
  }

  function hookLkgHistory() {
    if (lkgHistoryHooked) {
      return;
    }
    lkgHistoryHooked = true;
    const origPush = history.pushState;
    const origReplace = history.replaceState;
    history.pushState = function () {
      const result = origPush.apply(this, arguments);
      armLkgBootstrap();
      scheduleLkgScan();
      return result;
    };
    history.replaceState = function () {
      const result = origReplace.apply(this, arguments);
      armLkgBootstrap();
      scheduleLkgScan();
      return result;
    };
    window.addEventListener('popstate', function () {
      armLkgBootstrap();
      scheduleLkgScan();
    });
  }

  function initLkgBadges() {
    const body = document.body;
    if (!body) {
      return;
    }
    watchLkgRoot(body);
    hookLkgHistory();
    armLkgBootstrap();
    scheduleLkgScan();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      init();
      initLkgBadges();
    });
  } else {
    init();
    initLkgBadges();
  }
})();
