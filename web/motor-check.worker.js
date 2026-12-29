import { unpack } from "./load.mjs"
import { replay } from "./motor-replay.mjs"

// This worker has only the weights and the downloaded motor stream.
self.onmessage = async ({ data }) => {
  try {
    const weights = await unpack("motor.pack?v=1")
    self.postMessage({ decisions: replay(weights, data) })
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}
