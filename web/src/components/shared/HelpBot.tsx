'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import dynamic from 'next/dynamic'
import { useTranslation } from './I18nProvider'
import { getAccessToken } from '@/lib/session'
import {
  HELP_SUGGESTIONS, HELP_TOPIC_BY_ID, helpHref, matchChatIntent, matchGlossaryTerm,
  matchHelpTopic, type HelpTopic,
} from '@/lib/help-knowledge'
import { isChartForbidden, matchChartIntent, type HelpChartSpec } from '@/lib/help-charts'
import { ExternalLink, LifeBuoy, Send, X } from 'lucide-react'
import clsx from 'clsx'

// Loaded on demand: ECharts has no business in the initial bundle of a page
// that may never open the assistant.
const HelpChart = dynamic(() => import('./HelpChart'), { ssr: false })

/**
 * HelpBot — the in-app helper for "how do I…?".
 *
 * Two layers, in this order:
 *
 *   1. The reviewed knowledge base in lib/help-knowledge — small talk first
 *      ("hello" must never be met with "no exact answer"), then the topics.
 *      Instant, offline, free, answered in the operator's locale.
 *   2. A chart (lib/help-charts + Apache ECharts) when the question asks for
 *      numbers about the register: counted from the app's own endpoints in
 *      the browser, so it renders offline too and can never invent a figure.
 *   3. A local model via `/api/help` — Ollama, LM Studio or llama.cpp on this
 *      machine, auto-detected — for free-form questions neither layer fits.
 *      Only signed-in operators reach it. On any failure it degrades to
 *      layer 1's "I don't have an exact answer" rather than showing an error:
 *      a help widget that fails loudly teaches people not to ask for help.
 *
 * It renders nothing but t() strings. That is not a style preference: the
 * untranslated-surface budget in scripts/extract-i18n.js fails the build when
 * readable English lands in a component, and a help assistant that only helps
 * English speakers would be the worst possible place for that to happen.
 */
interface HelpMessage {
  id: number
  from: 'user' | 'bot'
  text: string
  /** In-app destination for the answer, when one exists for this section. */
  href?: string | null
  /** A counted chart instead of (as well as) prose. */
  chart?: HelpChartSpec
  /** The prose came from a local model, worth saying so. */
  viaLocal?: boolean
}

export function HelpBot() {
  const { t, locale, intlLocale } = useTranslation()
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<'chart' | 'model' | null>(null)
  const [messages, setMessages] = useState<HelpMessage[]>([])
  const nextId = useRef(1)
  const scrollRef = useRef<HTMLDivElement>(null)

  // The first section of the path is the institution the operator is inside
  // (`/rib/cases` -> `rib`); helpHref uses it to link only to pages that exist
  // for that institution.
  const section = pathname.split('/')[1] ?? ''

  const push = (m: Omit<HelpMessage, 'id'>) =>
    setMessages(prev => [...prev, { ...m, id: nextId.current++ }])

  const toggle = () => {
    const next = !open
    if (next && messages.length === 0) {
      push({ from: 'bot', text: t('help.greeting') })
    }
    setOpen(next)
  }

  const answerTopic = (topic: HelpTopic) => {
    push({ from: 'bot', text: t(topic.answerKey), href: helpHref(topic, section) })
  }

  const ask = async (raw: string) => {
    const question = raw.trim()
    if (!question || busy) return
    setDraft('')
    push({ from: 'user', text: question })

    // 1. Small talk — checked first so "hello" is greeted, not rejected.
    const chat = matchChatIntent(question)
    if (chat) {
      push({ from: 'bot', text: t(chat.replyKey) })
      return
    }

    // 2. "What does X mean?" — answered from the app's own glossary, so the
    //    assistant never explains a code differently from the tooltip beside it.
    const glossaryKey = matchGlossaryTerm(question)
    if (glossaryKey) {
      push({ from: 'bot', text: t(glossaryKey) })
      return
    }

    // 3. Numbers about the register get a chart, counted from the app's own
    //    endpoints. Signed-out there is nothing to count, so fall through to
    //    the reviewed no-answer text.
    const chartIntent = matchChartIntent(question)
    if (chartIntent) {
      if (!getAccessToken()) {
        push({ from: 'bot', text: t('help.noMatch') })
        return
      }
      setBusy('chart')
      try {
        const spec = await chartIntent.load({ t, intlLocale })
        if (spec.values.length === 0 || spec.values.every(v => v === 0)) {
          push({ from: 'bot', text: t('help.chart.empty') })
        } else {
          push({ from: 'bot', text: '', chart: spec })
        }
      } catch (e) {
        // A 403 is an answer, not a failure: the operator's role may not read
        // that register, and saying so beats pretending the data is broken.
        push({
          from: 'bot',
          text: isChartForbidden(e) ? t('help.chart.forbidden') : t('help.chart.failed'),
        })
      } finally {
        setBusy(null)
      }
      return
    }

    // 4. The reviewed usage knowledge base.
    const topic = matchHelpTopic(question)
    if (topic) {
      answerTopic(topic)
      return
    }

    // 5. A local model — only signed-in operators reach it, and any failure
    //    falls back to the reviewed "no exact answer" text.
    const token = getAccessToken()
    if (!token) {
      push({ from: 'bot', text: t('help.noMatch') })
      return
    }
    setBusy('model')
    try {
      const res = await fetch('/api/help', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ question, locale }),
      })
      if (!res.ok) throw new Error(String(res.status))
      const data = (await res.json()) as { answer?: string; local?: boolean }
      const answer = data.answer?.trim()
      push({
        from: 'bot',
        text: answer || t('help.noMatch'),
        viaLocal: !!answer && data.local === true,
      })
    } catch {
      push({ from: 'bot', text: t('help.noMatch') })
    } finally {
      setBusy(null)
    }
  }

  // Keep the newest message in view — answers are often taller than the
  // visible tail of the panel.
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, busy])

  return (
    <>
      {/* The trigger. Bottom-right, above the sidebar overlay (z-30) and the
          header, and out of the way of the page's own controls. */}
      <button
        type="button"
        onClick={toggle}
        aria-label={t('help.open')}
        aria-expanded={open}
        className={clsx(
          'fixed bottom-6 right-6 z-50 flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition',
          open
            ? 'bg-slate-700 text-white hover:bg-slate-600'
            : 'bg-teal-600 text-white hover:bg-teal-500',
        )}
      >
        {open ? <X className="h-5 w-5" /> : <LifeBuoy className="h-5 w-5" />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('help.title')}
          className="fixed bottom-24 right-6 z-50 flex max-h-[70vh] w-[min(92vw,24rem)] flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-center gap-3 border-b border-slate-800 bg-slate-900/90 px-4 py-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-500/15 text-teal-400">
              <LifeBuoy className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{t('help.title')}</p>
              <p className="truncate text-[11px] text-slate-400">{t('help.subtitle')}</p>
            </div>
            <button
              type="button"
              onClick={toggle}
              aria-label={t('help.close')}
              className="ml-auto rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Transcript */}
          <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {messages.map(m => (
              <div
                key={m.id}
                className={clsx('flex', m.from === 'user' ? 'justify-end' : 'justify-start')}
              >
                {m.chart ? (
                  /* A chart is its own message: wider than a bubble, titled by
                     the spec, drawn by ECharts inside the transcript. */
                  <div className="w-full rounded-xl border border-slate-800 bg-slate-950/40 p-2">
                    <HelpChart spec={m.chart} />
                  </div>
                ) : (
                  <div
                    className={clsx(
                      'max-w-[85%] whitespace-pre-line rounded-2xl px-3 py-2 text-[13px] leading-relaxed',
                      m.from === 'user'
                        ? 'rounded-br-sm bg-teal-600 text-white'
                        : 'rounded-bl-sm bg-slate-800 text-slate-200',
                    )}
                  >
                    {m.text}
                    {m.viaLocal && (
                      <p className="mt-1.5 text-[10px] uppercase tracking-wide text-slate-400">
                        {t('help.viaLocal')}
                      </p>
                    )}
                    {m.href && (
                      <Link
                        href={m.href}
                        onClick={() => setOpen(false)}
                        className="mt-2 flex w-fit items-center gap-1.5 rounded-lg bg-slate-950/70 px-2.5 py-1.5 text-xs font-medium text-teal-300 transition hover:bg-slate-950"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        {t('help.openPage')}
                      </Link>
                    )}
                  </div>
                )}
              </div>
            ))}
            {busy && (
              <p className="text-[11px] text-slate-500">
                {busy === 'chart' ? t('help.chart.loading') : t('help.thinking')}
              </p>
            )}
          </div>

          {/* Suggestions — the four questions operators actually arrive with */}
          <div className="border-t border-slate-800 px-4 pt-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {t('help.suggestions')}
            </p>
            <div className="flex flex-wrap gap-1.5 pb-3">
              {HELP_SUGGESTIONS.map(id => {
                const topic = HELP_TOPIC_BY_ID[id]
                if (!topic) return null
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => answerTopic(topic)}
                    className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-teal-500 hover:text-white"
                  >
                    {t(topic.titleKey)}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Ask */}
          <form
            onSubmit={e => { e.preventDefault(); void ask(draft) }}
            className="flex items-center gap-2 border-t border-slate-800 px-4 py-3"
          >
            <input
              value={draft}
              onChange={e => setDraft(e.target.value)}
              aria-label={t('help.placeholder')}
              placeholder={t('help.placeholder')}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500/20"
            />
            <button
              type="submit"
              aria-label={t('help.send')}
              disabled={busy !== null || !draft.trim()}
              className="rounded-lg bg-teal-600 p-2 text-white transition hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}
    </>
  )
}
