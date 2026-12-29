// Use a separate V8 process for each copy of MuJoCo. Compiling multiple
// WASM runtimes inside worker_threads can crash Node on Apple Silicon.
import { fork } from "node:child_process"
import { once } from "node:events"

const flag = "--simulation-batch"
export const child = process.argv[2] === flag && !!process.send
export async function receive() {
  const [data] = await once(process, "message")
  return data
}
export function report(row) {
  process.send(row)
}

export async function runBatches(script, jobs, inputs) {
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 16) throw Error("Choose 1 to 16 processes.")
  if (!inputs.length) throw Error("No matching experiments.")
  const out = []
  const pending = new Set()
  async function run(i) {
    const group = inputs.filter((_, k) => k % jobs === i)
    const worker = fork(new URL(script), [flag])
    pending.add(worker)
    const done = once(worker, "exit")
    let received = 0
    worker.on("message", (row) => {
      out.push(row)
      received++
      if (out.length % 10 === 0 || out.length === inputs.length) console.log(out.length, "of", inputs.length)
    })
    worker.send(group)
    const [code, signal] = await done
    pending.delete(worker)
    if (code !== 0 || received !== group.length)
      throw Error(
        "Batch " +
          i +
          " failed (" +
          (signal || code) +
          "), got " +
          received +
          " of " +
          group.length +
          " trials.",
      )
  }
  try {
    await Promise.all(Array.from({ length: Math.min(jobs, inputs.length) }, (_, i) => run(i)))
  } finally {
    for (const worker of pending) worker.kill()
  }
  return out
}
