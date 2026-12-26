"use strict"
const byId = (id) => document.getElementById(id)
const film = byId("film")
const movie = film.querySelector("video")
document.querySelector("[data-film]").addEventListener("click", (event) => {
  if (!film.showModal || event.metaKey || event.ctrlKey) return
  event.preventDefault()
  film.showModal()
  if (movie.ended) movie.currentTime = 0
  movie.play().catch(() => {}) // Keep native controls available if autoplay is disabled.
})
byId("closeFilm").onclick = () => film.close()
film.addEventListener("close", () => movie.pause())
film.addEventListener("click", (event) => {
  if (event.target !== film) return
  const b = film.getBoundingClientRect()
  if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom)
    film.close()
})

const scores = {
  force: {
    rows: [
      ["Continuous grip", 182],
      ["Direct regression", 182],
      ["Rounded to one encoder tick", 129],
      ["Eight offsets from the probe", 107],
      ["Eight fixed positions", 77],
    ],
    scale: 1024,
    label: "Cartons meeting both targets, out of 1,024",
    note: "All methods attempted both targets on the same 312 cartons. Declines and infeasible requests counted as misses. These are native MuJoCo scores. In the browser engine, the continuous planner scored 181.",
  },
  delivery: {
    rows: [
      ["Continuous grip", 796],
      ["Eight fixed positions", 791],
      ["Commands exchanged", 681],
    ],
    scale: 1024,
    label: "Intact deliveries out of 1,024",
    note: "The model declined 216 pickups and failed 12, including four dents. The eight positions use the same decisions to pick up or decline.",
  },
}
const pairs = {
  mu: [373, 737, 418, "friction", 5, 419],
  grams: [358, 711, 638, "mass", 31, 643],
  strength: [314, 623, 577, "wall resistance", 75, 586],
}
for (const [axis, [n, own, swap, label, , allSwapped]] of Object.entries(pairs)) {
  scores[axis] = {
    rows: [
      ["Own grips", own],
      ["Swapped grips", swap],
    ],
    scale: n * 2,
    label: "Intact deliveries when only " + label + " changes",
    note:
      "The robot completed safe probes and chose a grip for both cartons in " +
      n +
      " of 512 pairs. This comparison uses those " +
      n * 2 +
      " pickups. Across all 1,024 cartons, including declines, 810 arrived intact with their own grip versus " +
      allSwapped +
      " after the swap.",
  }
}
function chart(key, id = "score", group = "scoreTabs") {
  const box = byId(id)
  const data = scores[key]
  for (const button of byId(group).children) button.setAttribute("aria-pressed", button.dataset.score === key)
  const rows = document.createElement("div")
  for (const [label, total] of data.rows) {
    const row = document.createElement("div")
    row.className = "barRow"
    row.innerHTML =
      '<div class="barName"><span></span><strong></strong></div><div class="bar" aria-hidden="true"><i></i></div>'
    row.querySelector("span").textContent = label
    row.querySelector("strong").textContent = total + " / " + data.scale.toLocaleString("en-US")
    row.querySelector("i").style.width = (100 * total) / data.scale + "%"
    rows.append(row)
  }
  const note = document.createElement("small")
  note.textContent = data.note
  const title = document.createElement("h3")
  title.textContent = data.label
  box.replaceChildren(title, rows, note)
}
for (const button of byId("scoreTabs").children) button.onclick = () => chart(button.dataset.score)
chart("force")
function pairChart(key) {
  chart(key, "pairScores", "pairTabs")
  const [, , , property, pair] = pairs[key]
  const link = byId("pairLink")
  link.textContent = "Run the " + property + " test"
  link.href = "twins/?axis=" + key + "&pair=" + pair
}
for (const button of byId("pairTabs").children) button.onclick = () => pairChart(button.dataset.score)
pairChart("mu")

// Keep the first view small. Neither WebGL nor the network weights block the film.
async function startExperiment() {
  try {
    const experiment = await import("./mini.js")
    await experiment.start()
  } catch (error) {
    console.error(error)
    const v = byId("verdict")
    v.innerHTML =
      'The experiment couldn’t load. <button type="button">Retry</button> or <a href="squeeze.mp4">watch the demo</a>.'
    v.querySelector("button").onclick = () => location.reload()
  }
}
if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer.disconnect()
        startExperiment()
      }
    },
    { rootMargin: "180px 0px" },
  )
  observer.observe(byId("scene"))
} else startExperiment()
