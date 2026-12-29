// Synchronized views of two freshly simulated alternatives. Each frame
// is a real 10 ms control sample. There is no interpolated carton motion.
import { makeViewports } from "./parcels-scene.js"
import { $, text, force, range } from "./adapt-report.js"

const holders = Array.from(document.querySelectorAll(".forkView"))
let renderer,
  ticket = 0
const distance = (mm) => mm.toFixed(2) + " mm"
export async function replayCatch(result, comparisons, reduced) {
  const dialog = $("catchDialog")
  const id = ++ticket
  const loading = $("catchLoad")
  const lab = $("catchLab")
  const play = $("forkPlay")
  const slider = $("forkTime")
  let handle
  lab.hidden = true
  loading.hidden = false
  text(loading, "Restoring the grasp…")
  dialog.showModal()
  dialog.onclose = () => {
    ticket++
    cancelAnimationFrame(handle)
    play.onclick = slider.oninput = null
  }
  try {
    renderer ??= makeViewports(holders, true)
    const [draw, { clips, ...comparison }] = await Promise.all([renderer, result])
    if (!dialog.open || id !== ticket) return
    if (
      !comparisons.some(
        (c) => c.k === comparison.k && c.trials[0].actual.action === comparison.trials[0].actual.action,
      )
    )
      comparisons.push(comparison)
    const n = clips[0].length - 1
    const loss = clips[0].findIndex((frame) => !frame.held)
    const caught = clips[1].at(-1).held && clips[1].at(-1).view.peak[0] < 0.015
    const views = holders.map((holder, i) => {
      const section = holder.parentElement
      const [predicted, actual] = section.querySelectorAll("strong")
      const trial = comparison.trials[i]
      text(section.querySelector("h3 span"), force(trial.actual.action))
      text(predicted, distance(trial.expected.slip))
      return { state: holder.querySelector("b"), actual }
    })
    let index = 0,
      playing = !reduced,
      stamp = 0,
      progress = 0
    slider.max = n
    function show() {
      lab.dataset.frame = index
      slider.value = index
      range(slider)
      text("elapsed", (index / 100).toFixed(2) + " s")
      text(play, playing ? "Pause" : index === n ? "Replay" : "Play")
      for (const [i, { state, actual }] of views.entries()) {
        const { view, held, slip } = clips[i][index]
        draw(i, 0, view, 0, [-10, -77, 134, 7, 9, 192])
        const damaged = view.peak[0] >= 0.5
        text(state, damaged ? "Dented" : !held ? "Dropped" : index === n ? "Held" : "Holding")
        state.dataset.grade = damaged || !held ? "bad" : index === n ? "good" : ""
        text(actual, distance(slip))
      }
      text(
        "forkNote",
        index === n && loss > 0 && caught
          ? "The old grip lost contact after " + (loss / 100).toFixed(2) + " s. The new grip held."
          : "Quarter speed. Slip includes the fall if the carton drops.",
      )
    }
    function advance(now) {
      if (!playing || !dialog.open || id !== ticket) return
      if (stamp) progress += Math.min(160, now - stamp) / 40
      stamp = now
      const next = Math.min(n, Math.floor(progress))
      if (next !== index) {
        index = next
        if (index === n) playing = false
        show()
      }
      if (playing) handle = requestAnimationFrame(advance)
    }
    slider.oninput = () => {
      playing = false
      cancelAnimationFrame(handle)
      index = progress = Number(slider.value)
      show()
    }
    play.onclick = () => {
      playing = !playing
      stamp = 0
      if (index === n) index = progress = 0
      cancelAnimationFrame(handle)
      show()
      if (playing) handle = requestAnimationFrame(advance)
    }
    loading.hidden = true
    lab.hidden = false
    show()
    if (playing) handle = requestAnimationFrame(advance)
  } catch (error) {
    if (id === ticket) {
      renderer = null
      lab.hidden = true
      loading.hidden = false
      text(loading, "Could not replay this grasp. " + error.message)
    }
  }
}
