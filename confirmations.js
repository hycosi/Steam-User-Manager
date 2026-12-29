'use strict';
const I = globalThis.SUMI18n;
const t = (key, vars) => I.t(key, vars);
const id = new URLSearchParams(location.search).get('id');
const list = document.querySelector('#mobileconf_list');
const status = document.querySelector('#status');
const selectAll = document.querySelector('#select-all');
const buttons = ['allow', 'cancel'].map(name => document.getElementById(name));
let confirmations = [], busy = false, currentLogin = '', lastStatusKey = 'conf.loading';
const selected = () => [...list.querySelectorAll('input:checked')].map(input => confirmations[Number(input.dataset.index)]);
function applyLanguage() {
  I.applyDom();
  document.title = currentLogin ? t('conf.pageTitleFor', {login: currentLogin}) : t('conf.pageTitle');
  if (!busy && lastStatusKey) status.textContent = t(lastStatusKey);
}
function controls() {
  const count = selected().length;
  buttons.forEach(button => button.disabled = busy || !count);
  document.querySelector('#refresh').disabled = busy;
  selectAll.disabled = busy || !confirmations.length;
  selectAll.checked = count > 0 && count === confirmations.length;
  selectAll.indeterminate = count > 0 && count < confirmations.length;
  list.querySelectorAll('input').forEach(input => input.disabled = busy);
}
async function request(message) {
  const result = await chrome.runtime.sendMessage({...message, id});
  if (result?.error) throw new Error(result.error);
  return result;
}
async function refresh() {
  await I.loadLang();
  applyLanguage();
  busy = true; controls(); lastStatusKey = 'conf.loading'; status.textContent = t('conf.loading');
  try {
    const result = await request({type: 'confirm:list'});
    currentLogin = result.login;
    document.querySelector('#account').textContent = result.login;
    document.title = t('conf.pageTitleFor', {login: result.login});
    confirmations = result.conf || [];
    list.replaceChildren();
    for (const [index, item] of confirmations.entries()) {
      const row = document.createElement('label');
      row.className = 'mobileconf_list_entry';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox'; checkbox.dataset.index = index;
      checkbox.addEventListener('change', controls);
      row.append(checkbox);
      if (item.icon) {
        const url = new URL(item.icon);
        if (url.protocol === 'https:') {
          const image = document.createElement('img'); image.src = url.href; image.alt = ''; row.append(image);
        }
      }
      const description = document.createElement('div'); description.className = 'mobileconf_list_entry_description';
      const heading = document.createElement('strong'); heading.textContent = item.headline || item.type_name || t('conf.fallbackHeading');
      description.append(heading);
      for (const line of [item.type_name, ...(item.summary || []), item.creation_time ? new Date(item.creation_time * 1000).toLocaleString() : ''].filter(Boolean)) {
        const text = document.createElement('p'); text.textContent = line; description.append(text);
      }
      if (item.warn) { const warning = document.createElement('p'); warning.className = 'warning'; warning.textContent = item.warn; description.append(warning); }
      row.append(description); list.append(row);
    }
    lastStatusKey = confirmations.length ? 'conf.reviewHint' : 'conf.empty';
    status.textContent = t(lastStatusKey);
  } catch (error) { confirmations = []; list.replaceChildren(); lastStatusKey = null; status.textContent = error.message; }
  finally { busy = false; controls(); }
}
selectAll.addEventListener('change', () => {
  list.querySelectorAll('input').forEach(input => input.checked = selectAll.checked); controls();
});
for (const button of buttons) button.addEventListener('click', async () => {
  const items = selected(), operation = button.id;
  const promptKey = operation === 'allow' ? 'conf.confirmPromptAllow' : 'conf.confirmPromptCancel';
  if (!items.length || !window.confirm(t(promptKey, {count: items.length}))) return;
  busy = true; controls();
  let completed = 0;
  try {
    for (const item of items) {
      lastStatusKey = null;
      status.textContent = t('conf.processing', {current: completed + 1, total: items.length});
      await request({type: 'confirm:act', operation, item: {id: item.id, nonce: item.nonce}});
      completed++;
    }
    await refresh();
  } catch (error) {
    await refresh();
    lastStatusKey = null;
    status.textContent = t('conf.processedError', {completed, total: items.length, error: error.message});
  } finally { busy = false; controls(); }
});
chrome.storage?.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes.language) {
    I.setLang(changes.language.newValue ?? I.detectLang());
    applyLanguage();
  }
});
// SUM was locked or unlocked: never keep an account's data on screen while it is locked.
chrome.runtime.onMessage.addListener(message => { if (message.type === 'vault' && !busy) refresh(); });
// Only what the user does here postpones the automatic lock, background updates do not.
let lastActivity = 0;
function activity() {
  if (Date.now() - lastActivity < 20000) return;
  lastActivity = Date.now(); chrome.runtime.sendMessage({type: 'ui:activity'}).catch(() => {});
}
for (const type of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(type, activity, {capture: true, passive: true});
activity();
document.querySelector('#refresh').addEventListener('click', refresh);
refresh();
