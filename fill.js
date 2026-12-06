(() => {
  const filled = new WeakSet();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const cnuOrigin = 'https://dcs-lcms.cnu.ac.kr';
  const cnuLogin = `${cnuOrigin}/login`;
  const cnuFilled = new Set();
  let unavailable = false;
  let requesting = false;
  let frame = 0;

  function hasAutocomplete(input, token) {
    return input.autocomplete.toLowerCase().split(/\s+/).includes(token);
  }

  function visible(input) {
    return input.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && !input.closest('[inert], [aria-hidden="true"]');
  }

  function writable(input) {
    return input && !input.readOnly && !input.matches(':disabled');
  }

  function sameOriginPost(form) {
    const isSafe = (action, method) => {
      const url = new URL(action || location.href, document.baseURI);
      return method?.toLowerCase() === 'post' && url.protocol === 'https:' && url.origin === location.origin;
    };
    const action = form.getAttribute('action');
    const method = form.getAttribute('method');
    try {
      return isSafe(action, method) && [...document.querySelectorAll('[formaction], [formmethod]')]
        .filter(button => button.form === form && ['submit', 'image'].includes(button.type))
        .every(button => isSafe(
          button.getAttribute('formaction') ?? action, button.getAttribute('formmethod') ?? method,
        ));
    } catch {
      return false;
    }
  }

  function cnuPortalTargets(form, password, usernames) {
    if (location.href !== cnuLogin || document.baseURI !== cnuLogin
        || document.querySelector('base[target]')
        || !form?.matches('form[name="loginForm"]:not([action], [method], [target], [onsubmit], [oninput], [onchange])')
        || document.querySelectorAll('form[name="loginForm"]').length !== 1) {
      return {};
    }

    const { elements } = form;
    const username = elements.namedItem('user_id');
    const campus = elements.namedItem('univ_no');
    const portal = elements.namedItem('cnu_auth');
    const toggle = portal?.closest?.('#cnuAuthDiv');
    if (!username?.matches?.('input[type="text"][name="user_id"][data-src="login"][data-act="enterLogin"]')
        || !writable(username) || !usernames.includes(username)
        || usernames.some(input => input.form === form && input !== username)
        || elements.namedItem('user_password') !== password
        || !password.matches('input[name="user_password"][data-src="login"][data-act="enterLogin"]')
        || [username, password].some(input => input.matches('[oninput], [onchange], [onkeyup], [onkeydown]'))
        || !campus?.matches?.('input[type="hidden"][name="univ_no"]') || campus.value !== 'CNU'
        || !portal?.matches?.('input[type="checkbox"]#cnu_auth[name="cnu_auth"][data-src="login"][data-act="cnuAuthCheck"]')
        || !portal.checked || !writable(portal) || !toggle || !form.contains(toggle) || !visible(toggle)) {
      return {};
    }

    const buttons = [...elements].filter(control => control.matches('button[data-src="login"][data-act="clickLogin"]'));
    const [button] = buttons;
    const nativeSubmitters = document.querySelectorAll('button, input[type="submit" i], input[type="image" i], [formaction], [formmethod], [formtarget]');
    if (buttons.length !== 1 || !button.matches('[type="button"]:not([onclick], :disabled)')
        || !visible(button) || [...nativeSubmitters].some(control => control.form === form
          && (['submit', 'image'].includes(control.type) || control.matches('[formaction], [formmethod], [formtarget]')))) {
      return {};
    }

    // These two published script versions route the Portal button to a same-origin
    // POST to /api/v1/user/apiCnuAuthLogin. Recheck the route when either asset changes.
    const verifiedScripts = [
      '/js/page/login/login-cffc331d683e17c22fc6596d953b4499.js',
      '/js/assets/h.comm-93b56815b1f3539bad3a0cfd7972cf16.js',
    ];
    const scripts = [...document.scripts].filter(script => /\/js\/(page\/login\/|assets\/h\.comm-)/.test(script.src));
    return scripts.length === 2 && verifiedScripts.every(path => scripts.some(script => script.src === `${cnuOrigin}${path}`
      && !script.noModule && ['', 'text/javascript'].includes(script.type))) ? { username, password } : {};
  }

  function targets() {
    const isCnuLogin = location.origin === cnuOrigin && location.pathname === '/login';
    const inputs = [...document.querySelectorAll('input')].filter(visible);
    const passwords = inputs.filter(input => input.type === 'password');
    const usernames = inputs.filter(input => ['text', 'email', 'tel'].includes(input.type));
    if (passwords.length === 0) {
      if (isCnuLogin) {
        return {};
      }
      const candidates = usernames.filter(input => hasAutocomplete(input, 'username')
        && input.form && sameOriginPost(input.form));
      return candidates.length === 1 ? { username: candidates[0] } : {};
    }

    const [password] = passwords;
    if (passwords.length !== 1 || !writable(password)
        || hasAutocomplete(password, 'new-password') || hasAutocomplete(password, 'one-time-code')
        || /new.?pass|confirm|repeat/i.test(`${password.name} ${password.id}`)) {
      return {};
    }
    const { form } = password;
    if (isCnuLogin) {
      return cnuPortalTargets(form, password, usernames);
    }
    if (form ? !sameOriginPost(form) : !hasAutocomplete(password, 'current-password')) {
      return {};
    }
    const candidates = usernames.filter(input => input.form === form);
    const explicit = candidates.filter(input => hasAutocomplete(input, 'username'));
    const preceding = candidates.filter(input => candidates.length === 1
      && (input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING)
      && !hasAutocomplete(input, 'one-time-code'));
    const matching = explicit.length || !form ? explicit : preceding;
    if (matching.length > 1 || (form && !matching.length && candidates.length)) {
      return {};
    }
    return { username: matching[0], password };
  }

  function empty(input) {
    return writable(input) && !input.value && !filled.has(input);
  }

  function fill(input, value) {
    const onCnuLogin = location.href === cnuLogin;
    filled.add(input);
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (onCnuLogin) {
      cnuFilled.add(input);
    }
  }

  function clearStaleCnuFields({ username, password }) {
    for (const input of cnuFilled) {
      if (location.href !== cnuLogin || (input !== username && input !== password)) {
        setValue.call(input, '');
        cnuFilled.delete(input);
        filled.delete(input);
      }
    }
  }

  async function autofill() {
    if (unavailable || requesting) {
      return;
    }
    const initial = targets();
    clearStaleCnuFields(initial);
    if (initial.password ? !empty(initial.password) : !empty(initial.username)) {
      return;
    }

    const url = location.href;
    requesting = true;
    try {
      const credentials = (await chrome.runtime.sendMessage({ type: 'credentials' }))?.data;
      if (!credentials) {
        unavailable = true;
        observer.disconnect();
        return;
      }
      if (location.href !== url) {
        schedule();
        return;
      }
      const { username, password } = targets();
      if ((password && !empty(password)) || (username?.value && username.value !== credentials.username)) {
        return;
      }
      if (empty(username) && credentials.username) {
        fill(username, credentials.username);
      }
      // A site's username input handler can replace the form or change its action.
      if (password && location.href === url && empty(password)) {
        const current = targets();
        if (current.password === password && (!current.username?.value || current.username.value === credentials.username)) {
          fill(password, credentials.password);
        }
      }
    } catch {
      // A page can outlive its extension context after an update or reload.
      observer.disconnect();
    } finally {
      if (cnuFilled.size) {
        clearStaleCnuFields(targets());
      }
      requesting = false;
    }
  }

  function schedule() {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        void autofill();
      });
    }
  }

  const attributes = [
    'action', 'aria-hidden', 'autocomplete', 'class', 'disabled', 'form', 'formaction',
    'formmethod', 'hidden', 'inert', 'method', 'readonly', 'style', 'type',
  ];
  if (location.origin === cnuOrigin) {
    attributes.push('checked', 'data-act', 'data-src', 'formtarget', 'href', 'id', 'name',
      'nomodule', 'onchange', 'onclick', 'oninput', 'onkeydown', 'onkeyup', 'onsubmit', 'src', 'target', 'value');
    // The Portal switch can change its checked property without changing an attribute.
    document.addEventListener('input', event => cnuFilled.delete(event.target), true);
    document.addEventListener('change', event => {
      if (event.target.id === 'cnu_auth') {
        clearStaleCnuFields(targets());
        schedule();
      }
    });
  }

  const observer = new MutationObserver(schedule);
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: attributes,
  });
  void autofill();
})();
