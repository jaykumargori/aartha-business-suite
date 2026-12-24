/*
 * AARTHA event bridge for Chrome Manifest V3.
 * MV3 extension pages reject inline event handlers. The existing UI uses
 * onclick/oninput/onchange attributes in generated HTML. This bridge moves
 * those handlers into delegated listeners and executes only a constrained
 * allow-listed call-expression subset (no eval / Function constructor).
 */
(() => {
  'use strict';
  const EVENT_ATTRS = {
    click: 'onclick',
    input: 'oninput',
    change: 'onchange',
    submit: 'onsubmit',
    keydown: 'onkeydown'
  };
  const DATA_ATTRS = {
    click: 'data-aartha-click',
    input: 'data-aartha-input',
    change: 'data-aartha-change',
    submit: 'data-aartha-submit',
    keydown: 'data-aartha-keydown'
  };

  function captureElement(el) {
    if (!(el instanceof Element)) return;
    for (const [type, attr] of Object.entries(EVENT_ATTRS)) {
      if (el.hasAttribute(attr)) {
        const source = el.getAttribute(attr) || '';
        el.setAttribute(DATA_ATTRS[type], source);
        el.removeAttribute(attr);
      }
    }
  }

  function scanTree(root) {
    if (!(root instanceof Element || root instanceof Document)) return;
    if (root instanceof Element) captureElement(root);
    root.querySelectorAll?.('[onclick],[oninput],[onchange],[onsubmit],[onkeydown]').forEach(captureElement);
  }

  function splitTopLevel(source, delimiter) {
    const result = [];
    let start = 0, quote = '', escaped = false, depth = 0;
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === quote) quote = '';
        continue;
      }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth--;
      else if (c === delimiter && depth === 0) { result.push(source.slice(start, i).trim()); start = i + 1; }
    }
    result.push(source.slice(start).trim());
    return result.filter(Boolean);
  }

  function parseArgument(token, element, event) {
    const value = token.trim();
    if (value === 'this') return element;
    if (value === 'event') return event;
    if (value === 'this.value') return element.value;
    if (value === 'this.checked') return !!element.checked;
    if (value === 'this.textContent') return element.textContent;
    if (value === 'this.dataset.value') return element.dataset.value || '';
    if (value === 'true') return true;
    if (value === 'false') return false;
    if (value === 'null') return null;
    if (value === 'undefined') return undefined;
    if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(value)) return Number(value);
    if ((value[0] === "'" && value[value.length - 1] === "'") ||
        (value[0] === '"' && value[value.length - 1] === '"')) {
      const quote = value[0];
      return value.slice(1, -1)
        .replace(/\\\\/g, '\\')
        .replace(quote === "'" ? /\\'/g : /\\"/g, quote);
    }
    throw new Error('Unsupported AARTHA event argument: ' + value);
  }

  function runStatement(statement, element, event) {
    const s = statement.trim().replace(/^return\s+/, '').trim();
    if (!s) return;

    // The only direct DOM operations used by the approved AARTHA templates.
    if (s === "this.closest('tr').remove()" || s === 'this.closest("tr").remove()') {
      element.closest('tr')?.remove();
      return;
    }
    if (s === 'this.parentElement.remove()') {
      element.parentElement?.remove();
      return;
    }

    const match = s.match(/^([A-Za-z_$][\w$]*)\s*\((.*)\)$/s);
    if (!match) throw new Error('Unsupported AARTHA event action: ' + s);
    const functionName = match[1];
    const fn = window[functionName];
    if (typeof fn !== 'function') throw new Error('AARTHA action is not available: ' + functionName);
    const rawArgs = match[2].trim();
    const args = rawArgs ? splitTopLevel(rawArgs, ',').map(x => parseArgument(x, element, event)) : [];
    fn(...args);
  }

  function dispatch(type, event) {
    const dataAttr = DATA_ATTRS[type];
    let element = event.target instanceof Element ? event.target.closest(`[${dataAttr}], [${EVENT_ATTRS[type]}]`) : null;
    if (!element) return;
    // Catch attributes added immediately before a user event, before the observer runs.
    captureElement(element);
    const code = element.getAttribute(dataAttr);
    if (!code) return;
    if (type === 'submit') event.preventDefault();
    try {
      for (const statement of splitTopLevel(code, ';')) runStatement(statement, element, event);
    } catch (error) {
      console.error('AARTHA action failed:', error, code);
      if (typeof window.toast === 'function') window.toast(error.message || 'Action failed.', true);
    }
  }

  scanTree(document.documentElement);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'childList') {
        record.addedNodes.forEach(node => { if (node instanceof Element) scanTree(node); });
      } else if (record.type === 'attributes' && record.target instanceof Element) {
        captureElement(record.target);
      }
    }
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: Object.values(EVENT_ATTRS)
  });

  document.addEventListener('click', event => dispatch('click', event), false);
  document.addEventListener('input', event => dispatch('input', event), false);
  document.addEventListener('change', event => dispatch('change', event), false);
  document.addEventListener('submit', event => dispatch('submit', event), false);
  document.addEventListener('keydown', event => dispatch('keydown', event), false);
  window.AARTHA_EXTENSION_BUILD = window.AARTHA_RELEASE.version;
})();
