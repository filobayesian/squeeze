import {
  formatValue,
  ids,
  names,
  properties,
  fromSearch,
  materials,
  pairSearch,
  validateMaterials,
} from "./parcel-settings.mjs"

const $ = (id) => document.getElementById(id)
const film = [
  { grams: 150, mu: 0.6, strength: 1.8 },
  { grams: 75, mu: 0.3, strength: 4.5 },
]
const defaults = pairSearch(film)

// Sliders use the actual physical units. Right-to-left on wall resistance
// keeps "further right = more fragile" true for the keyboard and pointer.
function control(i, key) {
  const { label, min, max, step, unit } = properties[key]
  const id = ids[i] + "-" + key
  const node = document.createElement("div")
  node.className = "property " + key
  node.innerHTML =
    '<label for="' +
    id +
    '">' +
    label +
    "</label>" +
    '<input type="range" id="' +
    id +
    '" aria-describedby="units">' +
    '<span class="quantity"><input type="number" inputmode="' +
    (key === "grams" ? "numeric" : "decimal") +
    '" required id="' +
    id +
    '-value">' +
    (unit ? '<span aria-hidden="true">' + unit + "</span>" : "") +
    "</span>"
  const [slider, number] = node.querySelectorAll("input")
  for (const input of [slider, number]) Object.assign(input, { min, max, step })
  if (key === "strength") slider.dir = "rtl"
  slider.setAttribute("aria-label", names[i] + " " + label.toLowerCase())
  number.setAttribute(
    "aria-label",
    names[i] +
      " " +
      { grams: "weight in grams", mu: "friction coefficient", strength: "wall resistance in newtons" }[key],
  )
  function set(value, format = true) {
    slider.value = value
    const f = (value - min) / (max - min)
    slider.style.setProperty("--fill", 100 * (key === "strength" ? 1 - f : f) + "%")
    const reading = formatValue(key, value)
    slider.setAttribute(
      "aria-valuetext",
      reading +
        {
          grams: " grams",
          mu: " friction coefficient",
          strength: " newtons of wall resistance, lower is more fragile",
        }[key],
    )
    if (format) number.value = reading
  }
  slider.oninput = () => set(slider.valueAsNumber)
  number.oninput = () => {
    if (number.validity.valid) set(number.valueAsNumber, false)
  }
  number.onchange = () => {
    if (number.validity.valid) set(number.valueAsNumber)
  }
  number.onfocus = () => number.select()
  $(ids[i]).append(node)
  return { set, get: () => number.valueAsNumber }
}

export function makeEditor(launch) {
  const form = $("pair")
  const keys = Object.keys(properties)
  const fields = ids.map((_, i) => Object.fromEntries(keys.map((key) => [key, control(i, key)])))
  const read = () =>
    validateMaterials(fields.map((row) => Object.fromEntries(keys.map((k) => [k, row[k].get()]))))
  let enabled = false,
    hint = "",
    timer
  const show = (msg) => {
    $("load").textContent = msg
  }
  function updateUrl() {
    if (!form.checkValidity()) return
    const link = new URL(location.href),
      query = pairSearch(read())
    link.search = query === defaults ? "" : query
    if (link.href !== location.href) history.replaceState(null, "", link)
  }
  function set(values) {
    for (const [i, row] of fields.entries()) for (const k of keys) row[k].set(values[i][k])
    updateUrl()
  }
  function notice(msg = "") {
    hint = msg
    if (enabled) show(msg || "Simulation ready")
  }
  function lock(busy) {
    for (const control of form.elements) control.disabled = busy
    form.setAttribute("aria-busy", String(busy))
  }
  function submit(guess, step = "probe") {
    if (!enabled || !form.reportValidity()) return
    const values = read()
    updateUrl()
    lock(true)
    if (guess >= 0) $("options").children[guess].classList.add("picked")
    show("Testing both packages in MuJoCo…")
    launch(guess, values, step)
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    submit(-1)
  }
  $("guessRed").onclick = () => submit(0)
  $("guessBlue").onclick = () => submit(1)
  form.oninput = () => notice()
  form.onchange = updateUrl
  $("resetPair").onclick = () => {
    set(film)
    notice("Film settings restored.")
  }
  $("match").onclick = () => {
    if (!form.reportValidity()) return
    const values = read()
    values[1].mu = values[0].mu
    set(values)
    notice("Both now use the carton’s friction of " + formatValue("mu", values[0].mu) + ".")
  }
  $("share").onclick = async () => {
    if (!form.reportValidity()) return
    updateUrl()
    const label = $("share").querySelector("span")
    try {
      await navigator.clipboard.writeText(location.href)
      label.textContent = "Link copied"
      clearTimeout(timer)
      timer = setTimeout(() => {
        label.textContent = "Copy link"
      }, 2000)
    } catch {
      window.prompt("Copy the link to these settings", location.href)
    }
  }
  try {
    set(fromSearch(location.search, film))
  } catch {
    set(film)
    notice("That link had invalid settings. The film pair is loaded.")
  }
  return {
    jump(step) {
      submit(-1, step)
    },
    ready(cases) {
      if (pairSearch(materials(cases)) !== defaults) throw Error("Check the film preset against the station.")
      enabled = true
      lock(false)
      $("load").classList.add("ready")
      notice(hint)
    },
    edit() {
      lock(false)
      for (const node of form.querySelectorAll(".picked")) node.classList.remove("picked")
      notice()
    },
  }
}
