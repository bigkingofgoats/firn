import { Axis, Cartesian3, Matrix3, Matrix4, Quaternion } from 'cesium'

/**
 * Turns a one-mesh glTF binary (.glb) into one that draws `count` copies of the mesh in a single
 * batch (the EXT_mesh_gpu_instancing extension). Drawing hundreds of pylons or cabins as one
 * model instead of hundreds of models saves most of the processor time they cost per frame.
 *
 * Each copy can have its own transform, given in the same frame as the model matrix and for the
 * model as Cesium shows it (Z up, X forward), like the matrices the lift layer used to build per
 * model. With `featureIds`, each copy also gets its index as feature ID 0, for shaders.
 */
export function instancedGlb(glb: ArrayBuffer, count: number, transforms?: Matrix4[], featureIds = false): Uint8Array {
  const view = new DataView(glb)
  const jsonLength = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength)))
  const binHeader = 20 + jsonLength
  const binLength = view.getUint32(binHeader, true)
  const bin = new Uint8Array(glb, binHeader + 8, binLength)

  // Per-copy data: translation, rotation, scale and feature ID, appended to the binary chunk.
  const translation = new Float32Array(count * 3)
  const rotation = new Float32Array(count * 4)
  const scale = new Float32Array(count * 3)
  const ids = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    rotation[i * 4 + 3] = 1
    scale.fill(1, i * 3, i * 3 + 3)
    ids[i] = i
    if (transforms) toGltfTrs(transforms[i], translation, rotation, scale, i)
  }
  const parts: { data: Float32Array; type: string; min?: number[]; max?: number[] }[] = [
    { data: translation, type: 'VEC3', ...minMax(translation, 3) },
    { data: rotation, type: 'VEC4' },
    { data: scale, type: 'VEC3' },
  ]
  if (featureIds) parts.push({ data: ids, type: 'SCALAR' })

  let offset = align4(binLength)
  const accessors: number[] = []
  for (const p of parts) {
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: p.data.byteLength })
    accessors.push(json.accessors.length)
    json.accessors.push({
      bufferView: json.bufferViews.length - 1,
      componentType: 5126,
      count,
      type: p.type,
      ...(p.min ? { min: p.min, max: p.max } : {}),
    })
    offset += align4(p.data.byteLength)
  }
  const newBinLength = offset
  json.buffers[0].byteLength = newBinLength

  const node = json.nodes.find((n: { mesh?: number }) => n.mesh !== undefined)
  node.extensions = {
    ...(node.extensions ?? {}),
    EXT_mesh_gpu_instancing: {
      attributes: {
        TRANSLATION: accessors[0],
        ROTATION: accessors[1],
        SCALE: accessors[2],
        ...(featureIds ? { _FEATURE_ID_0: accessors[3] } : {}),
      },
    },
    ...(featureIds ? { EXT_instance_features: { featureIds: [{ featureCount: count, attribute: 0 }] } } : {}),
  }
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), 'EXT_mesh_gpu_instancing', ...(featureIds ? ['EXT_instance_features'] : [])])]

  // Reassemble the binary: header, JSON chunk (padded with spaces), binary chunk.
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json))
  const jsonPadded = align4(jsonBytes.length)
  if (jsonPadded !== jsonBytes.length) {
    const padded = new Uint8Array(jsonPadded).fill(0x20)
    padded.set(jsonBytes)
    jsonBytes = padded
  }
  const total = 12 + 8 + jsonBytes.length + 8 + newBinLength
  const out = new Uint8Array(total)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, 0x46546c67, true) // "glTF"
  dv.setUint32(4, 2, true)
  dv.setUint32(8, total, true)
  dv.setUint32(12, jsonBytes.length, true)
  dv.setUint32(16, 0x4e4f534a, true) // "JSON"
  out.set(jsonBytes, 20)
  const b = 20 + jsonBytes.length
  dv.setUint32(b, newBinLength, true)
  dv.setUint32(b + 4, 0x004e4942, true) // "BIN\0"
  out.set(bin, b + 8)
  let o = b + 8 + align4(binLength)
  for (const p of parts) {
    out.set(new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.byteLength), o)
    o += align4(p.data.byteLength)
  }
  return out
}

const align4 = (n: number) => (n + 3) & ~3

function minMax(a: Float32Array, size: number) {
  const min = new Array(size).fill(Infinity)
  const max = new Array(size).fill(-Infinity)
  for (let i = 0; i < a.length; i++) {
    const k = i % size
    min[k] = Math.min(min[k], a[i])
    max[k] = Math.max(max[k], a[i])
  }
  return { min, max }
}

// glTF models are Y up; Cesium turns them Z up after the instance transforms are applied. A copy
// placed with matrix T (in Cesium's Z-up model frame) therefore needs A⁻¹·T·A in glTF's frame.
// Axis.Y_UP_TO_Z_UP is a Matrix4 at runtime but missing from Cesium's type definitions.
const A = (Axis as unknown as { Y_UP_TO_Z_UP: Matrix4 }).Y_UP_TO_Z_UP
const A_INV = Matrix4.inverseTransformation(A, new Matrix4())
const scratch = new Matrix4()
const m3 = new Matrix3()
const q = new Quaternion()
const col = new Cartesian3()

function toGltfTrs(t: Matrix4, tr: Float32Array, rot: Float32Array, sc: Float32Array, i: number) {
  Matrix4.multiply(A_INV, t, scratch)
  Matrix4.multiply(scratch, A, scratch)
  tr[i * 3] = scratch[12]
  tr[i * 3 + 1] = scratch[13]
  tr[i * 3 + 2] = scratch[14]
  // The upper 3×3 is rotation × scale (scale applied first): column lengths are the scale.
  Matrix4.getMatrix3(scratch, m3)
  for (let c = 0; c < 3; c++) {
    Matrix3.getColumn(m3, c, col)
    const s = Cartesian3.magnitude(col) || 1
    sc[i * 3 + c] = s
    Matrix3.setColumn(m3, c, Cartesian3.divideByScalar(col, s, col), m3)
  }
  Quaternion.fromRotationMatrix(m3, q)
  rot[i * 4] = q.x
  rot[i * 4 + 1] = q.y
  rot[i * 4 + 2] = q.z
  rot[i * 4 + 3] = q.w
}
