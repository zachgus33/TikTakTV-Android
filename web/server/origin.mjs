/** Local aliases are separate browser origins. Production uses its explicit
 * HTTPS origin; arbitrary Host headers must not authorize preview API calls. */
export function requestOrigin(host, port, configured) {
  if (configured) return new URL(configured).origin;
  const value = new URL('http://' + (host || '127.0.0.1:' + port));
  if (!['localhost', '127.0.0.1', '[::1]'].includes(value.hostname) ||
      Number(value.port || 80) !== port || value.username || value.password ||
      value.pathname !== '/' || value.search || value.hash) {
    throw Object.assign(new Error('Invalid preview host.'), { status: 400 });
  }
  return value.origin;
}
