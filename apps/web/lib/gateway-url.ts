/**
 * Where a browser's `/api/...` request really goes. The path is set on the gateway's own URL rather
 * than resolved against it: resolving `//evil.example/` would send the reader's cookies to another host.
 */
export function gatewayUrl(
  pathname: string,
  search: string,
  gateway = process.env.GATEWAY_INTERNAL_URL ?? 'http://localhost:4000',
): URL {
  const url = new URL(gateway);
  url.pathname = pathname.slice('/api'.length).replace(/^[/\\]+/, '/');
  url.search = search;
  return url;
}
