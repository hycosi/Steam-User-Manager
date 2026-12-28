/* Packaged MAIN-world content script: no inline scripts, eval or remote code. */
(() => {
  'use strict';
  const C = globalThis.SUMCore, MANAGED = Symbol.for('SUM:managed');
  // A sandboxed document has no storage or cookies to isolate.
  if (window.origin === 'null') return;
  const define = (target, name, descriptor) => Object.defineProperty(target, name, {configurable: true, ...descriptor});
  // about:blank, srcdoc and blob: documents share the origin of the page that created them: use its isolated data.
  if (!/^https?:$/.test(location.protocol)) {
    try {
      const owner = parent !== window ? parent : opener;
      if (owner?.[MANAGED] !== true) return;
      for (const name of ['localStorage', 'sessionStorage']) define(window, name, {get: () => owner[name]});
      define(document, 'cookie', {get: () => owner.document.cookie, set: value => { owner.document.cookie = value; }});
      define(window, MANAGED, {value: true});
    } catch {} // The creator belongs to another origin.
    return;
  }
  let installed = false, ready = false, jar = [], stores;
  const pending = [];
  const startupWrites = [];
  const send = payload => {
    if (!ready && payload.type !== 'sum:ready') startupWrites.push(payload);
    else window.postMessage({channel: 'SUM:page', payload}, location.origin);
  };
  function storageProxy(name, initial) {
    const values = Object.assign(Object.create(null), initial);
    const change = (event, key, value) => {
      const payload = {type: 'sum:storage', storage: name, event, key, value};
      pending.push(payload);
      send(payload);
    };
    const write = (key, value) => {
      key = String(key); value = String(value);
      const copy = {...values, [key]: value};
      if (JSON.stringify(copy).length > 5 * 1024 * 1024) throw new DOMException('The account storage quota has been exceeded.', 'QuotaExceededError');
      values[key] = value;
      change('setItem', key, value);
    };
    const methods = {
      getItem: key => Object.hasOwn(values, String(key)) ? values[String(key)] : null,
      setItem: write,
      removeItem: key => { key = String(key); delete values[key]; change('removeItem', key); },
      clear: () => { for (const key of Object.keys(values)) delete values[key]; change('clear'); },
      key: index => Object.keys(values)[Number(index) >>> 0] ?? null
    };
    const proxy = new Proxy(values, {
      get: (target, key) => key === 'length' ? Object.keys(values).length :
        key === Symbol.toStringTag ? 'Storage' : Object.hasOwn(methods, key) ? methods[key] : target[key],
      set: (target, key, value) => { write(key, value); return true; },
      deleteProperty: (target, key) => { methods.removeItem(key); return true; },
      defineProperty: (target, key, descriptor) => {
        if ('value' in descriptor) write(key, descriptor.value);
        return true;
      }
    });
    define(window, name, {get: () => proxy});
    return values;
  }
  function apply(snapshot) {
    jar = snapshot.cookies || [];
    if (!installed) {
      installed = true;
      define(window, MANAGED, {value: true});
      stores = {
        localStorage: storageProxy('localStorage', snapshot.localStorage),
        sessionStorage: storageProxy('sessionStorage', snapshot.sessionStorage)
      };
      define(document, 'cookie', {
        get: () => C.cookiesFor(jar, location.href, true).map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
        set: value => {
          const cookie = C.parseCookie(String(value), location.href, true);
          if (C.putCookie(jar, cookie, true)) send({type: 'sum:cookie', value: String(value)});
        }
      });
      // Install before native new-tab navigation to prevent an unbound first request.
      const navigate = event => {
        if (!ready) return;
        if (event.defaultPrevented || event.altKey || (event.type === 'auxclick' && event.button !== 1)) return;
        const anchor = event.target.closest?.('a[href]');
        if (!anchor || !C.isSteamURL(anchor.href)) return;
        if (event.button === 1 || event.ctrlKey || event.metaKey || anchor.target === '_blank') {
          event.preventDefault();
          send({type: 'sum:open', url: anchor.href, active: event.shiftKey || anchor.target === '_blank'});
        }
      };
      document.addEventListener('click', navigate);
      document.addEventListener('auxclick', navigate);
    } else {
      for (const name of Object.keys(stores)) {
        for (const key of Object.keys(stores[name])) delete stores[name][key];
        Object.assign(stores[name], snapshot[name]);
      }
      // A response to an earlier write must not hide a later local write.
      for (const item of pending) {
        const values = stores[item.storage];
        if (item.event === 'clear') for (const key of Object.keys(values)) delete values[key];
        if (item.event === 'setItem') values[item.key] = item.value;
        if (item.event === 'removeItem') delete values[item.key];
      }
    }
  }
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'SUM:extension') return;
    const {snapshot, ack} = event.data;
    if (ack) pending.shift();
    // Ordinary Steam tabs get no snapshot and are never touched.
    if (!snapshot) return;
    if (ready) return apply(snapshot);
    ready = true;
    const writes = currentWrites(snapshot);
    pending.push(...writes.filter(item => item.type === 'sum:storage'));
    apply(snapshot);
    for (const item of writes) {
      if (item.type === 'sum:cookie') C.putCookie(jar, C.parseCookie(item.value, location.href, true), true);
      send(item);
    }
  });
  // Until its snapshot arrives the page sees empty storage, so a value it wrote for a key that turns out
  // to exist is only a default. Keep the saved value unless the page removed that key first.
  function currentWrites(snapshot) {
    const cleared = {localStorage: new Set(), sessionStorage: new Set()}, all = new Set();
    pending.length = 0;
    return startupWrites.splice(0).filter(item => {
      if (item.type === 'sum:cookie') {
        const cookie = C.parseCookie(item.value, location.href, true);
        return cookie && !(C.live(cookie) && snapshot.cookies.some(saved => saved.name === cookie.name));
      }
      if (item.type !== 'sum:storage') return true;
      if (item.event === 'clear') all.add(item.storage);
      if (item.event === 'removeItem') cleared[item.storage].add(item.key);
      return item.event !== 'setItem' || all.has(item.storage) || cleared[item.storage].has(item.key) ||
        !Object.hasOwn(snapshot[item.storage], item.key);
    });
  }
  // The marker arrives with the response of every isolated tab. Fail closed there: the page must never read
  // the browser's own session before its snapshot arrives. A response without the marker (for example, from a
  // service worker) is isolated as soon as the snapshot arrives.
  const marked = performance.getEntriesByType('navigation')[0]?.serverTiming?.some(entry => entry.name === C.MARKER);
  if (marked) apply({cookies: [], localStorage: {}, sessionStorage: {}});
  send({type: 'sum:ready'});
})();
