import { httpsOrigin, siteAccess } from './site.js';
import { deriveKey, open, seal } from './vault.js';

const local = chrome.storage.local;
const session = chrome.storage.session;
const settingsUrl = chrome.runtime.getURL('options.html');
const entryPrefix = 'entry:';
const verifierBinding = 'dots-autofill-v1';

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

function listOrigins(items) {
  return Object.keys(items)
    .filter(key => key.startsWith(entryPrefix))
    .map(key => key.slice(entryPrefix.length))
    .sort();
}

async function registerSite({ id, origins }) {
  const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
  if (!scripts.length) {
    await chrome.scripting.registerContentScripts([{
      id, matches: origins, js: ['fill.js'], runAt: 'document_idle', persistAcrossSessions: true,
    }]);
  }
}

async function unlock(passphrase) {
  const items = await local.get(null);
  const { vault } = items;
  if (!vault) {
    if (typeof passphrase !== 'string' || passphrase.length < 12) {
      throw new Error('Use a vault passphrase of at least 12 characters.');
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(passphrase, salt);
    const verifier = await seal(key, verifierBinding, true);
    await local.set({ vault: { salt: salt.toBase64(), verifier } });
    await session.set({ key });
    return;
  }

  const key = await deriveKey(passphrase, Uint8Array.fromBase64(vault.salt));
  try {
    await open(key, verifierBinding, vault.verifier);
  } catch {
    throw new Error('That passphrase did not unlock the vault.');
  }
  // Reloading an unpacked extension can clear script registrations while keeping the vault.
  const sites = listOrigins(items).map(siteAccess);
  for (const access of new Map(sites.map(site => [site.id, site])).values()) {
    if (await chrome.permissions.contains({ origins: access.origins })) {
      await registerSite(access);
    }
  }
  await session.set({ key });
}

async function save(message, key) {
  const origin = httpsOrigin(message.origin);
  const { username, password } = message;
  if (typeof username !== 'string' || typeof password !== 'string' || !password) {
    throw new Error('Enter a password for this website.');
  }

  const access = siteAccess(origin);
  if (!await chrome.permissions.contains({ origins: access.origins })) {
    throw new Error('Allow access to this website to save its login.');
  }
  await registerSite(access);
  const record = await seal(key, origin, { username, password });
  await local.set({ [entryPrefix + origin]: record });
}

async function remove(input) {
  const origin = httpsOrigin(input);
  const { id, origins } = siteAccess(origin);
  await local.remove(entryPrefix + origin);
  const remaining = listOrigins(await local.get(null));
  if (!remaining.some(saved => siteAccess(saved).id === id)) {
    const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
    if (scripts.length) {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    }
    await chrome.permissions.remove({ origins });
  }
}

async function manage(message) {
  const { key } = await session.get('key');
  if (message.type === 'state') {
    const items = await local.get(null);
    return {
      configured: Boolean(items.vault),
      unlocked: Boolean(key),
      origins: key ? listOrigins(items) : [],
    };
  }
  if (message.type === 'unlock') {
    return unlock(message.passphrase);
  }
  if (message.type === 'lock') {
    return session.remove('key');
  }
  if (!key) {
    throw new Error('Unlock the vault first.');
  }
  if (message.type === 'save') {
    return save(message, key);
  }
  if (message.type === 'remove') {
    return remove(message.origin);
  }
  throw new Error('Unknown vault action.');
}

async function credentialsFor(sender) {
  if (!sender.tab || sender.frameId !== 0 || !sender.url?.startsWith('https://')) {
    return;
  }
  const origin = httpsOrigin(sender.url);
  if (sender.origin !== origin || !await chrome.permissions.contains({ origins: siteAccess(origin).origins })) {
    return;
  }
  const { key } = await session.get('key');
  if (!key) {
    return;
  }
  const recordKey = entryPrefix + origin;
  const { [recordKey]: record } = await local.get(recordKey);
  if (record) {
    return open(key, origin, record);
  }
}

// Keep credential reads, locking, and settings writes in order across tabs.
let pending = local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || sender.id !== chrome.runtime.id) {
    return;
  }
  const fromSettings = sender.url === settingsUrl && sender.frameId <= 0;
  if (!fromSettings && message.type !== 'credentials') {
    return;
  }
  pending = pending.then(async () => {
    try {
      const data = fromSettings ? await manage(message) : await credentialsFor(sender);
      respond({ data });
    } catch (error) {
      respond({ error: fromSettings ? error.message : 'Autofill unavailable.' });
    }
  });
  return true;
});
