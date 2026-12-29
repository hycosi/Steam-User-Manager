'use strict';
importScripts('i18n.js', 'core.js', 'backup.js', 'vault.js', 'jsbn.js', 'rsa.js');
const C = SUMCore, I = SUMI18n, V = SUMVault;
const t = (key, vars) => I.t(key, vars);
const steamPatterns = C.domains.map(domain => `https://*.${domain}/*`);
let accounts = {}, ids = {}, tabAccounts = {}, auth = null, lastAuth = null;
let activeBrowserAccount = null, offset = 0, synced = null, activeRequest = null, changingBrowserCookies = false, retryAuth = null;
let requestQueue = Promise.resolve(), ruleQueue = Promise.resolve(), switchQueue = Promise.resolve();
let pollTimer, polling = false;
let backupQueue = Promise.resolve();
const requestOwners = new Map();
// Account data is written to disk only inside this vault. `vaultKey` is null while it is locked or not set up.
let vault = null, vaultKey = null, legacyAccounts = 0;
// `timeout` is in minutes, 0 keeps SUM open until the browser closes. `pin` holds the key derived from the PIN, never the PIN itself.
const DEFAULT_SETTINGS = {timeout: 0, pin: null}, TIMEOUTS = [0, 5, 15, 30, 60, 240];
let settings = DEFAULT_SETTINGS;
let saveQueue = Promise.resolve(), queuedSave = null, vaultQueue = Promise.resolve();
const PLAINTEXT_KEYS = ['accounts', 'ids', 'activeBrowserAccount'];
const CONSENT_VERSION = 1;
const notify = message => chrome.runtime.sendMessage(message).catch(() => {});
// Calls made while a write is waiting share it: the state is read when the write starts.
function save() {
  if (!vaultKey) return Promise.resolve(); // Never replace a locked vault with empty data.
  if (!queuedSave) {
    queuedSave = saveQueue.then(async () => {
      queuedSave = null;
      if (!vaultKey) return;
      const sealed = await V.seal({accounts, ids, activeBrowserAccount, settings}, vaultKey, vault);
      await chrome.storage.local.set({vault: sealed});
    });
    saveQueue = queuedSave.catch(() => {});
  }
  return queuedSave;
}
const saveSession = () => chrome.storage.session.set({tabAccounts, auth, lastAuth, offset, retryAuth});

function updateRules() {
  const run = async () => {
    const rules = [];
    for (const id of new Set(Object.values(tabAccounts))) {
      if (!accounts[id]) continue;
      const tabIds = Object.keys(tabAccounts).filter(tab => tabAccounts[tab] === id).map(Number);
      rules.push(...C.cookieRules(accounts[id].cookies, {tabIds}, rules.length + 1));
    }
    if (activeRequest && accounts[activeRequest]) {
      rules.push(...C.cookieRules(accounts[activeRequest].cookies,
        {tabIds: [-1], initiatorDomains: [chrome.runtime.id]}, rules.length + 1));
      rules.push({id: rules.length + 1, priority: 1, action: {type: 'modifyHeaders', requestHeaders: [
        {header: 'origin', operation: 'set', value: 'https://steamcommunity.com'},
        {header: 'referer', operation: 'set', value: 'https://steamcommunity.com/'}
      ]}, condition: {tabIds: [-1], initiatorDomains: [chrome.runtime.id], requestDomains: C.domains}});
    }
    const existing = await chrome.declarativeNetRequest.getSessionRules();
    await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: existing.map(rule => rule.id), addRules: rules});
  };
  const result = ruleQueue.then(run);
  ruleQueue = result.catch(error => console.error('Session rules:', error.message));
  return result;
}

// Puts decrypted (or not yet encrypted, version 0.3.0 and older) data into memory.
function loadAccounts(data) {
  accounts = data.accounts || {};
  ids = data.ids || {};
  settings = {...DEFAULT_SETTINGS, ...data.settings};
  activeBrowserAccount = accounts[data.activeBrowserAccount] ? data.activeBrowserAccount : null;
  for (const [id, account] of Object.entries(accounts)) {
    account.cookies = (account.cookies || []).filter(cookie => C.live(cookie) &&
      C.domains.some(domain => C.domainMatches(cookie.domain.replace(/^\./, ''), domain)));
    account.urls ||= [];
    account.storage ||= {local: {}, session: {}};
    account.storage.local ||= {};
    account.storage.session ||= {};
    if (account.accountid) ids[account.accountid] = id;
  }
  for (const [accountid, id] of Object.entries(ids)) if (!accounts[id]) delete ids[accountid];
}
// Tab ids are reused after a browser restart: drop sessionStorage of tabs that no longer exist.
function dropStaleSessions() {
  for (const [id, account] of Object.entries(accounts)) for (const key of Object.keys(account.storage.session)) {
    if (tabAccounts[key.slice(0, key.indexOf(':'))] !== id) delete account.storage.session[key];
  }
}
const ready = (async () => {
  await chrome.storage.local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'});
  const [local, session, tabs] = await Promise.all([
    chrome.storage.local.get(['vault', 'accounts', 'language']),
    chrome.storage.session.get(['vaultKey', 'tabAccounts', 'auth', 'lastAuth', 'offset', 'retryAuth']), chrome.tabs.query({})
  ]);
  I.setLang(local.language ?? I.detectLang());
  vault = local.vault || null;
  if (!vault) legacyAccounts = Object.values(local.accounts || {}).filter(account => account.accountid).length;
  // The key outlives the worker, but not the browser session.
  const data = vault && session.vaultKey ? await V.open(vault, session.vaultKey) : null;
  if (data) {
    vaultKey = session.vaultKey;
    vault = {...vault, iv: undefined, data: undefined};
    loadAccounts(data);
    tabAccounts = Object.fromEntries(Object.entries(session.tabAccounts || {})
      .filter(([tab, id]) => tabs.some(item => item.id === Number(tab)) && accounts[id]));
    auth = session.auth || null;
    retryAuth = session.retryAuth || null;
    lastAuth = session.lastAuth || null;
    dropStaleSessions();
  }
  offset = session.offset || 0;
  await updateRules();
  if (auth) schedulePoll();
  if (vaultKey && settings.timeout && !await chrome.alarms.get('sum-lock')) armAutoLock();
})();

const vaultStatus = () => vaultKey ? 'open' : vault ? 'locked' : 'setup';
// Vault commands change the key and all accounts at once, so they run one at a time.
function vaultTask(run) {
  const result = vaultQueue.then(run);
  vaultQueue = result.catch(() => {});
  return result;
}
function checkNewPassword(password) {
  if (typeof password !== 'string' || password.length < V.MIN_PASSWORD) throw new Error(t('vault.passwordTooShort', {count: V.MIN_PASSWORD}));
  if (password.length > V.MAX_PASSWORD) throw new Error(t('vault.passwordTooLong'));
}
// The PIN does not encrypt accounts. It encrypts the vault key, in browser memory or, if the PIN has to work after a restart, on disk.
async function storePin() {
  const {pin} = settings, target = pin && (pin.restart ? 'session' : 'local');
  const sealed = pin && {...await V.seal(vaultKey, pin.key, pin), failures: 0};
  for (const area of ['session', 'local']) if (area !== target) await chrome.storage[area].remove('pin');
  if (target) await chrome.storage[target].set({pin: sealed});
}
async function storedPin() {
  for (const area of [chrome.storage.session, chrome.storage.local]) {
    const {pin} = await area.get('pin');
    if (V.valid(pin) && pin.failures < V.PIN_ATTEMPTS) return {area, pin};
  }
  return null;
}
async function keyFromPin(value) {
  const stored = await storedPin();
  if (!stored) throw new Error(t('vault.pinUnavailable'));
  // Counted before the check, so stopping the worker does not give extra attempts.
  const {area, pin} = stored, failures = pin.failures + 1;
  await area.set({pin: {...pin, failures}});
  const key = await V.open(pin, await V.derive(String(value), pin));
  if (typeof key === 'string') return key;
  if (failures < V.PIN_ATTEMPTS) throw new Error(t('vault.wrongPin', {count: V.PIN_ATTEMPTS - failures}));
  await area.remove('pin');
  throw new Error(t('vault.pinBlocked'));
}
async function changeSettings(change) {
  if (!vaultKey) throw new Error(t('vault.locked'));
  const previous = settings;
  settings = {...settings, ...change};
  try { await save(); await storePin(); }
  catch (error) { settings = previous; throw error; }
  armAutoLock();
}
async function setPin(value, restart) {
  if (!vaultKey) throw new Error(t('vault.locked'));
  if (value === null) return changeSettings({pin: null});
  if (typeof value !== 'string' || value.length < V.MIN_PIN) throw new Error(t('vault.pinTooShort', {count: V.MIN_PIN}));
  if (value.length > V.MAX_PASSWORD) throw new Error(t('vault.passwordTooLong'));
  const header = V.header();
  await changeSettings({pin: {...header, key: await V.derive(value, header), restart: restart !== false}});
}
// Starts the countdown again. Called when the user does something in SUM and when an isolated tab closes.
function armAutoLock() {
  const done = vaultKey && settings.timeout ? chrome.alarms.create('sum-lock', {delayInMinutes: settings.timeout}) : chrome.alarms.clear('sum-lock');
  done.catch(console.error);
}
// Locking closes isolated tabs, so it never happens on its own while the user has one open.
async function autoLock() {
  if (Object.keys(tabAccounts).length || auth) return armAutoLock();
  await lockVault();
}
async function openVault(key, data) {
  await chrome.storage.session.set({vaultKey: key});
  vaultKey = key;
  vault = {...vault, iv: undefined, data: undefined};
  legacyAccounts = 0;
  loadAccounts(data);
  dropStaleSessions();
  await chrome.storage.local.remove(PLAINTEXT_KEYS);
  await syncBrowserSession().catch(console.error);
  await save(); await updateRules();
  // Also makes the PIN available again after the master password was needed.
  await storePin().catch(console.error);
  armAutoLock();
  await notify({type: 'vault'});
}
async function setupVault(password, consent) {
  if (vault) throw new Error(t('vault.alreadySet'));
  checkNewPassword(password);
  if (consent !== true) throw new Error(t('vault.consentRequired'));
  const legacy = await chrome.storage.local.get(PLAINTEXT_KEYS);
  const data = {accounts: legacy.accounts || {}, ids: legacy.ids || {}, activeBrowserAccount: legacy.activeBrowserAccount || null};
  const header = V.header(), key = await V.derive(password, header);
  await chrome.storage.local.set({vault: await V.seal(data, key, header), consent: {version: CONSENT_VERSION, acceptedAt: Date.now()}});
  // openVault() deletes the unencrypted originals: first make sure the written vault can be read back.
  const written = (await chrome.storage.local.get('vault')).vault, restored = await V.open(written, key);
  if (JSON.stringify(restored) !== JSON.stringify(data)) {
    await chrome.storage.local.remove(['vault', 'consent']);
    throw new Error(t('vault.writeFailed'));
  }
  vault = written;
  await openVault(key, restored);
}
async function unlockVault({password, pin}) {
  if (vaultKey) return;
  // Memory only holds the header of a vault that was open before: later writes went straight to disk.
  vault = (await chrome.storage.local.get('vault')).vault || null;
  if (!vault) throw new Error(t('vault.notSet'));
  if (!V.valid(vault)) throw new Error(t('vault.damaged'));
  const withPin = pin !== undefined;
  const key = withPin ? await keyFromPin(pin) : await V.derive(String(password || ''), vault), data = await V.open(vault, key);
  if (!data) throw new Error(t(withPin ? 'vault.pinUnavailable' : 'vault.wrongPassword'));
  await openVault(key, data);
}
async function changeVaultPassword(current, password) {
  if (!vaultKey) throw new Error(t('vault.locked'));
  if (await V.derive(String(current || ''), vault) !== vaultKey) throw new Error(t('vault.wrongPassword'));
  checkNewPassword(password);
  const header = V.header(), key = await V.derive(password, header), previous = {vault, vaultKey};
  // A queued write reads the key when it starts, so the new header and key must change together.
  vault = header; vaultKey = key;
  try { await save(); }
  catch (error) { ({vault, vaultKey} = previous); throw error; }
  await chrome.storage.session.set({vaultKey: key});
  await storePin(); // The PIN has to open the new key.
}
// Isolated tabs cannot keep their session without the accounts, so they are closed first.
async function closeVault() {
  await Promise.all([switchQueue, backupQueue]);
  await cancelAuth();
  for (const tab of Object.keys(tabAccounts)) await chrome.tabs.remove(Number(tab)).catch(() => {});
  await save();
  vaultKey = null;
  accounts = {}; ids = {}; tabAccounts = {}; activeBrowserAccount = null;
  auth = null; retryAuth = null; lastAuth = null; settings = DEFAULT_SETTINGS;
  armAutoLock();
  await chrome.storage.session.remove('vaultKey');
  await saveSession(); await updateRules();
}
async function lockVault() {
  if (!vaultKey) return;
  await closeVault();
  await notify({type: 'vault'});
}
async function eraseVault() {
  if (vaultKey) await closeVault();
  await saveQueue;
  await chrome.storage.local.remove(['vault', 'consent', 'pin', ...PLAINTEXT_KEYS]);
  await chrome.storage.session.remove('pin');
  vault = null; legacyAccounts = 0;
  await notify({type: 'vault'});
}

// Observers see the original response headers; DNR subsequently removes Set-Cookie
// so a managed tab cannot overwrite the browser's normal Steam session.
chrome.webRequest.onBeforeRequest.addListener(details => {
  const requestAccount = activeRequest;
  ready.then(() => {
    const owner = tabAccounts[details.tabId] ||
      (details.tabId === -1 && details.initiator === chrome.runtime.getURL('').slice(0, -1) ? requestAccount : null);
    if (owner) requestOwners.set(details.requestId, owner);
  });
}, {urls: steamPatterns});
chrome.webRequest.onHeadersReceived.addListener(details => {
  ready.then(() => {
  const owner = requestOwners.get(details.requestId) || tabAccounts[details.tabId];
  if (!owner || !accounts[owner]) return;
  let changed = false;
  const redirect = details.statusCode >= 300 && details.statusCode < 400;
  for (const header of details.responseHeaders || []) {
    if (header.name.toLowerCase() === 'set-cookie') {
      const cookie = C.parseCookie(header.value, details.url);
      if (cookie && C.isLoginCookie(cookie)) {
        // The next hop still carried the old cookie, so its answer must not sign the renewed session out.
        if (!C.live(cookie) && renewedLogins.has(details.requestId)) continue;
        if (C.live(cookie) && redirect && details.type === 'main_frame' && tabAccounts[details.tabId]) renewedLogins.add(details.requestId);
      }
      changed = C.putCookie(accounts[owner].cookies, cookie) || changed;
    }
  }
  if (changed) {
    save().catch(console.error);
    updateRules().catch(console.error);
    syncTabs(owner);
  }
  }).catch(console.error);
}, {urls: steamPatterns}, ['responseHeaders', 'extraHeaders']);
// A redirect is followed before the rules receive the cookie it set. When Steam renews a login this way, the page
// that follows was requested with the old one: load it again, at most once in a while so it can never loop.
const renewedLogins = new Set(), reloadedTabs = new Map();
chrome.webRequest.onResponseStarted.addListener(details => {
  ready.then(async () => {
    if (!renewedLogins.has(details.requestId) || details.type !== 'main_frame' || details.method !== 'GET' || details.statusCode >= 300) return;
    if (Date.now() - (reloadedTabs.get(details.tabId) || 0) < 30000) return;
    reloadedTabs.set(details.tabId, Date.now());
    await ruleQueue;
    if (tabAccounts[details.tabId]) await chrome.tabs.update(details.tabId, {url: details.url});
  }).catch(console.error);
}, {urls: steamPatterns});
for (const event of [chrome.webRequest.onCompleted, chrome.webRequest.onErrorOccurred]) {
  event.addListener(details => {
    ready.then(() => { requestOwners.delete(details.requestId); renewedLogins.delete(details.requestId); });
  }, {urls: steamPatterns});
}

const knownSteamErrors = new Set(['3', '5', '10', '16', '18', '20', '27', '65', '71', '84', '87', '88']);
// NoConnection, Busy, Timeout and ServiceUnavailable arrive as HTTP 200 with an x-eresult header.
const transientResults = ['3', '10', '16', '20'];
// Network trouble and server-side failures may pass on their own; `transient` lets callers retry.
const transientError = message => Object.assign(new Error(message), {transient: true});
function steamRequest(id, value, body) {
  const run = async () => {
    if (!C.isSteamURL(value)) throw new Error(t('bg.outsideSteam'));
    activeRequest = id;
    try {
      await updateRules();
      const response = await fetch(value, {
        method: body === undefined ? 'GET' : 'POST', credentials: 'omit', cache: 'no-store',
        headers: body === undefined ? {} : {'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'},
        body: body === undefined ? undefined : new URLSearchParams(body).toString(),
        signal: AbortSignal.timeout(25000)
      }).catch(() => { throw transientError(t('bg.noConnection')); });
      const text = await response.text().catch(() => { throw transientError(t('bg.connectionDropped')); });
      await ruleQueue;
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      const result = response.headers.get('x-eresult');
      if (!response.ok || (result && result !== '1')) {
        const endpoint = new URL(value).pathname.replace(/\/$/, '');
        const code = `HTTP ${response.status}${result ? `, EResult ${result}` : ''}`;
        const message = data?.message || data?.response?.extended_error_message ||
          (knownSteamErrors.has(result) ? `${t(`steam.err.${result}`)} (${code})` : t('bg.steamError', {endpoint, code}));
        throw response.status >= 500 || response.status === 429 || transientResults.includes(result) ?
          transientError(message) : new Error(message);
      }
      return data;
    } finally {
      activeRequest = null;
      await updateRules();
    }
  };
  const result = requestQueue.then(run);
  requestQueue = result.catch(() => {});
  return result;
}
const api = async (method, params, get = false) => {
  const url = `https://api.steampowered.com/IAuthenticationService/${method}/v1/`;
  // Steam's service API expects structured messages. Passing device_details as
  // an ordinary form string produces HTTP 400 before credentials are evaluated.
  const input = {input_json: JSON.stringify(params)};
  const data = await steamRequest(auth?.id || null, get ? `${url}?${new URLSearchParams(input)}` : url,
    get ? undefined : input);
  if (!data || typeof data !== 'object' || !data.response) throw new Error(t('bg.unexpectedAuth'));
  return data.response;
};
async function syncTime() {
  // `offset` is relative to the system clock, so it is only reusable while that clock ran steadily.
  if (synced) {
    const elapsed = performance.now() - synced.steady;
    if (elapsed < 10 * 60 * 1000 && Math.abs(Date.now() - synced.clock - elapsed) < 1000) return;
  }
  const data = await steamRequest(null, 'https://api.steampowered.com/ITwoFactorService/QueryTime/v1/', {});
  if (data?.response?.server_time) {
    offset = Number(data.response.server_time) - Date.now() / 1000;
    synced = {clock: Date.now(), steady: performance.now()};
    await saveSession();
  }
}
const steamTime = () => Math.floor(Date.now() / 1000 + offset);

function syncTabs(id) {
  for (const [tab, owner] of Object.entries(tabAccounts)) if (owner === id) {
    chrome.tabs.sendMessage(Number(tab), {type: 'sum:refresh'}).catch(() => {});
  }
}
async function openAccountTab(id, url = 'https://steamcommunity.com/my/', active = true) {
  if (!accounts[id]) throw new Error(t('bg.accountNotFound'));
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw new Error(t('bg.invalidUrl'));
  // Bind and install rules BEFORE the first network request.
  const tab = await chrome.tabs.create({url: 'about:blank', active});
  if (C.isSteamURL(url)) {
    tabAccounts[tab.id] = id;
    try { await saveSession(); await updateRules(); }
    catch (error) { delete tabAccounts[tab.id]; await chrome.tabs.remove(tab.id); throw error; }
  }
  await chrome.tabs.update(tab.id, {url});
  return tab;
}
chrome.tabs.onRemoved.addListener(tabId => {
  ready.then(async () => {
    const account = accounts[tabAccounts[tabId]];
    if (account) {
      for (const key of Object.keys(account.storage.session)) if (key.startsWith(`${tabId}:`)) delete account.storage.session[key];
      await save();
    }
    if (tabAccounts[tabId]) armAutoLock();
    delete tabAccounts[tabId]; reloadedTabs.delete(tabId); await saveSession(); await updateRules();
  }).catch(console.error);
});
chrome.tabs.onCreated.addListener(tab => {
  if (tab.openerTabId == null) return;
  ready.then(async () => {
    const id = tabAccounts[tab.openerTabId];
    if (id && (!tab.pendingUrl || C.isSteamURL(tab.pendingUrl) || tab.pendingUrl === 'about:blank')) {
      tabAccounts[tab.id] = id;
      await saveSession();
      await updateRules();
    }
  }).catch(console.error);
});
// Chromium's id for the regular (not incognito) cookie store.
const REGULAR_STORE = '0';
async function browserCookieChanged({cookie, removed, cause}) {
  // An 'overwrite' removal is always followed by the event that sets the new value.
  if (!vaultKey || changingBrowserCookies || cause === 'overwrite' || cookie.storeId !== REGULAR_STORE) return;
  if (!C.domains.some(domain => C.domainMatches(cookie.domain.replace(/^\./, ''), domain))) return;
  // Signing out in an ordinary tab only ends the browser's session, not the saved one.
  if (removed && C.isLoginCookie(cookie)) return;
  const owner = removed ? null : C.cookieOwner(cookie), active = accounts[activeBrowserAccount];
  if (owner && owner !== active?.steamid) return adoptBrowserSession(owner);
  if (!active) return;
  C.putCookie(active.cookies, removed ? {...cookie, session: false, expirationDate: 0} : cookie);
  await save(); await updateRules(); syncTabs(activeBrowserAccount);
}
chrome.cookies.onChanged.addListener(change => {
  ready.then(() => browserCookieChanged(change)).catch(console.error);
});
// Someone signed in to a different Steam account in an ordinary tab. Its cookies must not
// replace the session of the account that was selected before.
async function adoptBrowserSession(steamid) {
  const id = Object.keys(accounts).find(key => accounts[key].steamid === steamid) || null;
  if (activeBrowserAccount === id) return;
  activeBrowserAccount = id;
  if (id) mergeBrowserCookies(accounts[id], await browserCookies());
  await save(); await updateRules();
  if (id) syncTabs(id);
  await notify({type: 'active', id: accounts[id]?.accountid || null});
}
function mergeBrowserCookies(account, cookies) {
  for (const cookie of cookies) {
    if ((C.cookieOwner(cookie) || account.steamid) !== account.steamid) continue;
    // Isolated tabs renew the saved login too: do not go back to an older token.
    const saved = C.isLoginCookie(cookie) && account.cookies.find(item => item.name === cookie.name &&
      item.domain.replace(/^\./, '') === cookie.domain.replace(/^\./, '') && item.path === cookie.path);
    if (saved && C.tokenExpiry(saved) > C.tokenExpiry(cookie)) continue;
    C.putCookie(account.cookies, cookie);
  }
}
// Changes made in ordinary tabs while the vault was locked were not observed.
async function syncBrowserSession() {
  const cookies = await browserCookies(), logins = cookies.filter(cookie => C.cookieOwner(cookie));
  const login = logins.find(cookie => cookie.name === 'steamLoginSecure' &&
    C.domainMatches('steamcommunity.com', cookie.domain, cookie.hostOnly)) || logins[0];
  if (!login) return; // Signing out only ends the browser's session.
  const active = accounts[activeBrowserAccount], owner = C.cookieOwner(login);
  if (owner === active?.steamid) mergeBrowserCookies(active, cookies);
  else await adoptBrowserSession(owner);
}
async function browserCookies() {
  return (await Promise.all(C.domains.map(domain => chrome.cookies.getAll({domain, storeId: REGULAR_STORE})))).flat();
}
function switchBrowser(id, reload = true) {
  const run = async () => {
    if (!accounts[id]) throw new Error(t('bg.accountNotFound'));
    const previous = await browserCookies();
    const previousOwner = activeBrowserAccount, leaving = accounts[previousOwner];
    if (leaving && previousOwner !== id) for (const cookie of previous) {
      if ((C.cookieOwner(cookie) || leaving.steamid) === leaving.steamid) C.putCookie(leaving.cookies, cookie);
    }
    changingBrowserCookies = true;
    async function removeCookies(items) {
      for (const cookie of items) await chrome.cookies.remove({
        url: `https://${cookie.domain.replace(/^\./, '')}${cookie.path}`, name: cookie.name,
        storeId: cookie.storeId, ...(cookie.partitionKey ? {partitionKey: cookie.partitionKey} : {})
      });
    }
    async function setCookies(items) {
      for (const cookie of items.filter(C.live)) {
        const details = {url: `https://${cookie.domain.replace(/^\./, '')}${cookie.path}`,
          name: cookie.name, value: cookie.value, path: cookie.path, secure: cookie.secure,
          httpOnly: cookie.httpOnly, sameSite: cookie.sameSite || 'unspecified'};
        if (!cookie.hostOnly) details.domain = cookie.domain;
        if (!cookie.session && cookie.expirationDate) details.expirationDate = cookie.expirationDate;
        if (cookie.partitionKey) details.partitionKey = cookie.partitionKey;
        const result = await chrome.cookies.set(details);
        if (!result) throw new Error(t('bg.cookieSetFailed'));
      }
    }
    try {
      await removeCookies(previous);
      await setCookies(accounts[id].cookies);
      activeBrowserAccount = id;
      await save();
    } catch (error) {
      await removeCookies(await browserCookies());
      await setCookies(previous);
      activeBrowserAccount = previousOwner;
      await save();
      throw error;
    } finally { changingBrowserCookies = false; }
    await notify({type: 'active', id: accounts[id].accountid});
    if (reload) for (const tab of await chrome.tabs.query({url: steamPatterns})) {
      if (!tabAccounts[tab.id]) await chrome.tabs.reload(tab.id);
    }
  };
  const result = switchQueue.then(run);
  switchQueue = result.catch(() => {});
  return result;
}

async function authStatus(data, login = auth?.account?.login) {
  lastAuth = {type: 'auth', login, data};
  await saveSession();
  await notify(lastAuth);
}
function schedulePoll() {
  clearTimeout(pollTimer);
  if (!auth?.client_id) return;
  chrome.alarms.create('sum-auth', {delayInMinutes: 0.5}).catch(console.error);
  pollTimer = setTimeout(() => pollAuth().catch(authError), Math.max(1000, (auth.interval || 5) * 1000));
}
async function cancelAuth() {
  clearTimeout(pollTimer);
  await chrome.alarms.clear('sum-auth');
  auth = null;
  retryAuth = null;
  lastAuth = null;
  await saveSession();
}
async function authError(error) {
  const login = auth?.account?.login;
  if (!login) return;
  const retry = {id: auth.id, account: auth.account};
  await cancelAuth();
  retryAuth = retry;
  await authStatus({success: false, message: error.message || t('bg.authFailed')}, login);
}
async function beginAuth(id, account, code) {
  await cancelAuth();
  // Approval may take minutes: remember only the edited fields and apply them to the record as it is by then.
  const changes = Object.fromEntries(['password', 'shared_secret', 'identity_secret', 'device_id']
    .filter(key => account[key] !== accounts[id]?.[key]).map(key => [key, account[key]]));
  auth = {id, account: structuredClone(account), changes, started: Date.now(), generation: crypto.randomUUID()};
  await saveSession();
  await authStatus({success: false, waiting: true, message: t('auth.connectingDots')});
  const current = auth;
  try {
    await syncTime().catch(() => {});
    const key = await api('GetPasswordRSAPublicKey', {account_name: account.login}, true);
    if (auth !== current) return;
    const encrypted = RSA.encrypt(account.password, RSA.getPublicKey(key.publickey_mod, key.publickey_exp));
    if (!encrypted) throw new Error(t('bg.encryptFailed'));
    const details = {device_friendly_name: 'Steam User Manager', platform_type: 2};
    const response = await api('BeginAuthSessionViaCredentials', {
      account_name: account.login, encrypted_password: encrypted, encryption_timestamp: key.timestamp,
      remember_login: true, persistence: 1, website_id: 'Community',
      device_details: details
    });
    if (auth !== current) return;
    if (!response.client_id || !response.request_id || !response.steamid) {
      throw new Error(response.extended_error_message || t('bg.authNoSession'));
    }
    Object.assign(auth, {client_id: response.client_id, request_id: response.request_id,
      steamid: response.steamid, interval: response.interval || 5, guards: response.allowed_confirmations || []});
    const guards = auth.guards.map(item => item.confirmation_type);
    auth.code_type = guards.includes(3) ? 3 : guards.includes(2) ? 2 : null;
    await saveSession();
    if (auth.code_type && (code || (auth.code_type === 3 && account.shared_secret))) {
      await submitCode(code || await C.authCode(account.shared_secret, steamTime()));
    } else if (auth.code_type) {
      await authStatus({success: false, type: auth.code_type === 3 ? 2 : 1,
        message: auth.code_type === 3 ? t('bg.promptGuardCode') : t('bg.promptEmailCode')});
    } else if (guards.includes(4) || guards.includes(5)) {
      await authStatus({success: false, waiting: true, message: t('bg.promptApprove')});
    } else if (!guards.includes(1) && guards.length) {
      throw new Error(t('bg.unsupportedGuard'));
    }
    schedulePoll();
    await pollAuth();
  } catch (error) { if (auth === current) await authError(error); }
}
async function submitCode(code) {
  code = code.trim();
  if (!auth?.client_id || !auth.code_type) throw new Error(t('bg.startAuthFirst'));
  const current = auth;
  if (!/^[a-z0-9]{5,7}$/i.test(code)) throw new Error(t('bg.invalidGuardCode'));
  await api('UpdateAuthSessionWithSteamGuardCode', {client_id: auth.client_id,
    steamid: auth.steamid, code, code_type: auth.code_type});
  if (auth !== current) return;
  await authStatus({success: false, waiting: true, message: t('bg.finishingAuth')});
  schedulePoll();
}
async function pollAuth() {
  await ready;
  if (!auth?.client_id || polling) return;
  polling = true;
  const current = auth;
  try {
    if (Date.now() - current.started > 5 * 60 * 1000) throw new Error(t('bg.authTimedOut'));
    let response;
    try { response = await api('PollAuthSessionStatus', {client_id: current.client_id, request_id: current.request_id}); }
    catch (error) {
      if (!error.transient) throw error;
      // A connection drop while the user approves the login must not cancel it.
      if (auth === current) schedulePoll();
      return;
    }
    if (auth !== current) return;
    if (response.new_client_id) current.client_id = response.new_client_id;
    if (response.refresh_token) await finishAuth(current, response.refresh_token);
    else { await saveSession(); schedulePoll(); }
  } catch (error) {
    if (auth === current) await authError(error);
  } finally { polling = false; }
}
async function finishAuth(current, refreshToken) {
  const id = current.id;
  // A temporary jar also allows adding an account without touching the browser's cookies.
  const previous = accounts[id];
  const account = previous ? {...previous, ...current.changes, cookies: [...previous.cookies]} : current.account;
  accounts[id] = account;
  const rollback = async () => {
    // Skip an account that was deleted meanwhile; keep links and site data written meanwhile.
    if (accounts[id] === account) {
      if (previous) accounts[id] = Object.assign(previous, {urls: account.urls, storage: account.storage});
      else delete accounts[id];
    }
    await save(); await updateRules();
  };
  const sessionid = Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('');
  try {
    const data = await steamRequest(id, 'https://login.steampowered.com/jwt/finalizelogin', {
      nonce: refreshToken, sessionid, redir: 'https://steamcommunity.com/login/home/?goto='
    });
    if (!Array.isArray(data.transfer_info) || !data.transfer_info.length) throw new Error(t('bg.noTransferInfo'));
    for (const transfer of data.transfer_info) {
      if (!C.isSteamURL(transfer.url) || !new URL(transfer.url).pathname.startsWith('/login/')) throw new Error(t('bg.unexpectedTransferUrl'));
      const result = await steamRequest(id, transfer.url, {...transfer.params, steamID: data.steamID || current.steamid});
      if (result?.result && Number(result.result) !== 1) throw new Error(t('bg.transferFailed'));
    }
    if (auth !== current) return await rollback();
    if (!account.cookies.some(cookie => cookie.name === 'steamLoginSecure' && C.domainMatches('steamcommunity.com', cookie.domain, cookie.hostOnly))) {
      throw new Error(t('bg.noSessionCookie'));
    }
    account.steamid = String(current.steamid);
    account.accountid = String(BigInt(account.steamid) - 76561197960265728n);
    account.device_id ||= `android:${(await C.sha1(account.steamid)).slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}`;
    for (const domain of ['steamcommunity.com', 'steampowered.com', 'steam.tv']) {
      C.putCookie(account.cookies, C.parseCookie(`sessionid=${sessionid}; Path=/; Secure; Domain=${domain}`, `https://${domain}/`));
    }
    ids[account.accountid] = id;
    await save(); await updateRules();
    if (activeBrowserAccount === id) {
      // Otherwise the browser's old cookies would replace the new session on the next switch.
      await switchBrowser(id, false).catch(() => { activeBrowserAccount = null; return save(); });
    }
    const login = account.login;
    await cancelAuth();
    await authStatus({success: true}, login);
    await updateProfile(id).catch(() => {});
  } catch (error) {
    await rollback();
    throw error;
  }
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'sum-auth') ready.then(pollAuth).catch(authError);
  if (alarm.name === 'sum-lock') ready.then(() => vaultTask(autoLock)).catch(console.error);
});
async function updateProfile(id) {
  const account = accounts[id];
  if (!account?.accountid) return null;
  const data = await steamRequest(id, `https://steamcommunity.com/miniprofile/${account.accountid}/json`);
  if (!data?.avatar_url) throw new Error(t('bg.profileUnavailable'));
  const profile = {avatar: data.avatar_url, name: data.persona_name, level: data.level};
  if (data.avatar_frame) profile.frame = data.avatar_frame;
  const video = data.profile_background?.['video/webm'] || data.profile_background?.['video/mp4'];
  if (video) profile.video = video;
  delete account.video; delete account.frame;
  Object.assign(account, profile);
  await save(); await notify({type: 'refresh', id: account.accountid, data: profile});
  return profile;
}
async function confirmationParams(account, tag) {
  if (!account?.identity_secret || !account.steamid || !account.device_id) throw new Error(t('bg.missingIdentity'));
  const t = steamTime();
  return {p: account.device_id, a: account.steamid, k: await C.confirmationKey(account.identity_secret, t, tag), t, m: 'android', tag};
}
async function confirmationRequest(id, operation, item) {
  const account = accounts[id];
  await syncTime().catch(() => {});
  const params = await confirmationParams(account, operation === 'list' ? 'conf' : operation);
  if (operation !== 'list') {
    if (!item || !/^\d+$/.test(item.id) || !/^\d+$/.test(item.nonce)) throw new Error(t('bg.invalidConfirmation'));
    Object.assign(params, {op: operation, cid: item.id, ck: item.nonce});
  }
  const path = operation === 'list' ? 'getlist' : 'ajaxop';
  const result = await steamRequest(id, `https://steamcommunity.com/mobileconf/${path}?${new URLSearchParams(params)}`);
  if (!result?.success) throw new Error(result?.needauth ? t('bg.sessionExpired') : result?.message || t('bg.confirmRejected'));
  return result;
}

function publicAccount(id) {
  const account = accounts[ids[id]];
  return {id, login: account.login, name: account.name, avatar: account.avatar, level: account.level,
    ...(account.frame ? {frame: account.frame} : {}), ...(account.video ? {video: account.video} : {}),
    tabs: account.urls.map(url => url.n), hasPassword: !!account.password,
    hasSession: account.cookies.some(cookie => cookie.name === 'steamLoginSecure' && C.live(cookie)),
    secret: {identity: !!account.identity_secret, shared: !!account.shared_secret}};
}
function importBackup(document, overwrite) {
  const run = async () => {
    const incoming = await SUMBackup.read(document);
    if (auth) throw new Error(t('bg.finishAuthBeforeImport'));
    const plan = SUMBackup.plan(incoming, accounts, overwrite);
    const nextAccounts = {...accounts}, nextIds = {...ids}, updatedIds = [];
    for (const item of plan.entries) {
      if (item.action === 'skip') continue;
      const id = item.existingId || await C.sha1(item.account.login);
      if (nextAccounts[id] && !item.existingId) throw new Error(t('bg.accountIdConflict'));
      nextAccounts[id] = item.account;
      nextIds[item.account.accountid] = id;
      if (item.action === 'update') updatedIds.push(id);
    }
    if (!vaultKey) throw new Error(t('vault.locked'));
    const previous = {accounts, ids, activeBrowserAccount};
    accounts = nextAccounts; ids = nextIds;
    // Import only changes extension data. The global browser cookie jar is not replaced.
    if (updatedIds.includes(activeBrowserAccount)) activeBrowserAccount = null;
    try { await updateRules(); await save(); }
    catch (error) {
      ({accounts, ids, activeBrowserAccount} = previous);
      await updateRules();
      throw error;
    }
    for (const id of updatedIds) syncTabs(id);
    await notify({type: 'accounts:changed'});
    return plan.summary;
  };
  const result = backupQueue.then(run);
  backupQueue = result.catch(() => {});
  return result;
}
function tabState(sender) {
  const id = tabAccounts[sender.tab?.id], account = accounts[id];
  if (!account || !C.isSteamURL(sender.url)) return null;
  const origin = new URL(sender.url).origin;
  return {cookies: C.cookiesFor(account.cookies, sender.url, true),
    localStorage: account.storage.local[origin] || {},
    sessionStorage: account.storage.session[`${sender.tab.id}:${origin}`] || {}};
}
async function handlePage(message, sender) {
  const state = tabState(sender);
  if (!state) return null;
  const id = tabAccounts[sender.tab.id], account = accounts[id], origin = new URL(sender.url).origin;
  if (message.type === 'sum:init') return state;
  if (message.type === 'sum:open') {
    if (!C.isSteamURL(message.url)) return null;
    return {tabId: (await openAccountTab(id, message.url, message.active !== false)).id};
  }
  if (message.type === 'sum:cookie' && typeof message.value === 'string' && message.value.length < 8192) {
    C.putCookie(account.cookies, C.parseCookie(message.value, sender.url, true), true);
    await save(); await updateRules(); syncTabs(id);
    return tabState(sender);
  }
  if (message.type === 'sum:storage' && ['localStorage', 'sessionStorage'].includes(message.storage)) {
    const bucket = account.storage[message.storage === 'localStorage' ? 'local' : 'session'];
    const key = message.storage === 'localStorage' ? origin : `${sender.tab.id}:${origin}`;
    const values = Object.assign(Object.create(null), bucket[key] || {});
    if (message.event === 'clear') bucket[key] = {};
    else if (typeof message.key === 'string' && message.key.length < 8192) {
      if (message.event === 'removeItem') delete values[message.key];
      else if (message.event === 'setItem' && typeof message.value === 'string') values[message.key] = message.value;
      if (JSON.stringify(values).length > 5 * 1024 * 1024) throw new Error(t('bg.storageQuotaExceeded'));
      bucket[key] = values;
    }
    await save(); syncTabs(id);
  }
  return null;
}
async function handleMessage(message, sender) {
  await ready;
  const trusted = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''));
  if (!trusted) return handlePage(message, sender);
  switch (message.type) {
    case 'vault:setup': await vaultTask(() => setupVault(message.password, message.consent)); return true;
    case 'vault:unlock': await vaultTask(() => unlockVault(message)); return true;
    case 'vault:change': await vaultTask(() => changeVaultPassword(message.current, message.password)); return true;
    case 'vault:pin': await vaultTask(() => setPin(message.pin, message.restart)); return true;
    case 'vault:pin-restart': await vaultTask(() => changeSettings({pin: settings.pin && {...settings.pin, restart: message.restart !== false}})); return true;
    case 'vault:timeout':
      if (!TIMEOUTS.includes(message.timeout)) throw new Error(t('bg.unknownCommand'));
      await vaultTask(() => changeSettings({timeout: message.timeout})); return true;
    case 'ui:activity': armAutoLock(); return true;
    case 'vault:lock': await vaultTask(lockVault); return true;
    case 'vault:erase': await vaultTask(eraseVault); return true;
  }
  if (message.type === 'ui:state' && !vaultKey) return {
    status: vaultStatus(), pin: Boolean(vault && await storedPin()), legacy: legacyAccounts, accounts: [], activeId: null, version: chrome.runtime.getManifest().version
  };
  if (!vaultKey) {
    if (message.type === 'getAuthState') return null;
    throw new Error(t('vault.locked'));
  }
  if (message.type === 'ui:state') return {
    status: 'open', settings: {timeout: settings.timeout, pin: Boolean(settings.pin), restart: settings.pin?.restart !== false},
    accounts: Object.keys(ids).map(publicAccount), activeId: accounts[activeBrowserAccount]?.accountid || null,
    version: chrome.runtime.getManifest().version
  };
  if (message.type === 'backup:export') {
    const backup = SUMBackup.create(accounts, chrome.runtime.getManifest().version);
    const trimmed = SUMBackup.fit(backup);
    return {backup: message.password ? await SUMBackup.encrypt(backup, message.password) : backup, trimmed};
  }
  if (message.type === 'backup:decrypt') return SUMBackup.decrypt(message.backup, message.password);
  if (message.type === 'backup:preview') {
    const incoming = await SUMBackup.read(message.backup);
    return SUMBackup.plan(incoming, accounts, message.overwrite === true).summary;
  }
  if (message.type === 'backup:import') return importBackup(message.backup, message.overwrite === true);
  if (message.type === 'getAuthState') return lastAuth;
  if (message.type === 'cancel') { await cancelAuth(); return true; }
  if (message.type === 'authCode') {
    if (!auth) {
      if (retryAuth) { await beginAuth(retryAuth.id, retryAuth.account); return true; }
      throw new Error(t('bg.authExpiredRelogin'));
    }
    try { await submitCode(message.authCode || ''); await pollAuth(); }
    catch (error) { await authStatus({success: false, type: auth?.code_type === 3 ? 2 : 1, message: error.message}); }
    return true;
  }
  if (message.type === 'add_acc' || message.type === 'edit_acc') {
    const details = message.data;
    const login = String(details.account_name || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{1,64}$/.test(login)) throw new Error(t('bg.invalidSteamLogin'));
    const existingId = Object.keys(accounts).find(key => accounts[key].login === login);
    if (message.type === 'add_acc' && existingId && accounts[existingId].accountid) throw new Error(t('bg.duplicateAccount'));
    if (message.type === 'edit_acc' && !existingId) throw new Error(t('bg.accountNotFound'));
    const id = existingId || await C.sha1(login);
    const account = structuredClone(accounts[id] || {login, cookies: [], urls: [], storage: {local: {}, session: {}}});
    for (const key of ['shared_secret', 'identity_secret', 'device_id']) if (key in details) account[key] = details[key] || null;
    for (const secret of [account.shared_secret, account.identity_secret]) if (secret) {
      try { C.secretBytes(secret); } catch { throw new Error(t('bg.invalidSecrets')); }
    }
    if (account.device_id && !/^android:[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(account.device_id)) throw new Error(t('bg.invalidDeviceId'));
    account.password = details.password || account.password;
    if (!account.password) throw new Error(t('bg.enterPassword'));
    if (message.type === 'edit_acc' && !details.password && !details.twofacode && details.shared_secret === undefined) {
      accounts[id] = account; await save();
      return {saved: true};
    }
    // Persist the pending login, not a partially added account.
    await beginAuth(id, account, details.twofacode);
    return {saved: false};
  }
  const id = ids[message.id], account = accounts[id];
  if (!account) throw new Error(t('bg.accountNotFound'));
  switch (message.type) {
    case 'account:details': return {...publicAccount(message.id), steamid: account.steamid, urls: account.urls.map(url => ({...url, steam: C.isSteamURL(url.href)}))};
    case 'guard:code': {
      if (!account.shared_secret) throw new Error(t('bg.missingSharedSecret'));
      await syncTime().catch(() => {});
      const now = Date.now() / 1000 + offset;
      return {code: await C.authCode(account.shared_secret, now), expiresAt: Date.now() + (30 - now % 30) * 1000};
    }
    case 'go_over':
      await openAccountTab(id, message.link || 'https://steamcommunity.com/my/', message.active !== false); return true;
    case 'switch': await switchBrowser(id); return true;
    case 'refresh': return updateProfile(id);
    case 're_auth': await beginAuth(id, account); return true;
    case 'confirm':
      await chrome.windows.create({url: chrome.runtime.getURL(`mobileconf.html?id=${encodeURIComponent(message.id)}`), type: 'popup', width: 580, height: 760}); return true;
    case 'confirm:list': return {login: account.login, ...(await confirmationRequest(id, 'list'))};
    case 'confirm:act':
      if (!['allow', 'cancel'].includes(message.operation)) throw new Error(t('bg.invalidConfirmOp'));
      return confirmationRequest(id, message.operation, message.item);
    case 'addHref': {
      const url = new URL(message.href);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
      if (!Number.isInteger(Number(message.n)) || Number(message.n) < 0 || Number(message.n) > 17) return false;
      account.urls = account.urls.filter(item => item.n != message.n && item.href !== url.href);
      account.urls.push({href: url.href, hostname: url.hostname, n: Number(message.n)});
      await save(); return true;
    }
    case 'removeHref': account.urls = account.urls.filter(item => item.n != message.n); await save(); return true;
    case 'clean_db': {
      const url = new URL(account.urls.find(item => item.n == message.n).href);
      if (!C.isSteamURL(url)) throw new Error(t('bg.cleanSteamOnly'));
      delete account.storage.local[url.origin];
      for (const key of Object.keys(account.storage.session)) if (key.endsWith(`:${url.origin}`)) delete account.storage.session[key];
      account.cookies = account.cookies.filter(cookie => !C.domainMatches(url.hostname, cookie.domain, cookie.hostOnly));
      await save(); await updateRules(); syncTabs(id); return true;
    }
    case 'clear_data':
      account.cookies = []; account.storage = {local: {}, session: {}};
      await save(); await updateRules(); syncTabs(id); return true;
    case 'del_acc':
      // Close managed tabs before releasing their cookie isolation.
      for (const [tab, owner] of Object.entries(tabAccounts)) if (owner === id) {
        await chrome.tabs.remove(Number(tab)).catch(() => {}); delete tabAccounts[tab];
      }
      delete accounts[id]; delete ids[message.id];
      if (activeBrowserAccount === id) activeBrowserAccount = null;
      if (auth?.id === id) await cancelAuth();
      await save(); await saveSession(); await updateRules(); return true;
    default: throw new Error(t('bg.unknownCommand'));
  }
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.language) I.setLang(changes.language.newValue ?? I.detectLang());
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Extension notifications are consumed by UI pages, not treated as commands.
  if (['auth', 'active', 'accounts:changed', 'vault'].includes(message?.type) ||
      (message?.type === 'refresh' && message.data !== undefined)) return;
  // The page that sent the command shows its error next to the control that caused it.
  handleMessage(message, sender).then(respond).catch(error => respond({error: error.message}));
  return true;
});
