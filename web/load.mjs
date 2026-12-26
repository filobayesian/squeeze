export async function unpack(path) {
  const request = await fetch(path)
  if (!request.ok) throw Error(path + " returned " + request.status)
  if (!globalThis.DecompressionStream) throw Error("Use a recent browser with gzip decompression.")
  // Some corporate proxies and CDNs transform unlabelled payloads.
  const data = await request.arrayBuffer()
  if (new Uint8Array(data)[0] !== 31) return JSON.parse(new TextDecoder().decode(data))
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).json()
}

// Report completions as they arrive. A compressed response does not give a
// portable byte total, so avoid estimates based on the Content-Length header.
export function watchStartup(worker) {
  const badge = document.getElementById("load")
  const film = document.getElementById("whileLoading")
  const delay = setTimeout(() => {
    film.hidden = false
  }, 5500)
  const update = ({ data }) => {
    if (data.startup) badge.textContent = data.startup
  }
  worker.addEventListener("message", update)
  return () => {
    worker.removeEventListener("message", update)
    clearTimeout(delay)
    film.hidden = true
  }
}
