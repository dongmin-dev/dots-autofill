import { httpsOrigin } from './site.js';

const get = id => document.getElementById(id);
const passphrase = get('passphrase');
const confirmPassphrase = get('confirm-passphrase');
const unlockForm = get('unlock-form');
const saveForm = get('save-form');
const sites = get('sites');
const siteInput = get('origin');
const removeDialog = get('remove-dialog');
let busy = false;

async function send(type, fields = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...fields });
  if (!response) {
    throw new Error('Vault unavailable. Reload this page and try again.');
  }
  if (response.error) {
    throw new Error(response.error);
  }
  return response.data;
}

function status(message, error = false) {
  const element = get('status');
  element.dataset.error = error;
  element.textContent = message;
}

function siteRow(origin) {
  const row = document.createElement('li');
  const label = document.createElement('span');
  const button = document.createElement('button');
  label.textContent = origin;
  button.type = 'button';
  button.className = 'outlined';
  button.textContent = 'Remove';
  button.setAttribute('aria-label', `Remove login for ${origin}`);
  button.addEventListener('click', () => {
    if (busy) {
      return;
    }
    get('remove-site').textContent = origin;
    removeDialog.returnValue = '';
    removeDialog.showModal();
  });
  row.append(label, button);
  return row;
}

async function refresh() {
  const { configured, unlocked, origins } = await send('state');
  get('locked').hidden = unlocked;
  get('unlocked').hidden = !unlocked;
  get('lock').hidden = !unlocked;
  const title = configured ? 'Unlock vault' : 'Create vault';
  get('unlock-title').textContent = title;
  get('unlock').textContent = title;
  get('unlock-description').textContent = configured
    ? 'Enter your passphrase to resume autofill.'
    : 'Choose a passphrase of at least 12 characters to encrypt logins on this device.';
  get('confirmation').hidden = configured;
  confirmPassphrase.required = !configured;
  passphrase.minLength = configured ? 0 : 12;
  passphrase.autocomplete = configured ? 'current-password' : 'new-password';
  sites.replaceChildren(...origins.map(siteRow));
  get('empty').hidden = origins.length > 0;
}

async function run(operation) {
  if (busy) {
    return;
  }
  busy = true;
  status('');
  try {
    status(await operation());
  } catch (error) {
    status(error.message, true);
  } finally {
    busy = false;
  }
}

unlockForm.addEventListener('submit', event => {
  event.preventDefault();
  void run(async () => {
    if (confirmPassphrase.required && passphrase.value !== confirmPassphrase.value) {
      confirmPassphrase.focus();
      throw new Error('The passphrases do not match.');
    }
    const unlocking = send('unlock', { passphrase: passphrase.value });
    unlockForm.reset();
    await unlocking;
    await refresh();
    siteInput.focus();
    return 'Vault unlocked.';
  });
});

get('lock').addEventListener('click', () => {
  void run(async () => {
    await send('lock');
    saveForm.reset();
    await refresh();
    passphrase.focus();
    return 'Vault locked.';
  });
});

removeDialog.addEventListener('close', () => {
  if (removeDialog.returnValue === 'remove') {
    void run(async () => {
      await send('remove', { origin: get('remove-site').textContent });
      await refresh();
      siteInput.focus();
      return 'Login removed.';
    });
  }
});

saveForm.addEventListener('submit', event => {
  event.preventDefault();
  void run(async () => {
    const origin = httpsOrigin(siteInput.value.trim());
    const username = get('username').value;
    const password = get('password').value;
    await send('save', { origin, username, password });
    saveForm.reset();
    await refresh();
    siteInput.focus();
    return 'Login saved. Reload an open sign-in page to fill it.';
  });
});

refresh().catch(error => status(error.message, true));
