import { createServer } from "node:http"
import fs from "node:fs/promises"
import path from "node:path"
import { chromium } from "playwright"
import { fileURLToPath } from "node:url"
export const dir = fileURLToPath(new URL("../../runs/browser-tests/", import.meta.url))
const root = fileURLToPath(new URL("../../docs", import.meta.url))
await fs.mkdir(dir, { recursive: true })
const types = {
  wasm: "application/wasm",
  js: "text/javascript",
  json: "application/json",
  html: "text/html",
  css: "text/css",
  mp4: "video/mp4",
  pack: "application/octet-stream",
  webp: "image/webp",
  jpg: "image/jpeg",
  woff2: "font/woff2",
  svg: "image/svg+xml",
  pdf: "application/pdf",
}
export async function begin(fn) {
  let server, browser
  try {
    server = createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1")
      try {
        const p = decodeURIComponent(url.pathname)
        if (!p.startsWith("/squeeze/")) throw Error("path")
        const dest = path.resolve(root, p.slice(9) + (p.endsWith("/") ? "index.html" : ""))
        if (!dest.startsWith(root + "/")) throw Error("wrong path")
        const data = await fs.readFile(dest),
          ext = path.extname(dest).slice(1)
        res.writeHead(200, {
          "Content-Type": types[ext] || "application/octet-stream",
          "Content-Length": data.length,
        })
        res.end(data)
      } catch {
        res.writeHead(404)
        res.end("Missing")
      }
    })
    await new Promise((ok, no) => {
      server.on("error", no)
      server.listen(0, "127.0.0.1", ok)
    })
    const base = "http://127.0.0.1:" + server.address().port + "/squeeze/"
    browser = await chromium.launch({
      headless: true,
      args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-background-networking"],
    })
    await fn(browser, base)
  } finally {
    await browser?.close()
    server?.close()
    server?.closeAllConnections()
  }
}
