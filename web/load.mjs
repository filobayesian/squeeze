export async function unpack(path) {
  const request = await fetch(path)
  if (!request.ok) throw Error(path + " returned " + request.status)
  if (!globalThis.DecompressionStream) throw Error("Use a recent browser with gzip decompression.")
  // Some corporate proxies and CDNs transform unlabelled payloads.
  const data = await request.arrayBuffer()
  if (new Uint8Array(data)[0] !== 31) return JSON.parse(new TextDecoder().decode(data))
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).json()
}
