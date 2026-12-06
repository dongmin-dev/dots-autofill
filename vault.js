const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function deriveKey(passphrase, salt) {
  const material = await crypto.subtle.importKey(
    'raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 }, material, 256,
  );
  return new Uint8Array(bits).toBase64();
}

async function importKey(rawKey) {
  return crypto.subtle.importKey(
    'raw', Uint8Array.fromBase64(rawKey), 'AES-GCM', false, ['encrypt', 'decrypt'],
  );
}

export async function seal(rawKey, binding, value) {
  const key = await importKey(rawKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const params = { name: 'AES-GCM', iv, additionalData: encoder.encode(binding) };
  const data = await crypto.subtle.encrypt(params, key, encoder.encode(JSON.stringify(value)));
  return { iv: iv.toBase64(), data: new Uint8Array(data).toBase64() };
}

export async function open(rawKey, binding, record) {
  const key = await importKey(rawKey);
  const params = {
    name: 'AES-GCM',
    iv: Uint8Array.fromBase64(record.iv),
    additionalData: encoder.encode(binding),
  };
  const bytes = await crypto.subtle.decrypt(params, key, Uint8Array.fromBase64(record.data));
  return JSON.parse(decoder.decode(bytes));
}
