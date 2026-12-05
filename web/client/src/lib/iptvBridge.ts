// WebKit can expose different WindowProxy wrappers for the same iframe after
// switching views. Bind messages to a fresh iframe instance instead of relying
// on wrapper identity. A nonce from an old or unrelated frame is refused.
export function validIptvMessage(event: {origin:string;data?:unknown}, origin:string, nonce:string): boolean {
  if(event.origin!==origin || nonce.length<32 || !event.data || typeof event.data!=='object')return false;
  return (event.data as {bridge?:unknown}).bridge===nonce;
}
