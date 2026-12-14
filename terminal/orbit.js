// Procedural copper terminator and orbital survey reticle. No external assets.
export function orbit(canvas) {
  const w = (canvas.width = 1800),
    h = (canvas.height = 500)
  const ctx = canvas.getContext('2d')
  let seed = 59
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const field = Float32Array.from({ length: 65536 }, random)
  const at = (x, y) => field[(x & 255) + ((y & 255) << 8)]
  const mix = (a, b, t) => a + (b - a) * t
  function noise(x, y) {
    const i = Math.floor(x),
      j = Math.floor(y)
    return mix(mix(at(i, j), at(i + 1, j), x - i), mix(at(i, j + 1), at(i + 1, j + 1), x - i), y - j)
  }
  const image = ctx.createImageData(w, h)
  const cx = 1490,
    cy = 524,
    r = 459
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / r,
        dy = (y - cy) / r,
        d = Math.hypot(dx, dy)
      const glare = Math.max(0, -dx * 0.85 - dy * 0.55)
      const grain = (random() - 0.5) * 10
      let light = (noise(x / 180, y / 115) + noise(x / 90, y / 32) * 0.38) * 55 * (x / w) ** 2
      light += 150 * glare * Math.exp(-Math.abs(d - 1) * 12)
      if (d <= 1) {
        const z = Math.sqrt(1 - d * d)
        const u = x / 65 + z * 6,
          v = y / 38 + z * 5
        const land =
          noise(u, v) +
          noise(u * 3, v * 3) * 0.64 +
          noise(u * 12, v * 12) * 0.46 +
          noise(u * 37, v * 37) * 0.3
        light =
          18 * land +
          Math.max(0, glare - z * 1.06) * 175 * (land - 0.28) +
          180 * Math.exp((d - 1) * 95) * glare
      } else if (random() < 0.003) light += random() * 170
      const i = (x + y * w) * 4
      image.data[i] = 12 + grain + light
      image.data[i + 1] = 15 + grain + light * 0.48 + Math.max(0, light - 200) * 0.6
      image.data[i + 2] = 19 + grain + light * 0.2 + Math.max(0, light - 200) * 0.65
      image.data[i + 3] = 255
    }
  ctx.putImageData(image, 0, 0)
  ctx.strokeStyle = '#f9dab17a'
  for (const k of [0, 1, 2]) {
    ctx.beginPath()
    ctx.setLineDash(k === 1 ? [3, 9] : [])
    ctx.ellipse(cx, cy, 1000, 212 + k * 45, -0.36, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.strokeStyle = '#ffdda8'
  ctx.lineWidth = 2
  const x = 1005,
    y = 348
  ctx.beginPath()
  ctx.arc(x, y, 13, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = '#ffcb8e'
  ctx.fillRect(x - 4, y - 4, 8, 8)
  ctx.beginPath()
  ctx.moveTo(x + 9, y - 9)
  ctx.lineTo(x + 80, y - 80)
  ctx.lineTo(x + 155, y - 80)
  ctx.stroke()
  for (let i = 0; i < 55; i++) ctx.fillRect(32 * i + 35, 18, 1, i % 5 ? 6 : 14)
}
