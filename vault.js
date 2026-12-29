/* Encrypted storage of all account data. The key is derived from the master password and never written to disk. */
(() => {
  'use strict';
  const {toBase64, fromBase64} = SUMBackup;
  const VERSION = 1, KDF = 'PBKDF2-SHA256', ITERATIONS = 600000, MIN_PASSWORD = 8, MAX_PASSWORD = 256, MIN_PIN = 4, PIN_ATTEMPTS = 5;
  const valid = vault => vault?.version === VERSION && vault.kdf === KDF && Number.isInteger(vault.iterations) &&
    vault.iterations > 0 && vault.iterations <= 5000000 && [vault.salt, vault.iv, vault.data].every(value => typeof value === 'string');
  // The public part of a vault. A new salt makes the same password produce a different key.
  const header = () => ({version: VERSION, kdf: KDF, iterations: ITERATIONS, salt: toBase64(crypto.getRandomValues(new Uint8Array(16)))});
  async function derive(password, {salt, iterations}) {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return toBase64(new Uint8Array(await crypto.subtle.deriveBits(
      {name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations}, material, 256)));
  }
  const importKey = (key, usage) => crypto.subtle.importKey('raw', fromBase64(key), 'AES-GCM', false, [usage]);
  // The state is serialized before the first await, so a vault is always a consistent snapshot.
  async function seal(state, key, {version, kdf, iterations, salt}) {
    const text = new TextEncoder().encode(JSON.stringify(state)), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await importKey(key, 'encrypt'), text);
    return {version, kdf, iterations, salt, iv: toBase64(iv), data: toBase64(new Uint8Array(data))};
  }
  // Returns null for a wrong key or damaged data: AES-GCM cannot tell them apart.
  async function open(vault, key) {
    try {
      const data = await crypto.subtle.decrypt({name: 'AES-GCM', iv: fromBase64(vault.iv)}, await importKey(key, 'decrypt'), fromBase64(vault.data));
      return JSON.parse(new TextDecoder().decode(data));
    } catch { return null; }
  }
  globalThis.SUMVault = {valid, header, derive, seal, open, MIN_PASSWORD, MAX_PASSWORD, MIN_PIN, PIN_ATTEMPTS};
})();
