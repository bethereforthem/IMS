'use client'

import { useEffect, useRef } from 'react'
import type { ResolvedTheme } from '@/lib/theme'

// ---------------------------------------------------------------------------
// The backdrop every public screen sits on.
//
// This is the sign-in screen's background, lifted out of that page unchanged so
// the landing page and the Support Center can stand on the same one. It was
// moved rather than copied deliberately: two divergent copies of a 150-line
// canvas engine is how the front door and the sign-in screen end up looking
// like two different products after one of them is tweaked.
//
// Three layers, in this order and with these exact z-indexes — the sign-in page
// declared them inline and the landing page needs the identical stack:
//
//   1  video    the ambient footage, held at low opacity
//   2  canvas   the network / matrix / radar animation drawn below
//   3  scrim    the field the content is read against
//
// Everything is `fixed`, so a page that scrolls (the landing page) keeps the
// same still backdrop rather than dragging it up the screen.
// ---------------------------------------------------------------------------

/**
 * The terminal animation is drawn to a canvas, so no stylesheet reaches it —
 * every colour it uses has to be selected in JS. Light mode keeps the same
 * green signal identity but inverts the field it is drawn on and deepens the
 * hue, because 34,197,94 on white is barely visible.
 */
export const CANVAS_PALETTE = {
  dark: {
    accent: '34,197,94',
    fade: 'rgba(0,0,0,0.18)',
    rain: (a: number) => `rgba(200,255,220,${a})`,
    scanline: 'rgba(0,0,0,0.03)',
    hexAlpha: 0.06,
    linkAlpha: 0.3,
    vignette: 'radial-gradient(ellipse at center, transparent 30%, rgba(0,0,0,0.75) 70%, rgba(0,0,0,0.97) 100%)',
  },
  light: {
    accent: '21,128,61',
    fade: 'rgba(241,245,249,0.22)',
    rain: (a: number) => `rgba(20,83,45,${a})`,
    scanline: 'rgba(15,23,42,0.03)',
    hexAlpha: 0.1,
    linkAlpha: 0.22,
    vignette: 'radial-gradient(ellipse at center, transparent 30%, rgba(226,232,240,0.8) 70%, rgba(241,245,249,0.97) 100%)',
  },
} as const

// ── Animated canvas background (cyber network + matrix) ──────────────────────

export function CyberCanvas({ theme }: { theme: ResolvedTheme }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const pal = CANVAS_PALETTE[theme]
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const resize = () => {
      canvas.width  = window.innerWidth
      canvas.height = window.innerHeight
    }
    resize()
    window.addEventListener('resize', resize)

    // ── Node network ──
    type Node = { x: number; y: number; vx: number; vy: number; r: number; pulse: number }
    const nodes: Node[] = Array.from({ length: 60 }, () => ({
      x:     Math.random() * canvas.width,
      y:     Math.random() * canvas.height,
      vx:    (Math.random() - 0.5) * 0.4,
      vy:    (Math.random() - 0.5) * 0.4,
      r:     Math.random() * 2 + 1,
      pulse: Math.random() * Math.PI * 2,
    }))

    // ── Matrix rain ──
    const fontSize = 12
    const cols = Math.floor(canvas.width / fontSize)
    const drops: number[] = Array(cols).fill(0).map(() => Math.random() * -100)
    const matChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#$&%アイウエオカキクケコ'

    // ── Radar sweep ──
    let radarAngle = 0

    // ── Hex grid ──
    // arrow const, not a hoisted declaration, so the `ctx` non-null narrowing holds
    const drawHex = (cx: number, cy: number, size: number, alpha: number) => {
      ctx.beginPath()
      for (let i = 0; i < 6; i++) {
        const angle = (Math.PI / 3) * i - Math.PI / 6
        const px = cx + size * Math.cos(angle)
        const py = cy + size * Math.sin(angle)
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)
      }
      ctx.closePath()
      ctx.strokeStyle = `rgba(${pal.accent},${alpha})`
      ctx.lineWidth = 0.4
      ctx.stroke()
    }

    let frame = 0

    const draw = () => {
      frame++
      const w = canvas.width
      const h = canvas.height

      // Background fade
      ctx.fillStyle = pal.fade
      ctx.fillRect(0, 0, w, h)

      // ── Hex grid (static, very faint) ──
      if (frame === 1) {
        const hexSize = 38
        const hexW = hexSize * 2
        const hexH = Math.sqrt(3) * hexSize
        for (let row = -1; row < h / hexH + 2; row++) {
          for (let col = -1; col < w / hexW + 2; col++) {
            const cx = col * hexW * 0.75
            const cy = row * hexH + (col % 2 === 0 ? 0 : hexH / 2)
            drawHex(cx, cy, hexSize, pal.hexAlpha)
          }
        }
      }

      // ── Matrix rain ──
      ctx.font = `${fontSize}px monospace`
      for (let i = 0; i < cols; i++) {
        const char = matChars[Math.floor(Math.random() * matChars.length)]
        const y    = drops[i] * fontSize
        // Leading char: bright white
        ctx.fillStyle = pal.rain(Math.random() * 0.6 + 0.2)
        ctx.fillText(char, i * fontSize, y)
        // Trail chars handled by fade
        if (y > h && Math.random() > 0.978) drops[i] = 0
        drops[i] += 0.5
      }

      // ── Node network ──
      nodes.forEach(n => {
        n.x += n.vx; n.y += n.vy; n.pulse += 0.03
        if (n.x < 0 || n.x > w) n.vx *= -1
        if (n.y < 0 || n.y > h) n.vy *= -1
      })

      // Draw connections
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const dx   = nodes[i].x - nodes[j].x
          const dy   = nodes[i].y - nodes[j].y
          const dist = Math.sqrt(dx * dx + dy * dy)
          if (dist < 160) {
            const alpha = (1 - dist / 160) * pal.linkAlpha
            ctx.strokeStyle = `rgba(${pal.accent},${alpha})`
            ctx.lineWidth   = 0.6
            ctx.beginPath()
            ctx.moveTo(nodes[i].x, nodes[i].y)
            ctx.lineTo(nodes[j].x, nodes[j].y)
            ctx.stroke()
          }
        }
      }

      // Draw nodes
      nodes.forEach(n => {
        const glow = Math.sin(n.pulse) * 0.5 + 0.5
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r + glow * 1.5, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(${pal.accent},${0.4 + glow * 0.4})`
        ctx.fill()
      })

      // ── Radar sweep (top-right corner) ──
      radarAngle = (radarAngle + 0.012) % (Math.PI * 2)
      const rx = w * 0.82, ry = h * 0.22, rr = Math.min(w, h) * 0.14
      // Radar circle
      ctx.strokeStyle = `rgba(${pal.accent},0.12)`
      ctx.lineWidth   = 1
      ;[0.33, 0.66, 1].forEach(s => {
        ctx.beginPath()
        ctx.arc(rx, ry, rr * s, 0, Math.PI * 2)
        ctx.stroke()
      })
      // Cross hairs
      ctx.strokeStyle = `rgba(${pal.accent},0.08)`
      ctx.beginPath(); ctx.moveTo(rx - rr, ry); ctx.lineTo(rx + rr, ry); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(rx, ry - rr); ctx.lineTo(rx, ry + rr); ctx.stroke()
      // Sweep gradient
      ctx.save()
      ctx.translate(rx, ry)
      ctx.rotate(radarAngle)
      const grad = ctx.createLinearGradient(0, 0, rr, 0)
      grad.addColorStop(0, `rgba(${pal.accent},0.5)`)
      grad.addColorStop(1, `rgba(${pal.accent},0)`)
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.arc(0, 0, rr, -0.4, 0)
      ctx.fillStyle = grad
      ctx.fill()
      ctx.restore()
      // Blip
      const bx = rx + Math.cos(radarAngle * 0.7 + 1.2) * rr * 0.55
      const by = ry + Math.sin(radarAngle * 0.7 + 1.2) * rr * 0.55
      ctx.beginPath()
      ctx.arc(bx, by, 2.5, 0, Math.PI * 2)
      ctx.fillStyle = `rgba(${pal.accent},0.9)`
      ctx.fill()

      // ── Scan line overlay ──
      const scanY = (frame * 2) % h
      const scanGrad = ctx.createLinearGradient(0, scanY - 60, 0, scanY + 2)
      scanGrad.addColorStop(0, `rgba(${pal.accent},0)`)
      scanGrad.addColorStop(1, `rgba(${pal.accent},0.04)`)
      ctx.fillStyle = scanGrad
      ctx.fillRect(0, scanY - 60, w, 62)

      // Horizontal scan lines (CRT effect)
      ctx.fillStyle = pal.scanline
      for (let y = 0; y < h; y += 3) {
        ctx.fillRect(0, y, w, 1)
      }
    }

    const id = setInterval(draw, 33)
    return () => { clearInterval(id); window.removeEventListener('resize', resize) }
  }, [theme])

  return <canvas ref={canvasRef} className="fixed inset-0 w-full h-full" />
}

/**
 * The whole stack — video, animation and scrim — as one element.
 *
 * The three layers were written out at the sign-in page's top level and are
 * reproduced here byte for byte, including the inline z-indexes: they have to
 * stay below the page's own content, which declares `zIndex: 10` upwards.
 */
export function CyberBackdrop({ theme }: { theme: ResolvedTheme }) {
  return (
    <>
      {/* ── Video background ── */}
      <video
        className="fixed inset-0 w-full h-full object-cover"
        style={{ opacity: 0.28, zIndex: 1 }}
        autoPlay muted loop playsInline
        poster="/bg-poster.jpg"
      >
        <source src="/bg.mp4" type="video/mp4" />
        <source src="/bg.webm" type="video/webm" />
      </video>

      {/* ── Canvas animation layer ── */}
      <div className="fixed inset-0" style={{ zIndex: 2 }}>
        <CyberCanvas theme={theme} />
      </div>

      {/* ── Dark overlay ── */}
      {/* Scrim over the video. Dark mode deepens it; light mode lifts the field so
          the panel reads as a light surface rather than a hole. */}
      <div className="fixed inset-0 bg-slate-100/70 dark:bg-black/55" style={{ zIndex: 3 }} />
    </>
  )
}
