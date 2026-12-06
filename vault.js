const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function deriveKey(passphrase, salt) {
  const material = await crypto.subtle.importKey(
    'raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function seal(key, binding, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const params = { name: 'AES-GCM', iv, additionalData: encoder.encode(binding) };
  const data = await crypto.subtle.encrypt(params, key, encoder.encode(JSON.stringify(value)));
  return { iv: iv.toBase64(), data: new Uint8Array(data).toBase64() };
}

export async function open(key, binding, record) {
  const params = {
    name: 'AES-GCM',
    iv: Uint8Array.fromBase64(record.iv),
    additionalData: encoder.encode(binding),
  };
  const bytes = await crypto.subtle.decrypt(params, key, Uint8Array.fromBase64(record.data));
  return JSON.parse(decoder.decode(bytes));
}

// IndexedDB can persist a non-extractable CryptoKey without exporting raw key bytes.
let database;
function openKeyStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('vault-access', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function keyTransaction(mode, operation) {
  const db = await (database ??= openKeyStore());
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('keys', mode);
    const request = operation(transaction.objectStore('keys'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || new Error('Vault storage transaction aborted.'));
  });
}

export function loadKey() {
  return keyTransaction('readonly', store => store.get('active'));
}

export function saveKey(key) {
  return keyTransaction('readwrite', store => store.put(key, 'active'));
}

export function forgetKey() {
  return keyTransaction('readwrite', store => store.delete('active'));
}
