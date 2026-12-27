import { type Area, type Drawing, project, type View, type Size, type Ring, clamp } from '../models/map.ts'
import type { Point } from '../models/rides.ts'
import type { StreetMap } from '../repositories/operations.ts'

const palette = ['#f7c966', '#fde2aa', '#fffef1', '#ffffff', '#ffffff']
type Label = { x: number; y: number; angle: number; name: string; level: number; length: number }
function drawNames(ctx: CanvasRenderingContext2D, names: Label[]) {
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
    if (item.length < ctx.measureText(name).width * 0.6) continue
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
  route: Point[],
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
  const xy = (p: Point) => project(view, size, p)
  const layers = palette.map(() => new Path2D())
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
    ctx.strokeStyle = '#d6deda'
    ctx.lineWidth = width + 1.4
    ctx.stroke(layers[level])
    ctx.strokeStyle = palette[level]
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
  drawNames(ctx, labels)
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
  if (route.length >= 2) {
    ctx.beginPath()
    route.forEach((p, i) => {
      const { x, y } = xy(p)
      if (!i) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.lineWidth = 7
    ctx.strokeStyle = '#154caa'
    ctx.stroke()
    ctx.lineWidth = 4
    ctx.strokeStyle = '#3b86f8'
    ctx.stroke()
  }
}
