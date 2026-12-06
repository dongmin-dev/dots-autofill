import { httpsOrigin, siteAccess } from './site.js';
import { deriveKey, forgetKey, loadKey, open, saveKey, seal } from './vault.js';

const local = chrome.storage.local;
const settingsUrl = chrome.runtime.getURL('options.html');
const entryPrefix = 'entry:';
const verifierBinding = 'dots-autofill-v1';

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

async function restoreSites(items) {
  const sites = listOrigins(items).map(siteAccess);
  for (const access of new Map(sites.map(site => [site.id, site])).values()) {
    if (await chrome.permissions.contains({ origins: access.origins })) {
      await registerSite(access);
    }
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
    await saveKey(key);
    return;
  }

  const key = await deriveKey(passphrase, Uint8Array.fromBase64(vault.salt));
  try {
    await open(key, verifierBinding, vault.verifier);
  } catch {
    throw new Error('That passphrase did not unlock the vault.');
  }
  // Reloading an unpacked extension can clear script registrations while keeping the vault.
  await restoreSites(items);
  await saveKey(key);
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
  if (message.type === 'unlock') {
    return unlock(message.passphrase);
  }
  if (message.type === 'lock') {
    return forgetKey();
  }
  const key = await loadKey();
  if (message.type === 'state') {
    const items = await local.get(null);
    return {
      configured: Boolean(items.vault),
      unlocked: Boolean(key),
      origins: key ? listOrigins(items) : [],
    };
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
  const key = await loadKey();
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

function resumeAutofill() {
  pending = pending.then(async () => {
    if (await loadKey()) {
      await restoreSites(await local.get(null));
    }
  }).catch(error => console.error('Could not restore autofill sites:', error));
}

chrome.runtime.onStartup.addListener(resumeAutofill);
chrome.runtime.onInstalled.addListener(resumeAutofill);

function queueMessage(message, sender, fromSettings, respond) {
  pending = pending.then(async () => {
    try {
      const data = fromSettings ? await manage(message) : await credentialsFor(sender);
      respond({ data });
    } catch (error) {
      respond({ error: fromSettings ? error.message : 'Autofill unavailable.' });
    }
  });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || sender.id !== chrome.runtime.id) {
    return;
  }
  const fromSettings = sender.url === settingsUrl && (sender.frameId === 0 || !sender.tab);
  if (!fromSettings && message.type !== 'credentials') {
    return;
  }
  if (fromSettings && message.type === 'save') {
    // Chrome can dismiss the popup when its permission dialog opens.
    // Request access during the save click and let the worker finish the write.
    try {
      const { origins } = siteAccess(httpsOrigin(message.origin));
      chrome.permissions.request({ origins }).then(granted => {
        if (granted) {
          queueMessage(message, sender, fromSettings, respond);
        } else {
          respond({ error: 'Allow website access to enable autofill there.' });
        }
      }).catch(error => respond({ error: error.message }));
    } catch (error) {
      respond({ error: error.message });
    }
  } else {
    queueMessage(message, sender, fromSettings, respond);
  }
  return true;
});
