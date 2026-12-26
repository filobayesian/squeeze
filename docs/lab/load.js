// The solver is a same-origin Web Worker. Physical recordings stay outside it.
const box = document.getElementById("prepare")
const main = document.querySelector("main")
let complete = 0
async function get(path) {
  const response = await fetch(path)
  if (!response.ok) throw Error(path + " returned " + response.status)
  const data = path.endsWith(".pack")
    ? await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json()
    : await response.json()
  box.querySelector("progress").value = Math.min(1, ++complete / 3)
  return data
}
window.getPair = async (index) => {
  if (!Number.isInteger(index) || index < 0 || index >= 5) throw Error("Unknown carton pair")
  return get("pair-" + (index + 1) + ".pack")
}
try {
  const [settings, geo, trials] = await Promise.all([
    get("settings.json"),
    get("geometry.pack"),
    get("trials.pack"),
  ])
  window.SQUEEZE = { ...settings, geo, live: false }
  window.PAIR_RECORDINGS = []
  window.SAVED_TEST = trials
  main.hidden = false
  await import("./lab.js")
  box.hidden = true
} catch (error) {
  main.hidden = true
  box.innerHTML =
    '<strong>The 3D lab couldn’t start.</strong><p>Try a recent browser with JavaScript enabled, or watch the recorded experiment.</p><div><button type="button">Try again</button> <a href="../squeeze.mp4">Watch film</a> <a href="../">Overview</a></div>'
  box.querySelector("button").onclick = () => location.reload()
  console.error(error)
}
