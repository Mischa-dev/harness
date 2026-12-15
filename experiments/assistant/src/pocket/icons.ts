// The app's icons as PNG, drawn at run time from src/web/icon.svg, with no build step and no
// image library. A phone wants square PNGs in a few sizes (192 and 512 for Android, 180 for the
// iPhone's home screen); the dashboard's own icon is an SVG.
//
// This draws the small part of SVG that icon.svg uses: a viewBox, <rect> (with rx) and <circle>,
// each filled and or stroked with a plain colour. Every pixel is sampled 4 x 4 times, so edges
// are smooth. Change icon.svg and the PNGs follow. If the icon ever uses something this cannot
// draw (a path, a gradient), iconPng() says so by returning undefined, and the manifest offers
// the SVG alone, which most browsers take.
//
// "maskable" draws the same icon for launchers that cut their own shape out of it: the first
// shape's colour fills the whole square and the rest is shrunk into the safe middle. "badge" is
// the white silhouette a phone shows in its status bar.

import { readFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'

type Rgba = [number, number, number, number]
type Shape = { kind: 'rect'; x: number; y: number; w: number; h: number; rx: number; fill?: Rgba; stroke?: Rgba; width: number } | { kind: 'circle'; cx: number; cy: number; r: number; fill?: Rgba; stroke?: Rgba; width: number }
type Drawing = { box: [number, number, number, number]; shapes: Shape[] }
export type Look = 'plain' | 'maskable' | 'badge'
const WHITE: Rgba = [255, 255, 255, 255]

const NAMED: Record<string, Rgba> = { white: [255, 255, 255, 255], black: [0, 0, 0, 255] }

function colour(value: string | undefined): Rgba | undefined {
  if (!value || value === 'none') return undefined
  if (NAMED[value]) return NAMED[value]
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1]
  if (!hex) throw Error(`colour "${value}"`)
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16), 255]
}

/** The shapes of an SVG, or undefined when it holds something this file cannot draw. */
export function readSvg(svg: string): Drawing | undefined {
  try {
    const box = /viewBox="([\d.\s-]+)"/.exec(svg)?.[1]?.trim().split(/\s+/).map(Number)
    if (!box || box.length !== 4 || box.some((n) => !Number.isFinite(n))) return undefined
    const shapes: Shape[] = []
    for (const [, tag, attributes] of svg.matchAll(/<(\w+)([^>]*)\/?>/g)) {
      if (tag === 'svg') continue
      const a = Object.fromEntries([...attributes!.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]))
      const num = (key: string, fallback = 0) => (a[key] === undefined ? fallback : Number(a[key]))
      const paint = { fill: colour(a.fill ?? 'black'), stroke: colour(a.stroke), width: num('stroke-width', 1) }
      if (tag === 'rect') shapes.push({ kind: 'rect', x: num('x'), y: num('y'), w: num('width'), h: num('height'), rx: num('rx', num('ry')), ...paint })
      else if (tag === 'circle') shapes.push({ kind: 'circle', cx: num('cx'), cy: num('cy'), r: num('r'), ...paint })
      else return undefined
    }
    return { box: box as Drawing['box'], shapes }
  } catch {
    return undefined
  }
}

/** Signed distance from a point to a shape's outline: negative inside. */
function distance(shape: Shape, x: number, y: number): number {
  if (shape.kind === 'circle') return Math.hypot(x - shape.cx, y - shape.cy) - shape.r
  const r = Math.min(shape.rx, shape.w / 2, shape.h / 2)
  const qx = Math.abs(x - (shape.x + shape.w / 2)) - (shape.w / 2 - r)
  const qy = Math.abs(y - (shape.y + shape.h / 2)) - (shape.h / 2 - r)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

/**
 * RGBA pixels of a drawing at size x size. "maskable": the background fills the square and the
 * rest is shrunk into the middle. "badge": the small one-colour picture a phone shows in its
 * status bar: everything but the background, in white, on nothing.
 */
function rasterize(drawing: Drawing, size: number, look: Look): Uint8Array {
  if (look === 'badge') drawing = { box: drawing.box, shapes: drawing.shapes.slice(1).map((s) => ({ ...s, fill: s.fill && WHITE, stroke: s.stroke && WHITE })) }
  const maskable = look === 'maskable'
  const [bx, by, bw, bh] = drawing.box
  const pixels = new Uint8Array(size * size * 4)
  const n = 4
  // A maskable icon: background over everything, the rest at 70% in the middle.
  const shrink = maskable ? 0.7 : 1
  const back = maskable ? drawing.shapes[0]?.fill : undefined
  /** The width of one pixel in the icon's units, a little more to be safe. */
  const pixel = (Math.max(bw, bh) / size / shrink) * 1.5
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0
      let g = 0
      let b = 0
      let alpha = 0
      // Away from every edge one sample says it all; only pixels on an edge are sampled 16 times.
      const cx = bx + (((px + 0.5) / size - 0.5) / shrink + 0.5) * bw
      const cy = by + (((py + 0.5) / size - 0.5) / shrink + 0.5) * bh
      const near = drawing.shapes.some((shape) => {
        const d = distance(shape, cx, cy)
        return Math.abs(d) < pixel || (!!shape.stroke && Math.abs(Math.abs(d) - shape.width / 2) < pixel)
      })
      const m = near ? n : 1
      for (let sy = 0; sy < m; sy++) {
        for (let sx = 0; sx < m; sx++) {
          // The sample point in the icon's own units.
          const ux = ((px + (sx + 0.5) / m) / size - 0.5) / shrink + 0.5
          const uy = ((py + (sy + 0.5) / m) / size - 0.5) / shrink + 0.5
          const x = bx + ux * bw
          const y = by + uy * bh
          let c: Rgba | undefined = back
          for (const shape of drawing.shapes) {
            const d = distance(shape, x, y)
            if (shape.fill && d <= 0) c = shape.fill
            if (shape.stroke && Math.abs(d) <= shape.width / 2) c = shape.stroke
          }
          if (!c) continue
          r += c[0]
          g += c[1]
          b += c[2]
          alpha += c[3]
        }
      }
      const at = (py * size + px) * 4
      const samples = m * m
      // Colours are averaged over the samples that hit something, so a soft edge does not darken.
      const hits = alpha / 255
      if (hits) {
        pixels[at] = Math.round(r / hits)
        pixels[at + 1] = Math.round(g / hits)
        pixels[at + 2] = Math.round(b / hits)
      }
      pixels[at + 3] = Math.round(alpha / samples)
    }
  }
  return pixels
}

function chunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, sum])
}

/** A PNG file of RGBA pixels. */
export function encodePng(pixels: Uint8Array, width: number, height: number): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8) // 8 bits, RGBA, deflate, no filter method, no interlace
  // Each row starts with its filter type: 0, none.
  const rows = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) Buffer.from(pixels.buffer, pixels.byteOffset + y * width * 4, width * 4).copy(rows, y * (width * 4 + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

export const ICON_SVG = new URL('../web/icon.svg', import.meta.url)

const made = new Map<string, Buffer | null>()
/**
 * The icon as a PNG of this size, drawn once per run and kept. Undefined when icon.svg holds
 * something this file cannot draw.
 */
export function iconPng(size: number, look: Look = 'plain', svg?: string): Buffer | undefined {
  const key = `${size}:${look}:${svg ?? ''}`
  if (!made.has(key)) {
    const drawing = readSvg(svg ?? readFileSync(ICON_SVG, 'utf8'))
    made.set(key, drawing ? encodePng(rasterize(drawing, size, look), size, size) : null)
  }
  return made.get(key) ?? undefined
}

/** The colour of the icon's background, for the manifest's theme. */
export function iconColour(svg?: string): string | undefined {
  const first = readSvg(svg ?? readFileSync(ICON_SVG, 'utf8'))?.shapes[0]?.fill
  return first ? `#${first.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}` : undefined
}
