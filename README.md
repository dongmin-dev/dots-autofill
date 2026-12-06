# Dots Autofill

Dots Autofill is a dependency-free Chromium extension that fills saved sign-in fields after you unlock a local vault. Your Dot can submit the sign-in form and complete any steps the website requires.

## Install in your Dot's browser

1. Clone or download this repository and put the extracted folder in your Dot's environment.
2. In Chromium 140 or later, open `chrome://extensions`, enable **Developer mode**, then choose **Load unpacked**. Select the folder containing `manifest.json`.
3. Open **Dots Autofill** from the extensions menu and create a vault with a passphrase of at least 12 characters.
4. Enter the sign-in page URL and credentials, choose **Save login**, and grant access to the site when prompted. Visit the page or reload it if it is already open.

Managed Chromium profiles can block unpacked extensions. If your Dot's browser blocks installation, its administrator must allow the extension before you can use it there.

The vault unlocks once per browser session. Reload any sign-in pages that were open while the vault was locked. Use **Lock vault** to stop future fills before the session ends. To update a saved login, save the same origin again. To delete it, choose **Remove** in the saved logins list.

## When autofill runs

Each HTTPS origin has one saved login. Paths are ignored. Subdomains and non-default ports use separate records. Chromium grants site access by hostname, and the extension checks the exact origin before returning a credential.

Autofill runs in the top-level page and handles dynamically rendered fields. Standard forms must submit by POST to the same origin. Username-only forms must mark the field with `autocomplete="username"`. Formless sign-ins must mark the password field with `autocomplete="current-password"`. The extension skips ambiguous forms, recognized new-password fields, and prefilled passwords. Your Dot handles submission and any MFA prompts.

## Credential storage

The extension stores usernames and passwords locally using AES-256-GCM with a key derived from your passphrase using PBKDF2-SHA-256. Website origins are stored separately so the extension can match pages. The derived key stays in Chromium's in-memory extension storage until you lock the vault or end the browser session. The extension makes no network requests and has no passphrase recovery.

Autofill places the credentials in the sign-in page, where scripts on that origin and anyone who controls the browser can inspect them. Treat an unlocked browser and its Dot as trusted with those credentials. Locking the vault stops future fills. Already filled pages and existing website sessions remain available.
