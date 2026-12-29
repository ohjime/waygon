import { type Area, type Drawing, project, type View, type Size, type Ring, clamp } from '../models/map.ts'
import type { Directions, StreetMap } from '../repositories/operations.ts'

const palette = ['#f7c966', '#fde2aa', '#fffef1', '#ffffff', '#ffffff']
const tripPalette = ['#a8bad5', '#b7c8e0', '#e2e9f2', '#ffffff', '#ffffff']
type Label = { x: number; y: number; angle: number; name: string; level: number; length: number }
function drawNames(ctx: CanvasRenderingContext2D, names: Label[], trip: boolean, size: Size) {
  const placed: Label[] = []
  const used = new Set<string>()
  ctx.font = '500 11px Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3.5
  ctx.strokeStyle = '#ffffff'
  for (const item of names.sort((a, b) => a.level - b.level || b.length - a.length)) {
    const { x, y, angle, name, level } = item
    if (used.has(name) || placed.some((p) => Math.abs(x - p.x) < 95 && Math.abs(y - p.y) < 60)) continue
    // At city scale the road data is split into short intersection segments.
    // Label the longest segment of a major road even when its name is longer.
    const width = ctx.measureText(name).width
    if (trip && level <= 2 ? item.length < 6 : item.length < width * 0.6) continue
    if (trip) {
      const dx = Math.abs(Math.cos(angle)) * width / 2 + 7
      const dy = Math.abs(Math.sin(angle)) * width / 2 + 7
      if (x < dx || x + dx > size.width || y < dy || y + dy > size.height - 17) continue
    }
    ctx.fillStyle = level <= 2 ? '#334b5b' : '#566671'
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(Math.abs(angle) > Math.PI / 2 ? angle + Math.PI : angle)
    ctx.strokeText(name, 0, 0)
    ctx.fillText(name, 0, 0)
    ctx.restore()
    placed.push(item)
    used.add(name)
    if (placed.length >= 180) break
  }
}

export function paintStreets(
  canvas: HTMLCanvasElement,
  size: Size,
  view: View,
  data: StreetMap | null,
  route: Directions | undefined,
  ring?: Ring,
  areas?: Area[],
  drawing?: Drawing,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.ceil(size.width * ratio)
  canvas.height = Math.ceil(size.height * ratio)
  ctx.scale(ratio, ratio)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const labels: Label[] = []
  const xy = (p: View['center']) => project(view, size, p)
  const trip = (route?.points.length ?? 0) >= 2
  const colors = trip ? tripPalette : palette
  const layers = colors.map(() => new Path2D())
  for (const { name, coordinates: c, level } of data?.streets ?? []) {
    const path = layers[level] ?? layers[4]
    const pt = (i: number) => xy({ latitude: c[i] / 1e6, longitude: c[i + 1] / 1e6 })
    const a = pt(0)
    path.moveTo(a.x, a.y)
    let b = a
    for (let i = 2; i < c.length; i += 2) {
      b = pt(i)
      path.lineTo(b.x, b.y)
    }
    const x = (a.x + b.x) / 2,
      y = (a.y + b.y) / 2
    if (name && x > 35 && x < size.width - 35 && y > 16 && y < size.height - 23) {
      const angle = Math.atan2(b.y - a.y, b.x - a.x)
      labels.push({ name, x, y, level, angle, length: Math.hypot(a.y - b.y, a.x - b.x) })
    }
  }
  for (let level = 4; level >= 0; level--) {
    const width = [6.2, 5.3, 4.1, 3, 2.6][level] * clamp(2.2 / Math.sqrt(view.scale), 0.35, 2.5)
    ctx.strokeStyle = trip ? (level < 2 ? '#8396ad' : '#d0d9e3') : '#d6deda'
    ctx.lineWidth = width + 1.4
    ctx.stroke(layers[level])
    ctx.strokeStyle = colors[level]
    ctx.lineWidth = width
    ctx.stroke(layers[level])
  }
  if (ring) {
    const { x, y } = xy(ring.center)
    ctx.beginPath()
    ctx.arc(x, y, ring.meters / view.scale, 0, Math.PI * 2)
    ctx.fillStyle = '#5cb2ef30'
    ctx.fill()
    ctx.strokeStyle = '#298ad1'
    ctx.lineWidth = 2
    ctx.stroke()
  }
  for (const { paths, tint } of areas ?? []) {
    ctx.beginPath()
    for (const path of paths) {
      path.forEach((point, i) => {
        const { x, y } = xy(point)
        if (!i) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.closePath()
    }
    ctx.fillStyle = tint + '39'
    ctx.strokeStyle = tint
    ctx.lineWidth = 2
    ctx.fill('evenodd')
    ctx.stroke()
  }
  drawNames(ctx, labels, trip, size)
  if (drawing?.points.length) {
    ctx.beginPath()
    const points = drawing.points.map(xy)
    for (const [i, { x, y }] of points.entries()) {
      if (!i) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.strokeStyle = '#1663bb'
    ctx.lineWidth = 3
    ctx.stroke()
    if (points.length >= 3) {
      ctx.fillStyle = '#2489ee35'
      ctx.fill()
      ctx.save()
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(points.at(-1)!.x, points.at(-1)!.y)
      ctx.lineTo(points[0].x, points[0].y)
      ctx.stroke()
      ctx.restore()
    }
    for (const [i, { x, y }] of points.entries()) {
      ctx.beginPath()
      ctx.arc(x, y, i ? 5 : 7, 0, Math.PI * 2)
      ctx.strokeStyle = i ? '#1663bb' : '#236b42'
      ctx.fillStyle = i ? '#fff' : '#80e49d'
      ctx.lineWidth = 2
      ctx.fill()
      ctx.stroke()
    }
  }
  if (trip && route) {
    const access = new Set(route.accessSegments)
    const roads = new Path2D()
    const links = new Path2D()
    const points = route.points.map(xy)
    points.forEach(({ x, y }, i) => {
      if (!i) return
      const path = access.has(i - 1) ? links : roads
      const a = points[i - 1]
      path.moveTo(a.x, a.y)
      path.lineTo(x, y)
    })
    ctx.lineWidth = 6
    ctx.strokeStyle = '#348effbb'
    ctx.stroke(roads)
    if (access.size) {
      ctx.lineWidth = 3
      ctx.strokeStyle = '#2173d9'
      ctx.setLineDash([4, 5])
      ctx.stroke(links)
      ctx.setLineDash([])
    }
  }
}
