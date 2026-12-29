'use strict';
const $ = selector => document.querySelector(selector);
const svgNS = 'http://www.w3.org/2000/svg';
const I = globalThis.SUMI18n;
const t = (key, vars) => I.t(key, vars);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const state = {status: null, accounts: [], activeId: null, version: ''};
let detail = null, editId = null, pendingBackup = null, encryptedBackup = null, previewToken = 0, currentView = 'accounts';
let guardExpiresAt = 0, guardBusy = false, guardTimer, toastTimer, menuReturnFocus, bookmarkEditN = null, loadError = false, preferPassword = false, unlockMode = null;
const plural = count => I.pluralAccounts(count);
const icon = name => {
  const svg = document.createElementNS(svgNS, 'svg'), use = document.createElementNS(svgNS, 'use');
  use.setAttribute('href', `icons.svg#${name}`); svg.setAttribute('aria-hidden', 'true'); svg.append(use); return svg;
};
const node = (tag, className, text) => {const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; return element;};
function toast(text, error = false) {
  const element = $('#toast'); element.textContent = text; element.toggleAttribute('data-error', error); element.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => element.hidden = true, 5000);
}
function errorIn(selector, error) {const element = $(selector); element.textContent = error?.message || String(error); element.hidden = false;}
async function request(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (result?.error) throw new Error(result.error);
  return result;
}
const accountById = id => state.accounts.find(account => account.id === id);
function openDialog(selector) {closeMenu(); const dialog = $(selector); if (!dialog.open) dialog.showModal(); return dialog;}
function safeImage(url) {try {const value = new URL(url); return value.protocol === 'https:' ? value.href : null;} catch {return null;}}
function avatar(account) {
  const fallback = () => node('div', 'avatar avatar-fallback', (account.name || account.login || '?').slice(0, 1).toUpperCase());
  const url = safeImage(account.avatar); if (!url) return fallback();
  const image = node('img', 'avatar'); image.src = url; image.alt = ''; image.addEventListener('error', () => {const initial = fallback(); initial.id = image.id; image.replaceWith(initial);}, {once: true}); return image;
}
// Typing only toggles rows: rebuilding them would restart every background video.
function filterAccounts() {
  const query = $('#search_acc').value.trim().toLowerCase(); let shown = 0;
  for (const row of document.querySelectorAll('#accounts-list .account-row')) {
    const account = accountById(row.dataset.id);
    row.hidden = ![account?.login, account?.name].some(value => String(value || '').toLowerCase().includes(query));
    if (!row.hidden) shown++;
  }
  $('#account-count').textContent = loadError ? t('accounts.loadFailed') :
    query ? t('accounts.filteredCount', {shown, total: state.accounts.length}) : plural(state.accounts.length);
  $('#empty-state').hidden = state.accounts.length > 0; $('#no-results').hidden = !state.accounts.length || shown > 0;
}
function render() {
  $('#export-count').textContent = plural(state.accounts.length);
  const inventory = [
    [t('backup.inv.passwords'), state.accounts.filter(account => account.hasPassword).length],
    [t('backup.inv.guard'), state.accounts.filter(account => account.secret.shared).length],
    [t('backup.inv.identity'), state.accounts.filter(account => account.secret.identity).length],
    [t('backup.inv.sessions'), state.accounts.filter(account => account.hasSession).length],
    [t('backup.inv.links'), state.accounts.reduce((count, account) => count + account.tabs.length, 0)]
  ];
  $('#backup-inventory').replaceChildren(...inventory.map(([label, value]) => {const row = node('div'); row.append(node('dt', null, label), node('dd', null, String(value))); return row;}));
  $('#export-accounts').disabled = !state.accounts.length;
  $('#app-version').textContent = `v${state.version}`;
  const list = $('#accounts-list'); list.replaceChildren(); list.setAttribute('aria-busy', 'false');
  for (const account of state.accounts) {
    const row = node('article', 'account-row user'); row.dataset.id = account.id;
    const photo = node('button', 'avatar-button'); photo.type = 'button'; photo.setAttribute('aria-label', t('accounts.openDetails', {login: account.login})); photo.append(avatar(account)); photo.addEventListener('click', () => showDetails(account.id).catch(error => toast(error.message, true)));
    const identity = node('div', 'account-identity');
    const name = node('button', 'account-name', account.name || account.login); name.type = 'button'; name.title = account.name || account.login; name.addEventListener('click', () => showDetails(account.id).catch(error => toast(error.message, true)));
    const subline = node('div', 'account-subline'); subline.append(node('span', 'account-login', account.login));
    if (account.secret.shared) {const guard = icon('shield'); guard.classList.add('guard-mark'); guard.setAttribute('aria-label', t('accounts.guardConnected')); subline.append(guard);}
    if (state.activeId === account.id) subline.append(node('span', 'browser-mark', t('accounts.inBrowser')));
    else if (!account.hasSession) subline.append(node('span', 'account-level', t('accounts.needLogin')));
    else if (account.level !== undefined) subline.append(node('span', 'account-level', t('accounts.level', {level: account.level})));
    identity.append(name, subline);
    const actions = node('div', 'row-actions');
    const open = node('button', 'button', t('accounts.open')); open.type = 'button'; open.title = t('accounts.openTitle', {login: account.login}); open.addEventListener('click', () => runAccount('go_over', account.id, open));
    const more = node('button', 'icon-button'); more.type = 'button'; more.append(icon('more')); more.setAttribute('aria-label', t('accounts.actionsFor', {login: account.login})); more.setAttribute('aria-haspopup', 'menu'); more.addEventListener('click', event => {event.stopPropagation(); showMenu(account, more);});
    const update = node('button', 'icon-button profile-refresh'); update.type = 'button'; update.append(icon('refresh')); update.title = t('accounts.refreshTitle'); update.setAttribute('aria-label', t('accounts.refreshAria', {login: account.login})); update.addEventListener('click', () => runAccount('refresh', account.id, update));
    actions.append(open, update, more);
    const quick = node('div', 'quick-actions');
    const quickButton = (glyph, label, handler, className = '') => {const button = node('button', `quick-button ${className}`.trim()); button.type = 'button'; button.append(icon(glyph)); button.title = label; button.setAttribute('aria-label', `${label}: ${account.login}`); button.addEventListener('click', handler); return button;};
    quick.append(
      quickButton('user', t('accounts.setMain'), () => runAccount('switch', account.id), state.activeId === account.id ? 'active' : ''),
      quickButton('open', t('accounts.openTab'), () => runAccount('go_over', account.id)),
      quickButton('login', t('accounts.reauth'), () => reauthorize(account.id).catch(error => toast(error.message, true)))
    );
    const videoUrl = reducedMotion.matches ? null : safeImage(account.video);
    if (videoUrl) {
      row.classList.add('has-bg');
      const video = node('video', 'row-bg'); video.src = videoUrl; video.muted = true; video.loop = true; video.autoplay = true; video.playsInline = true; video.setAttribute('aria-hidden', 'true'); video.addEventListener('error', () => {video.remove(); row.classList.remove('has-bg');}, {once: true}); row.append(video);
    }
    if (state.activeId === account.id) row.classList.add('is-active');
    row.append(quick, photo, identity, actions); list.append(row);
  }
  filterAccounts();
}
async function loadState() {
  const next = await request({type: 'ui:state'});
  // Reloading discards everything this page still holds in memory.
  if (state.status === 'open' && next.status !== 'open') return location.reload();
  loadError = false; Object.assign(state, next); showGate();
  if (state.status === 'open') {render(); renderSecurity();}
}
function renderSecurity() {
  const {pin, restart, timeout} = state.settings;
  $('#pin-enabled').checked = pin; $('#pin-options').hidden = !pin; $('#pin-restart').checked = restart; $('#lock-timeout').value = String(timeout);
}
// One field takes the PIN or, if there is none or the user prefers it, the master password.
function showUnlockMode() {
  const mode = state.pin && !preferPassword ? 'pin' : 'password', input = $('#unlock-password');
  const text = (selector, key) => {$(selector).dataset.i18n = key; $(selector).textContent = t(key);};
  text('#unlock-text', mode === 'pin' ? 'gate.unlockPinText' : 'gate.unlockText'); text('#unlock-label', mode === 'pin' ? 'pin.label' : 'gate.password');
  text('#unlock-switch', mode === 'pin' ? 'gate.usePassword' : 'gate.usePin');
  $('#unlock-switch').hidden = !state.pin; $('#forgot-password').hidden = mode === 'pin';
  input.autocomplete = mode === 'pin' ? 'off' : 'current-password';
  if (unlockMode !== mode) input.value = '';
  unlockMode = mode;
}
// Accounts are visible only after the master password was created or entered.
function showGate() {
  const open = state.status === 'open', wasHidden = $('#gate').hidden;
  $('.navigation').hidden = !open; $('#main').hidden = !open; $('.app-footer').hidden = !open; $('#lock-vault').hidden = !open;
  $('#gate').hidden = open; $('#setup-form').hidden = state.status !== 'setup'; $('#unlock-form').hidden = state.status !== 'locked';
  $('#setup-legacy').hidden = !state.legacy; $('#setup-legacy').textContent = state.legacy ? t('gate.legacy', {count: plural(state.legacy)}) : '';
  if (state.status === 'locked') showUnlockMode();
  if (!open && wasHidden) $(state.status === 'locked' ? '#unlock-password' : '#setup-password').focus({preventScroll: true});
}
async function submitGate(event, prefix, message, busyKey, idleKey) {
  event.preventDefault(); const button = $(`#${prefix}-submit`), form = event.target; $(`#${prefix}-error`).hidden = true;
  button.disabled = true; button.textContent = t(busyKey);
  try {await request(message()); form.reset(); await start();}
  catch (error) {
    // Too many wrong attempts turn the PIN off: ask for the master password instead.
    if (prefix === 'unlock') await loadState().catch(() => {});
    errorIn(`#${prefix}-error`, error); $(`#${prefix}-password`).select();
  }
  finally {button.disabled = false; button.textContent = t(idleKey);}
}
const samePassword = (password, repeat) => {if (password !== repeat) throw new Error(t('gate.mismatch')); return password;};
async function lock() {
  if (await confirmAction(t('security.lockConfirmTitle'), t('security.lockConfirmMessage'), t('security.lockButton'))) await request({type: 'vault:lock'});
}
async function eraseAll() {
  if (await confirmAction(t('gate.eraseTitle'), t('gate.eraseMessage'), t('gate.eraseButton'))) {await request({type: 'vault:erase'}); await loadState(); toast(t('security.erased'));}
}
function showView(view) {
  currentView = view;
  $('#accounts-view').hidden = view !== 'accounts'; $('#backup-view').hidden = view !== 'backup'; $('#security-view').hidden = view !== 'security';
  for (const name of ['accounts', 'backup', 'security']) {
    const title = $(`#${name}-view .title-row`).querySelector('h1,h2');
    const tag = name === view ? 'H1' : 'H2';
    if (title.tagName !== tag) {
      const replacement = node(tag.toLowerCase(), null, title.textContent);
      replacement.dataset.i18n = title.dataset.i18n;
      title.replaceWith(replacement);
    }
  }
  document.querySelectorAll('[data-view]').forEach(button => {if (button.dataset.view === view) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');});
  $('#footer-hint').textContent = t(`footer.${view}`);
  $('#main').scrollTop = 0; closeMenu();
}
function applyLanguage() {
  I.applyDom();
  if (state.status !== 'open') {if (state.status) showGate(); return;}
  $('#footer-hint').textContent = t(`footer.${currentView}`);
  if ($('#account-dialog').open) {
    $('#account-form-title').textContent = t(editId ? 'form.editTitle' : 'form.addTitle');
    $('#password').placeholder = t(editId ? 'form.passwordKeepPlaceholder' : 'form.passwordPlaceholder');
    $('#save').textContent = t(editId ? 'form.save' : 'form.signIn');
    $('#toggle-password').textContent = t($('#password').type === 'text' ? 'form.hide' : 'form.show');
  }
  if ($('#detail-dialog').open && detail) {
    $('#detail-confirm').title = detail.secret.identity ? '' : t('detail.needIdentity');
    if (!detail.secret.shared) $('#guard-help').textContent = t('detail.guardMissing');
    else if (!$('#copy-guard').disabled) $('#guard-help').textContent = t('detail.guardHelp');
    renderBookmarks();
  }
  if (pendingBackup) updatePreview();
  render();
}
function closeMenu(restoreFocus = false) {$('#account-menu').hidden = true; if (restoreFocus) menuReturnFocus?.focus();}
function showMenu(account, anchor) {
  const menu = $('#account-menu'); menu.replaceChildren(); menuReturnFocus = anchor;
  const items = [
    ['switch', t('accounts.setMain'), () => runAccount('switch', account.id)],
    ['shield', t('menu.guardLinks'), () => showDetails(account.id)],
    ...(account.secret.identity ? [['check', t('menu.confirmations'), () => runAccount('confirm', account.id)]] : []),
    ['edit', t('menu.edit'), () => editAccount(account.id)],
    ['refresh', t('menu.refresh'), () => runAccount('refresh', account.id)],
    ['login', t('accounts.reauth'), () => reauthorize(account.id)],
    ['trash', t('menu.delete'), () => deleteAccount(account.id)]
  ];
  for (const [glyph, label, action] of items) {const button = node('button', 'menu-item', label); button.prepend(icon(glyph)); button.setAttribute('role', 'menuitem'); button.type = 'button'; button.addEventListener('click', () => {closeMenu(); Promise.resolve(action()).catch(error => toast(error.message, true));}); menu.append(button);}
  menu.hidden = false; const rect = anchor.getBoundingClientRect(); menu.style.left = `${Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, rect.right - menu.offsetWidth))}px`; menu.style.top = `${Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, rect.bottom + 5))}px`; menu.querySelector('button').focus();
}
async function runAccount(type, id, button) {
  if (button) button.disabled = true;
  try {await request({type, id, active: true}); if (type === 'switch') {await loadState(); toast(t('toast.switched'));} if (type === 'refresh') toast(t('toast.refreshed'));}
  catch (error) {toast(error.message, true);} finally {if (button) button.disabled = false;}
}
function addAccount() {
  editId = null; $('#account-form').reset(); $('#account_name').readOnly = false; $('#password').required = true; $('#password').type = 'password'; $('#password').placeholder = t('form.passwordPlaceholder'); $('#toggle-password').textContent = t('form.show'); $('#account-form-title').textContent = t('form.addTitle'); $('#save').textContent = t('form.signIn'); $('#account-form-error').hidden = true; $('#authenticator-fields').open = false; openDialog('#account-dialog'); $('#account_name').focus();
}
async function editAccount(id) {
  const account = accountById(id); if (!account) return;
  $('#detail-dialog').close(); addAccount(); editId = id; $('#account-form-title').textContent = t('form.editTitle'); $('#account_name').value = account.login; $('#account_name').readOnly = true; $('#password').required = false; $('#password').placeholder = t('form.passwordKeepPlaceholder'); $('#save').textContent = t('form.save'); $('#password').focus();
}
function showAuth(message) {
  const data = message.data;
  if (data.success) {const wasOpen = $('#auth-dialog').open; $('#auth-dialog').close(); $('#account-dialog').close(); loadState().catch(error => toast(error.message, true)); if (wasOpen) toast(t('toast.reauthed')); return;}
  $('#account-dialog').close(); $('#detail-dialog').close(); openDialog('#auth-dialog'); $('#auth-login').textContent = message.login || '';
  $('#auth-message').textContent = data.message || t('auth.connectingDots');
  $('#auth-progress').hidden = !data.waiting; $('#auth-code-form').hidden = !data.type; $('#retry-auth').hidden = !!data.waiting || !!data.type;
  if (data.type) {$('#auth-code').value = ''; $('#auth-code').focus();}
}
async function reauthorize(id) {
  const account = accountById(id); if (!account) return;
  if (!account.hasPassword) return editAccount(id);
  showAuth({login: account.login, data: {waiting: true, message: t('auth.connectingDots')}});
  request({type: 're_auth', id}).catch(error => {$('#auth-dialog').close(); toast(error.message, true);});
}
async function cancelAuth() {await request({type: 'cancel'}); $('#auth-dialog').close();}
function confirmAction(title, message, label = t('confirm.default')) {
  $('#confirm-title').textContent = title; $('#confirm-message').textContent = message; $('#confirm-yes').textContent = label;
  const dialog = openDialog('#confirm-dialog');
  return new Promise(resolve => {dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), {once: true}); dialog.returnValue = 'no';});
}
async function deleteAccount(id) {
  const account = accountById(id); if (!account) return;
  if (!await confirmAction(t('confirm.deleteTitle', {login: account.login}), t('confirm.deleteMessage'), t('confirm.deleteButton'))) return;
  await request({type: 'del_acc', id}); $('#detail-dialog').close(); await loadState(); toast(t('toast.deleted'));
}
async function showDetails(id) {
  detail = await request({type: 'account:details', id}); bookmarkEditN = null; $('#bookmark-form').reset(); $('#bookmark-error').hidden = true;
  $('#detail-name').textContent = detail.name || detail.login; $('#detail-login').textContent = detail.login;
  const image = avatar(detail); image.id = 'detail-avatar'; $('#detail-avatar').replaceWith(image);
  $('#copy-steamid').textContent = detail.steamid; $('#detail-confirm').disabled = !detail.secret.identity; $('#detail-confirm').title = detail.secret.identity ? '' : t('detail.needIdentity');
  renderBookmarks(); openDialog('#detail-dialog'); clearInterval(guardTimer); guardExpiresAt = 0; $('#guard-code').textContent = '—'; $('#guard-time').textContent = ''; $('#guard-fill').style.width = '0%';
  $('#copy-guard').disabled = true; $('#guard-help').textContent = detail.secret.shared ? t('detail.guardHelp') : t('detail.guardMissing');
  if (detail.secret.shared) {await refreshGuard(); guardTimer = setInterval(tickGuard, 200);}
}
async function refreshGuard() {
  if (guardBusy || !detail || !$('#detail-dialog').open) return;
  guardBusy = true; const id = detail.id;
  try {const result = await request({type: 'guard:code', id}); if (detail?.id !== id || !$('#detail-dialog').open) return; $('#guard-code').textContent = result.code; $('#guard-help').textContent = t('detail.guardHelp'); $('#copy-guard').disabled = false; guardExpiresAt = result.expiresAt; tickGuard();}
  catch (error) {if (detail?.id !== id) return; $('#guard-code').textContent = '—'; $('#copy-guard').disabled = true; $('#guard-help').textContent = error.message; guardExpiresAt = Date.now() + 5000;}
  finally {guardBusy = false;}
}
function tickGuard() {
  if (!$('#detail-dialog').open) {clearInterval(guardTimer); return;}
  const remaining = Math.max(0, guardExpiresAt - Date.now()); $('#guard-time').textContent = t('detail.seconds', {seconds: Math.ceil(remaining / 1000)}); $('#guard-fill').style.width = `${Math.min(100, remaining / 300)}%`; if (!remaining) refreshGuard();
}
function renderBookmarks() {
  const list = $('#bookmark-list'); list.replaceChildren();
  if (!detail.urls.length) list.append(node('p', 'muted', t('detail.bookmarksEmpty')));
  for (const entry of detail.urls) {
    const row = node('div', 'bookmark-row'), link = node('button', 'bookmark-link', entry.hostname + (new URL(entry.href).pathname === '/' ? '' : new URL(entry.href).pathname)); link.title = entry.href; link.type = 'button'; link.addEventListener('click', () => request({type: 'go_over', id: detail.id, link: entry.href, active: true}).catch(error => toast(error.message, true)));
    const edit = node('button', 'icon-button'); edit.append(icon('edit')); edit.type = 'button'; edit.setAttribute('aria-label', t('detail.bookmarkEdit', {host: entry.hostname})); edit.addEventListener('click', () => {bookmarkEditN = entry.n; $('#bookmark-url').value = entry.href; $('#bookmark-url').focus();});
    const clean = node('button', 'icon-button'); clean.append(icon('refresh')); clean.type = 'button'; clean.setAttribute('aria-label', t('detail.bookmarkClean', {host: entry.hostname})); clean.title = t('detail.bookmarkCleanTitle', {host: entry.hostname});
    clean.addEventListener('click', async () => {try {if (!await confirmAction(t('confirm.cleanTitle', {host: entry.hostname}), t('confirm.cleanMessage'), t('confirm.cleanButton'))) return; await request({type: 'clean_db', id: detail.id, n: entry.n}); toast(t('toast.siteCleared'));} catch (error) {toast(error.message, true);}});
    const remove = node('button', 'icon-button'); remove.append(icon('trash')); remove.type = 'button'; remove.setAttribute('aria-label', t('detail.bookmarkDelete', {host: entry.hostname})); remove.addEventListener('click', async () => {try {await request({type: 'removeHref', id: detail.id, n: entry.n}); detail = await request({type: 'account:details', id: detail.id}); renderBookmarks();} catch (error) {toast(error.message, true);}});
    // Other sites use the browser's own session, which the extension cannot clear.
    row.append(icon('link'), link, ...(entry.steam ? [clean] : []), edit, remove); list.append(row);
  }
}
async function copy(text) {try {await navigator.clipboard.writeText(text); toast(t('toast.copied'));} catch {toast(t('toast.copyFailed'), true);}}
async function updatePreview() {
  const token = ++previewToken; $('#backup-error').hidden = true; $('#apply-import').disabled = true;
  if (!pendingBackup) return;
  try {
    const summary = await request({type: 'backup:preview', backup: pendingBackup, overwrite: $('#overwrite-accounts').checked}); if (token !== previewToken) return;
    $('#import-summary').textContent = t('backup.importSummary', summary);
    $('#import-accounts').replaceChildren(...summary.accounts.map(account => {const li = node('li'); li.append(node('span', null, account.login), node('span', null, t(`backup.action.${account.action}`))); return li;}));
    const count = summary.added + summary.updated; $('#apply-import').textContent = count ? t('backup.importCount', {count: plural(count)}) : t('backup.noNewAccounts'); $('#apply-import').disabled = !count; $('#import-preview').hidden = false;
  } catch (error) {if (token === previewToken) {$('#import-preview').hidden = true; errorIn('#backup-error', error);}}
}
// Master password.
$('#setup-form').addEventListener('submit', event => submitGate(event, 'setup', () => ({type: 'vault:setup',
  password: samePassword($('#setup-password').value, $('#setup-repeat').value), consent: $('#setup-consent').checked}), 'gate.working', 'gate.create'));
$('#unlock-form').addEventListener('submit', event => submitGate(event, 'unlock', () => ({type: 'vault:unlock', [unlockMode]: $('#unlock-password').value}), 'gate.unlocking', 'gate.unlock'));
for (const id of ['#lock-vault', '#lock-now']) $(id).addEventListener('click', () => lock().catch(error => toast(error.message, true)));
for (const id of ['#forgot-password', '#erase-all']) $(id).addEventListener('click', () => eraseAll().catch(error => toast(error.message, true)));
$('#change-form').addEventListener('submit', async event => {
  event.preventDefault(); $('#change-error').hidden = true; $('#change-submit').disabled = true;
  try {await request({type: 'vault:change', current: $('#change-current').value, password: samePassword($('#change-new').value, $('#change-repeat').value)}); event.target.reset(); toast(t('security.changed'));}
  catch (error) {errorIn('#change-error', error);} finally {$('#change-submit').disabled = false;}
});
$('#unlock-switch').addEventListener('click', () => {preferPassword = !preferPassword; $('#unlock-error').hidden = true; showUnlockMode(); $('#unlock-password').focus();});
// PIN and automatic lock. The controls always show what was actually saved.
async function applySecurity(message, done) {
  try {await request(message); await loadState(); toast(t(done));}
  catch (error) {renderSecurity(); toast(error.message, true);}
}
function choosePin() {$('#pin-form').reset(); $('#pin-error').hidden = true; openDialog('#pin-dialog'); $('#pin-value').focus();}
$('#pin-enabled').addEventListener('change', () => {
  if (state.settings.pin) return applySecurity({type: 'vault:pin', pin: null}, 'security.pinRemoved');
  renderSecurity(); choosePin();
});
$('#pin-change').addEventListener('click', choosePin);
$('#pin-restart').addEventListener('change', event => applySecurity({type: 'vault:pin-restart', restart: event.target.checked}, 'security.saved'));
$('#lock-timeout').addEventListener('change', event => applySecurity({type: 'vault:timeout', timeout: Number(event.target.value)}, 'security.saved'));
$('#pin-form').addEventListener('submit', async event => {
  event.preventDefault(); $('#pin-error').hidden = true; $('#pin-submit').disabled = true;
  try {
    if ($('#pin-value').value !== $('#pin-repeat').value) throw new Error(t('pin.mismatch'));
    await request({type: 'vault:pin', pin: $('#pin-value').value, restart: state.settings.restart}); event.target.reset(); $('#pin-dialog').close(); await loadState(); toast(t('security.pinSaved'));
  } catch (error) {errorIn('#pin-error', error);} finally {$('#pin-submit').disabled = false;}
});
// Navigation and account list.
document.body.classList.toggle('tab-mode', document.documentElement.classList.contains('tab-mode'));
$('#expand').hidden = document.body.classList.contains('tab-mode');
$('#expand').addEventListener('click', () => chrome.tabs.create({url: chrome.runtime.getURL('popup/popup.html?tab=1')}));
$('#lang-toggle').addEventListener('click', async () => {
  const next = I.getLang() === 'en' ? 'ru' : 'en';
  I.setLang(next);
  await chrome.storage.local.set({language: next});
  applyLanguage();
});
$('.brand').addEventListener('click', event => {event.preventDefault(); showView('accounts');});
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
$('#search_acc').addEventListener('input', filterAccounts); $('#add-account').addEventListener('click', addAccount); $('#empty-add').addEventListener('click', addAccount); $('#empty-import').addEventListener('click', () => {showView('backup'); $('#choose-backup').click();});
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
$('#toggle-password').addEventListener('click', () => {const show = $('#password').type === 'password'; $('#password').type = show ? 'text' : 'password'; $('#toggle-password').textContent = t(show ? 'form.hide' : 'form.show');});
$('#account-form').addEventListener('submit', async event => {
  event.preventDefault(); $('#account-form-error').hidden = true;
  const data = {account_name: $('#account_name').value.trim()};
  if ($('#password').value) data.password = $('#password').value;
  for (const key of ['twofacode', 'shared_secret', 'identity_secret', 'device_id']) {const value = $('#' + key).value.trim(); if (value) data[key] = value;}
  const type = editId ? 'edit_acc' : 'add_acc'; $('#save').disabled = true;
  try {
    // Once the data is accepted the worker reports login progress and showAuth() replaces this form.
    const result = await request({type, data});
    if (result.saved) {$('#account-dialog').close(); await loadState(); toast(t('toast.saved'));}
  } catch (error) {errorIn('#account-form-error', error);}
  finally {$('#save').disabled = false;}
});
$('#import-mafile').addEventListener('click', () => $('#mafile-input').click());
$('#mafile-input').addEventListener('change', async event => {
  const file = event.target.files[0]; event.target.value = ''; if (!file) return;
  try {
    if (file.size > 1024 * 1024) throw new Error(t('form.maFileTooBig'));
    const data = JSON.parse(await file.text());
    if (typeof data.account_name !== 'string') throw new Error(t('form.maFileNoLogin'));
    if (editId && data.account_name.toLowerCase() !== $('#account_name').value.toLowerCase()) throw new Error(t('form.maFileOtherAccount'));
    $('#account_name').value = data.account_name;
    for (const key of ['shared_secret', 'identity_secret', 'device_id']) if (typeof data[key] === 'string') $('#' + key).value = data[key];
    $('#authenticator-fields').open = true; $('#account-form-error').hidden = true; $('#password').focus();
  } catch (error) {errorIn('#account-form-error', error instanceof SyntaxError ? new Error(t('form.maFileInvalidJson')) : error);}
});
document.querySelectorAll('[data-cancel-auth]').forEach(button => button.addEventListener('click', () => cancelAuth().catch(error => toast(error.message, true))));
$('#auth-dialog').addEventListener('cancel', event => {event.preventDefault(); cancelAuth().catch(error => toast(error.message, true));});
$('#auth-code-form').addEventListener('submit', async event => {event.preventDefault(); const code = $('#auth-code').value.trim(); $('#auth-code-form').hidden = true; $('#auth-progress').hidden = false; try {await request({type: 'authCode', authCode: code});} catch (error) {$('#auth-message').textContent = error.message; $('#retry-auth').hidden = false; $('#auth-progress').hidden = true;}});
$('#retry-auth').addEventListener('click', async () => {$('#retry-auth').hidden = true; $('#auth-progress').hidden = false; try {await request({type: 'authCode', authCode: ''});} catch (error) {$('#auth-message').textContent = error.message; $('#retry-auth').hidden = false; $('#auth-progress').hidden = true;}});
$('#detail-open').addEventListener('click', () => runAccount('go_over', detail.id)); $('#detail-switch').addEventListener('click', () => runAccount('switch', detail.id)); $('#detail-confirm').addEventListener('click', () => runAccount('confirm', detail.id)); $('#detail-edit').addEventListener('click', () => editAccount(detail.id).catch(error => toast(error.message, true))); $('#detail-reauth').addEventListener('click', () => reauthorize(detail.id).catch(error => toast(error.message, true))); $('#detail-refresh').addEventListener('click', async () => {await runAccount('refresh', detail.id, $('#detail-refresh')); if ($('#detail-dialog').open) await showDetails(detail.id);});
$('#copy-guard').addEventListener('click', () => copy($('#guard-code').textContent)); $('#copy-steamid').addEventListener('click', () => copy(detail.steamid)); $('#detail-dialog').addEventListener('close', () => clearInterval(guardTimer));
$('#detail-delete').addEventListener('click', () => deleteAccount(detail.id).catch(error => toast(error.message, true)));
$('#detail-clear').addEventListener('click', async () => {try {if (!await confirmAction(t('confirm.clearTitle', {login: detail.login}), t('confirm.clearMessage'), t('confirm.clearButton'))) return; await request({type: 'clear_data', id: detail.id}); await loadState(); toast(t('toast.sessionCleared'));} catch (error) {toast(error.message, true);}});
$('#bookmark-form').addEventListener('submit', async event => {event.preventDefault(); $('#bookmark-error').hidden = true; try {const n = bookmarkEditN ?? Array.from({length: 18}, (_, i) => i).find(i => !detail.urls.some(entry => entry.n === i)); if (n === undefined) throw new Error(t('detail.bookmarkLimit')); const result = await request({type: 'addHref', id: detail.id, n, href: $('#bookmark-url').value.trim()}); if (!result) throw new Error(t('detail.bookmarkInvalid')); bookmarkEditN = null; $('#bookmark-form').reset(); detail = await request({type: 'account:details', id: detail.id}); renderBookmarks(); await loadState();} catch (error) {errorIn('#bookmark-error', error);}});
$('#confirm-no').addEventListener('click', () => $('#confirm-dialog').close('no')); $('#confirm-yes').addEventListener('click', () => $('#confirm-dialog').close('yes'));
// JSON backups are created only in response to the user's explicit export click.
$('#export-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('#export-accounts'), password = $('#export-password').value, count = state.accounts.length; button.disabled = true;
  try {
    const {backup, trimmed} = await request({type: 'backup:export', password}), blob = new Blob([JSON.stringify(backup, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = `steam-user-manager-${new Date().toISOString().slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('#export-password').value = '';
    toast(t('toast.exported', {
      count: plural(count),
      encrypted: password ? t('toast.exportedEncrypted') : '',
      trimmed: trimmed ? t('toast.exportedTrimmed', {count: plural(trimmed)}) : ''
    }));
  } catch (error) {toast(error.message, true);} finally {button.disabled = !state.accounts.length;}
});
$('#choose-backup').addEventListener('click', () => $('#backup-file').click());
$('#backup-file').addEventListener('change', async event => {
  const file = event.target.files[0]; event.target.value = ''; if (!file) return;
  pendingBackup = null; encryptedBackup = null; previewToken++; $('#apply-import').disabled = true; $('#import-preview').hidden = true; $('#decrypt-form').hidden = true; $('#import-password').value = ''; $('#backup-error').hidden = true; $('#backup-result').hidden = true; $('#overwrite-accounts').checked = false;
  try {
    // Formatting and encryption make the file larger than the document, whose exact limit the worker checks.
    if (file.size > 40 * 1024 * 1024) throw new Error(t('backup.fileTooBig'));
    const data = JSON.parse(await file.text()); $('#import-filename').textContent = file.name;
    if (data?.encrypted) {encryptedBackup = data; $('#decrypt-form').hidden = false; $('#import-password').focus(); return;}
    pendingBackup = data; await updatePreview();
  }
  catch (error) {errorIn('#backup-error', error instanceof SyntaxError ? new Error(t('backup.invalidJson')) : error);}
});
$('#decrypt-form').addEventListener('submit', async event => {
  event.preventDefault(); const source = encryptedBackup, button = $('#decrypt-backup'); if (!source) return;
  button.disabled = true; $('#backup-error').hidden = true;
  try {
    const data = await request({type: 'backup:decrypt', backup: source, password: $('#import-password').value});
    if (encryptedBackup !== source) return;
    encryptedBackup = null; $('#decrypt-form').hidden = true; $('#import-password').value = ''; pendingBackup = data; await updatePreview();
  } catch (error) {if (encryptedBackup === source) {errorIn('#backup-error', error); $('#import-password').select();}}
  finally {button.disabled = false;}
});
$('#overwrite-accounts').addEventListener('change', updatePreview);
$('#apply-import').addEventListener('click', async () => {
  if (!pendingBackup) return; const button = $('#apply-import'); button.disabled = true; $('#choose-backup').disabled = true; $('#overwrite-accounts').disabled = true; $('#backup-error').hidden = true;
  try {const result = await request({type: 'backup:import', backup: pendingBackup, overwrite: $('#overwrite-accounts').checked}); await loadState(); pendingBackup = null; $('#import-preview').hidden = true; $('#backup-result').textContent = t('backup.importResult', result); $('#backup-result').hidden = false; toast(t('toast.imported'));}
  catch (error) {errorIn('#backup-error', error); button.disabled = false;}
  finally {$('#choose-backup').disabled = false; $('#overwrite-accounts').disabled = false;}
});
// Keyboard access and background updates.
document.addEventListener('click', event => {if (!$('#account-menu').contains(event.target)) closeMenu();});
$('#main').addEventListener('scroll', () => closeMenu());
document.addEventListener('keydown', event => {
  if (!$('#account-menu').hidden) {const buttons = [...$('#account-menu').querySelectorAll('button')], index = buttons.indexOf(document.activeElement); if (event.key === 'Escape') {event.preventDefault(); closeMenu(true);} else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {event.preventDefault(); buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();} return;}
  if (event.key === '/' && state.status === 'open' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) && !document.querySelector('dialog[open]')) {event.preventDefault(); showView('accounts'); $('#search_acc').focus();}
});
chrome.runtime.onMessage.addListener(message => {
  if (message.type === 'auth') showAuth(message);
  if (message.type === 'accounts:changed' || message.type === 'active' || message.type === 'refresh' || message.type === 'vault') loadState().catch(error => toast(error.message, true));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.language) {
    const next = I.normalize(changes.language.newValue ?? I.detectLang());
    if (next !== I.getLang()) {
      I.setLang(next);
      applyLanguage();
    }
  }
});
for (let i = 0; i < 3; i++) {const row = node('div', 'skeleton-row'); row.append(node('div', 'skeleton-avatar'), node('div', 'skeleton-text')); $('#accounts-list').append(row);}
// Only what the user does here postpones the automatic lock, background updates do not.
let lastActivity = 0;
function activity() {
  if (Date.now() - lastActivity < 20000) return;
  lastActivity = Date.now(); chrome.runtime.sendMessage({type: 'ui:activity'}).catch(() => {});
}
for (const type of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(type, activity, {capture: true, passive: true});
activity();
async function start() {
  try {
    await loadState();
    const message = state.status === 'open' && await request({type: 'getAuthState'});
    if (message && !message.data.success) showAuth(message);
  } catch (error) {loadError = true; if (!state.status) $('#main').hidden = false; $('#account-count').textContent = t('accounts.loadFailed'); toast(error.message, true);}
}
I.loadLang().then(() => {I.applyDom(); return start();});
