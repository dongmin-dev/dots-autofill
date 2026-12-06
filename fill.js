(() => {
  const filled = new WeakSet();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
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

  function targets() {
    const inputs = [...document.querySelectorAll('input')].filter(visible);
    const passwords = inputs.filter(input => input.type === 'password');
    const usernames = inputs.filter(input => ['text', 'email', 'tel'].includes(input.type));
    if (passwords.length === 0) {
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
    filled.add(input);
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function autofill() {
    if (unavailable || requesting) {
      return;
    }
    const initial = targets();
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

  const observer = new MutationObserver(schedule);
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'action', 'aria-hidden', 'autocomplete', 'class', 'disabled', 'form', 'formaction',
      'formmethod', 'hidden', 'inert', 'method', 'readonly', 'style', 'type',
    ],
  });
  void autofill();
})();
