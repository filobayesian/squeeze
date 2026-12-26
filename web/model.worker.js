import { makeGripReader } from "./sense.mjs"
import { unpack } from "./load.mjs"
let ready
self.onmessage = async ({ data }) => {
  try {
    ready ??= unpack("model.pack").then(makeGripReader)
    const read = await ready
    self.postMessage({ result: read(data) })
  } catch (e) {
    ready = undefined
    self.postMessage({ error: String(e.message) })
  }
}
