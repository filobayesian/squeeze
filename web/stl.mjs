// Undo benchmark/export_web.py's lossless byte shuffle. The simulator still
// reads the original binary STL, including every normal and triangle in order.
function bytes(encoded) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded)
  const raw = atob(encoded)
  const data = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; ++i) data[i] = raw.charCodeAt(i)
  return data
}

function records(encoded, width) {
  const packed = bytes(encoded)
  if (packed.length % width) throw Error("Incomplete mesh records")
  const count = packed.length / width
  const result = new Uint8Array(packed.length)
  for (let column = 0; column < width; ++column) {
    for (let row = 0; row < count; ++row) {
      result[row * width + column] = packed[column * count + row]
    }
  }
  return result
}

export function restoreSTL(asset) {
  // A browser may still have the first release of station.pack in its cache.
  if (typeof asset === "string") return bytes(asset)
  const header = bytes(asset.header)
  if (header.length !== 84) throw Error("Invalid mesh header")
  const count = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(80, true)
  const normals = records(asset.normals, 12)
  const vertices = records(asset.vertices, 12)
  const faces = new DataView(records(asset.faces, 6).buffer)
  if (!count || normals.length !== count * 12 || faces.byteLength !== count * 6)
    throw Error("Inconsistent mesh sizes")
  const out = new Uint8Array(84 + count * 50)
  out.set(header)
  for (let i = 0; i < count; ++i) {
    const start = 84 + 50 * i
    out.set(normals.subarray(12 * i, 12 * i + 12), start)
    for (let j = 0; j < 3; ++j) {
      const offset = faces.getUint16(6 * i + 2 * j, true) * 12
      if (offset >= vertices.length) throw Error("Missing mesh vertex")
      out.set(vertices.subarray(offset, offset + 12), start + 12 + j * 12)
    }
    // Uint8Array initializes the last two STL attribute bytes to zero.
  }
  return out
}
