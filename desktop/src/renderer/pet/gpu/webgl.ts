import { compose } from './motionChannels'
import type { Atlas, Gradient, Grain, Joint, Tile } from './scene'
import { fragment, vertex } from './shaders'

interface Batch {
  tiles: Tile[]
  depth: number
  op: number
  gradient?: Gradient
  grain?: Grain
  first: number
  count: number
}

export type Prepared = { texture: WebGLTexture; scene: Atlas['scene']; batches: Batch[] }

const corners = [0, 1, 2, 2, 1, 3]
const attributes = { position: 2, texel: 2, local: 2, effects: 3, tint: 4, dash: 4 }
const stride = Object.values(attributes).reduce((sum, size) => sum + size, 0)

function createProgram(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()
  if (!program) throw new Error('Could not create avatar program.')
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)
    if (!shader) throw new Error('Could not create avatar shader.')
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) || 'Avatar shader compilation failed.')
    }
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || 'Avatar program linking failed.')
  }
  return program
}

function batchTiles(gl: WebGL2RenderingContext, tiles: Tile[]) {
  const batches: Batch[] = []
  let current: Batch | undefined
  let depth = 0
  for (const tile of tiles) {
    let op: number = gl.KEEP
    if (tile.clip) {
      // Restrict each stencil pass to its starting depth so overlapping shapes count only once.
      const remove = tile.endClip || tile.cut
      depth = remove ? tile.clip : tile.clip - 1
      op = remove ? gl.DECR : gl.INCR
    }
    const gradient = tile.paint?.gradient
    const grain = tile.paint?.grain
    if (!current || current.depth !== depth || current.op !== op ||
        current.gradient !== gradient || current.grain !== grain) {
      current = { tiles: [], depth, op, gradient, grain, first: 0, count: 0 }
      batches.push(current)
    }
    current.tiles.push(tile)
    if (tile.clip) depth = tile.endClip ? tile.clip - 1 : tile.clip
  }
  return batches
}

function writeVertices(data: Float32Array, { scene, batches }: Prepared) {
  const { width, height, density } = scene
  let n = 0
  for (const batch of batches) {
    batch.first = n / stride
    for (const tile of batch.tiles) {
      const m = tile.joint.world
      if (m[6] <= 0) continue
      const color = tile.paint?.color
      const dash = tile.paint?.dash
      for (const corner of corners) {
        const dx = (corner & 1) * tile.w
        const dy = (corner >> 1) * tile.h
        const x = tile.x + dx
        const y = tile.y + dy
        data[n++] = x * m[0] + y * m[2] + m[4]
        data[n++] = x * m[1] + y * m[3] + m[5]
        data[n++] = (tile.u + dx * density) / width
        data[n++] = (tile.v + dy * density) / height
        data[n++] = x
        data[n++] = y
        data[n++] = tile.clip ? 1 : m[6]
        data[n++] = m[7]
        data[n++] = m[8]
        data[n++] = color?.[0] ?? 0
        data[n++] = color?.[1] ?? 0
        data[n++] = color?.[2] ?? 0
        data[n++] = color ? 1 : 0
        data[n++] = dash?.offset[0] ?? 0
        data[n++] = dash?.on ?? 0
        data[n++] = dash?.period ?? 0
        data[n++] = dash?.length ?? 0
      }
    }
    batch.count = n / stride - batch.first
  }
  return n
}

function createPaintBinder(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const uniform = (name: string) => gl.getUniformLocation(program, name)
  const stopCount = uniform('stopCount')
  const stops = uniform('stops[0]')
  const coords = uniform('coords')
  const radial = uniform('radial')
  const repeating = uniform('repeating')
  const lightCount = uniform('lightCount')
  const lights = uniform('lights[0]')
  const lightColors = uniform('lightColors[0]')
  const core = uniform('core')
  const wash = uniform('wash')
  const values = new Float32Array(8 * 4)
  const colors = new Float32Array(8 * 3)

  return ({ gradient, grain }: Batch) => {
    gl.uniform1i(stopCount, gradient?.stops.length ?? 0)
    gl.uniform1i(lightCount, grain?.lights.length ?? -1)
    if (gradient) {
      gl.uniform4fv(coords, gradient.coords)
      gl.uniform1i(radial, Number(gradient.radial))
      gl.uniform1i(repeating, Number(gradient.repeat))
      for (let i = 0; i < gradient.stops.length; i++) {
        const { offset, color } = gradient.stops[i]
        values[i * 4] = color[0]
        values[i * 4 + 1] = color[1]
        values[i * 4 + 2] = color[2]
        values[i * 4 + 3] = offset
      }
      gl.uniform4fv(stops, values)
    } else if (grain) {
      const { base, accent } = grain
      gl.uniform3f(core, base[0], base[1], base[2])
      gl.uniform4f(wash, accent[0], accent[1], accent[2], grain.wash[6])
      for (let i = 0; i < grain.lights.length; i++) {
        const { x, y, r, pose, color } = grain.lights[i]
        values[i * 4] = x
        values[i * 4 + 1] = y
        values[i * 4 + 2] = r
        values[i * 4 + 3] = pose[6]
        colors[i * 3] = color[0]
        colors[i * 3 + 1] = color[1]
        colors[i * 3 + 2] = color[2]
      }
      gl.uniform4fv(lights, values)
      gl.uniform3fv(lightColors, colors)
    }
  }
}

function updateWorld(joints: Joint[]) {
  for (const joint of joints) {
    if (joint.parent) compose(joint.world, joint.parent.world, joint.local)
    else joint.world.set(joint.local)
  }
}

export function createRenderer(canvas: OffscreenCanvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, depth: false, stencil: true, powerPreference: 'low-power' })
  if (!gl || !gl.getContextAttributes()?.stencil) throw new Error('WebGL2 with stencil is unavailable.')
  const program = createProgram(gl)
  gl.useProgram(program)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.enable(gl.STENCIL_TEST)
  const multisampled = gl.getParameter(gl.SAMPLES) > 1
  const maskThreshold = gl.getUniformLocation(program, 'maskThreshold')
  const bindPaint = createPaintBinder(gl, program)
  const setMask = (mask: boolean) => {
    gl.colorMask(!mask, !mask, !mask, !mask)
    // Convert the atlas alpha into stencil coverage, or a binary edge without MSAA.
    if (!multisampled) gl.uniform1f(maskThreshold, mask ? .5 : 0)
    else if (mask) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    else gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)
  }

  const buffer = gl.createBuffer()
  if (!buffer) throw new Error('Could not create avatar buffer.')
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  const bytes = Float32Array.BYTES_PER_ELEMENT
  let offset = 0
  for (const [name, size] of Object.entries(attributes)) {
    const location = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(location)
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * bytes, offset)
    offset += size * bytes
  }
  const cache = new Map<string, Prepared>()
  let data = new Float32Array()

  return {
    prepare(key: string, atlas?: Atlas) {
      const hit = cache.get(key)
      if (hit) {
        cache.delete(key)
        cache.set(key, hit)
        return hit
      }
      if (!atlas) return

      if (cache.size === 2) {
        const [oldest, entry] = cache.entries().next().value!
        gl.deleteTexture(entry.texture)
        cache.delete(oldest)
      }
      const texture = gl.createTexture()
      if (!texture) throw new Error('Could not create avatar texture.')
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.bitmap)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.generateMipmap(gl.TEXTURE_2D)
      const floats = atlas.scene.tiles.length * corners.length * stride
      if (floats > data.length) {
        data = new Float32Array(floats)
        gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
      }
      const entry = { scene: atlas.scene, texture, batches: batchTiles(gl, atlas.scene.tiles) }
      cache.set(key, entry)
      return entry
    },

    check() {
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('Avatar rendering failed.')
    },

    draw(prepared: Prepared, scale: number) {
      const { scene, texture, batches } = prepared
      const size = Math.round(scene.size * 2 * scale)
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = canvas.height = size
        gl.viewport(0, 0, size, size)
      }
      updateWorld(scene.joints)
      const n = writeVertices(data, prepared)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
      if (!n) return
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n)
      let masking = false
      for (const batch of batches) {
        if (!batch.count) continue
        const mask = batch.op !== gl.KEEP
        if (mask !== masking) {
          masking = mask
          setMask(mask)
        }
        gl.stencilFunc(gl.EQUAL, batch.depth, 0xff)
        gl.stencilOp(gl.KEEP, gl.KEEP, batch.op)
        bindPaint(batch)
        gl.drawArrays(gl.TRIANGLES, batch.first, batch.count)
      }
      if (masking) setMask(false)
    },
  }
}
