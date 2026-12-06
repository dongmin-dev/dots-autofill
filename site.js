export function httpsOrigin(input) {
  if (typeof input !== 'string' || !/^https:\/\//i.test(input)) {
    throw new Error('Enter a website URL that starts with https://.');
  }
  const url = new URL(input);
  if (url.username || url.password) {
    throw new Error('Enter the website URL without embedded credentials.');
  }
  return url.origin;
}

export function siteAccess(origin) {
  // Chrome match patterns apply to every port on a host. Records use the exact origin.
  const { hostname } = new URL(origin);
  return { id: `site-${hostname}`, origins: [`https://${hostname}/*`] };
}
