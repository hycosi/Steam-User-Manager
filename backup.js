/* Versioned, validated account backups. No browser APIs and no network access. */
(() => {
  'use strict';
  const C = globalThis.SUMCore;
  const I = globalThis.SUMI18n || (typeof require === 'function' ? require('./i18n.js') : null);
  const t = (key, vars) => I ? I.t(key, vars) : key;
  const FORMAT = 'steam-user-manager';
  const MAX_BYTES = 20 * 1024 * 1024, MAX_ACCOUNTS = 1000;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const fail = (key, vars) => { throw new Error(t(key, vars)); };
  function text(value, labelKey, max, optional = false) {
    if (optional && (value === undefined || value === null || value === '')) return null;
    if (typeof value !== 'string' || value.length > max) fail('backup.invalidField', {label: t(labelKey)});
    return value;
  }
  function media(value) {
    if (!value) return undefined;
    const parsed = new URL(text(value, 'backup.field.avatar', 4096));
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail('backup.invalidProfileUrl');
    return parsed.href;
  }
  function cookie(value) {
    if (!object(value)) fail('backup.invalidCookies');
    const domain = text(value.domain, 'backup.field.cookieDomain', 255).toLowerCase();
    const host = domain.replace(/^\./, '');
    if (!C.domains.some(base => C.domainMatches(host, base)) || !/^[a-z0-9.-]+$/.test(host)) fail('backup.foreignCookie');
    const name = text(value.name, 'backup.field.cookieName', 1024), content = text(value.value, 'backup.field.cookieValue', 16384);
    const path = text(value.path || '/', 'backup.field.cookiePath', 2048);
    if (!name || /[\s\x00-\x1f\x7f()<>@,;:\\"/\[\]?={}]/.test(name) || /[\x00-\x1f\x7f;]/.test(content) || !path.startsWith('/')) fail('backup.invalidCookies');
    const sameSite = value.sameSite || 'unspecified';
    if (!['unspecified', 'no_restriction', 'lax', 'strict'].includes(sameSite)) fail('backup.invalidSameSite');
    const result = {domain, name, value: content, path, hostOnly: value.hostOnly ?? !domain.startsWith('.'),
      secure: !!value.secure, httpOnly: !!value.httpOnly, sameSite, session: value.session ?? value.expirationDate === undefined};
    if (typeof result.hostOnly !== 'boolean' || typeof result.session !== 'boolean') fail('backup.invalidCookieFlags');
    if (!result.session) {
      if (typeof value.expirationDate !== 'number' || !Number.isFinite(value.expirationDate)) fail('backup.invalidCookieExpiry');
      result.expirationDate = value.expirationDate;
    }
    return result;
  }
  function localStorage(value) {
    if (value === undefined) return {};
    if (!object(value)) fail('backup.invalidStorage');
    const result = Object.create(null);
    for (const [origin, values] of Object.entries(value)) {
      const url = new URL(origin);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || !object(values)) fail('backup.invalidStorage');
      result[origin] = Object.create(null);
      for (const [key, entry] of Object.entries(values)) result[origin][key] = text(entry, 'backup.field.storageValue', 5 * 1024 * 1024);
    }
    return result;
  }
  async function account(value) {
    if (!object(value)) fail('backup.invalidAccount');
    const login = text(value.login, 'backup.field.login', 64).toLowerCase().trim();
    if (!/^[a-z0-9_]{1,64}$/.test(login)) fail('backup.invalidLogin');
    const steamid = text(value.steamid, 'backup.field.steamid', 17);
    if (!/^\d{17}$/.test(steamid)) fail('backup.missingSteamId', {login});
    const number = BigInt(steamid) - 76561197960265728n;
    if (number < 0n || number > 4294967295n) fail('backup.invalidSteamId', {login});
    const accountid = String(number);
    if (value.accountid !== undefined && String(value.accountid) !== accountid) fail('backup.mismatchedIds', {login});
    const result = {login, steamid, accountid, password: text(value.password, 'backup.field.password', 4096, true),
      shared_secret: text(value.shared_secret, 'backup.field.sharedSecret', 128, true), identity_secret: text(value.identity_secret, 'backup.field.identitySecret', 128, true),
      device_id: text(value.device_id, 'backup.field.deviceId', 64, true), urls: [], cookies: [],
      storage: {local: localStorage(value.storage?.local), session: {}}};
    for (const secret of [result.shared_secret, result.identity_secret]) if (secret) {
      try { C.secretBytes(secret); } catch { fail('backup.invalidGuardSecret', {login}); }
    }
    if (result.device_id && !/^android:[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(result.device_id)) fail('backup.invalidDeviceIdFor', {login});
    if (result.identity_secret && !result.device_id) {
      result.device_id = `android:${(await C.sha1(steamid)).slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}`;
    }
    if (value.cookies !== undefined && !Array.isArray(value.cookies)) fail('backup.invalidCookiesFor', {login});
    if ((value.cookies || []).length > 2000) fail('backup.tooManyCookies', {login});
    for (const item of (value.cookies || [])) C.putCookie(result.cookies, cookie(item));
    if (value.urls !== undefined && (!Array.isArray(value.urls) || value.urls.length > 18)) fail('backup.invalidUrlsFor', {login});
    const slots = new Set();
    for (const item of value.urls || []) {
      if (!object(item)) fail('backup.invalidUrlFor', {login});
      const url = new URL(text(item.href, 'backup.field.url', 4096));
      const slot = typeof item.n === 'string' && /^\d+$/.test(item.n) ? Number(item.n) : item.n;
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !Number.isInteger(slot) || slot < 0 || slot > 17 || slots.has(slot)) fail('backup.invalidUrlFor', {login});
      slots.add(slot); result.urls.push({href: url.href, hostname: url.hostname, n: slot});
    }
    if (value.name !== undefined) result.name = text(value.name, 'backup.field.name', 512);
    for (const key of ['avatar', 'frame', 'video']) { const url = media(value[key]); if (url) result[key] = url; }
    if (value.level !== undefined) {
      if (!Number.isInteger(value.level) || value.level < 0 || value.level > 1000000) fail('backup.invalidLevelFor', {login});
      result.level = value.level;
    }
    return result;
  }
  const size = value => new TextEncoder().encode(JSON.stringify(value)).length;
  async function read(document) {
    if (!object(document) || document.format !== FORMAT || document.version !== 1 || !Array.isArray(document.accounts)) fail('backup.invalidDocument');
    if (size(document) > MAX_BYTES || document.accounts.length > MAX_ACCOUNTS) fail('backup.tooLarge');
    const results = [], logins = new Set(), steamids = new Set();
    for (const item of document.accounts) {
      const parsed = await account(item);
      if (logins.has(parsed.login) || steamids.has(parsed.steamid)) fail('backup.duplicateAccount', {login: parsed.login});
      logins.add(parsed.login); steamids.add(parsed.steamid); results.push(parsed);
    }
    return results;
  }
  function create(accounts, version) {
    return {format: FORMAT, version: 1, appVersion: version, exportedAt: new Date().toISOString(), accounts:
      Object.values(accounts).filter(value => value.accountid).map(value => {
        const result = structuredClone(value);
        result.storage = {local: result.storage?.local || {}, session: {}};
        delete result.ConfLink;
        return result;
      })};
  }
  // read() must accept every exported file. Site data is the only part that grows large, and Steam can
  // recreate it, so the largest localStorage goes first. Returns the number of accounts exported without it.
  function fit(document) {
    if (document.accounts.length > MAX_ACCOUNTS) fail('backup.tooManyAccounts');
    let total = size(document), trimmed = 0;
    const largest = document.accounts.map(account => ({account, bytes: size(account.storage.local)})).sort((a, b) => b.bytes - a.bytes);
    for (const {account, bytes} of largest) {
      if (total <= MAX_BYTES) break;
      account.storage.local = {}; total -= bytes - 2; trimmed++;
    }
    if (total > MAX_BYTES) fail('backup.fitExceeded');
    return trimmed;
  }
  // Optional password protection: PBKDF2-SHA256 derives an AES-256-GCM key, whose tag also detects tampering.
  const ITERATIONS = 600000;
  function toBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }
  const fromBase64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
  async function deriveKey(password, salt, iterations) {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name: 'PBKDF2', hash: 'SHA-256', salt, iterations}, material,
      {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(document, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, ITERATIONS);
    const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, new TextEncoder().encode(JSON.stringify(document)));
    return {format: FORMAT, version: 1, encrypted: true, kdf: 'PBKDF2-SHA256', cipher: 'AES-256-GCM', iterations: ITERATIONS,
      salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data))};
  }
  async function decrypt(document, password) {
    if (!object(document) || document.format !== FORMAT || document.version !== 1 || document.encrypted !== true ||
        document.kdf !== 'PBKDF2-SHA256' || document.cipher !== 'AES-256-GCM' ||
        !Number.isInteger(document.iterations) || document.iterations < 1 || document.iterations > 5000000) {
      fail('backup.unsupportedEncrypted');
    }
    if (typeof password !== 'string' || !password) fail('backup.enterPassword');
    try {
      const key = await deriveKey(password, fromBase64(document.salt), document.iterations);
      const data = await crypto.subtle.decrypt({name: 'AES-GCM', iv: fromBase64(document.iv)}, key, fromBase64(document.data));
      return JSON.parse(new TextDecoder().decode(data));
    } catch { return fail('backup.wrongPassword'); }
  }
  function plan(incoming, existing, overwrite = false) {
    const entries = incoming.map(account => {
      const matches = Object.entries(existing).filter(([, saved]) => saved.login === account.login || saved.steamid === account.steamid);
      if (matches.length > 1 || matches.some(([, saved]) => saved.steamid !== account.steamid || saved.login !== account.login)) fail('backup.identityConflict', {login: account.login});
      const existingId = matches[0]?.[0];
      return {account, existingId, action: existingId ? overwrite ? 'update' : 'skip' : 'add'};
    });
    return {entries, summary: {total: entries.length, added: entries.filter(item => item.action === 'add').length,
      updated: entries.filter(item => item.action === 'update').length, skipped: entries.filter(item => item.action === 'skip').length,
      accounts: entries.map(item => ({login: item.account.login, action: item.action}))}};
  }
  globalThis.SUMBackup = {read, create, fit, encrypt, decrypt, plan, toBase64, fromBase64, MAX_BYTES};
})();
