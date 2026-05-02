// ==UserScript==
// @name         Jira ticket linkifier for NuGerrit
// @namespace    https://github.com/script-click-jira
// @version      1.2.1
// @description  Linkify Jira keys in the change commit message / description only (NuGerrit PolyGerrit). Uses @include regex so deep paths like /c/.../+/... match (plain @match path * does not).
// @include      /^https:\/\/nugerrit\.ntnxdpro\.com(?:\/.*)?$/
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const JIRA_BASE = 'https://jira.nutanix.com/browse/';
  const TICKET_RE = /\b[A-Z]{2,}-\d+\b/g;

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
    TICKET_RE.lastIndex = 0;
    let m;
    while ((m = TICKET_RE.exec(text)) !== null) {
      if (m.index > lastIndex) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
      }
      const key = m[0];
      const a = document.createElement('a');
      a.href = JIRA_BASE + key;
      a.textContent = key;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('data-jira-linkified', '1');
      frag.appendChild(a);
      lastIndex = m.index + key.length;
    }
    if (lastIndex < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex)));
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
