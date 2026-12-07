import type { NextRequest } from 'next/server'
import { withAuth, apiError, apiSuccess } from '@/lib/api-middleware'
import { HELP_TOPICS } from '@/lib/help-knowledge'
import { en } from '@/lib/i18n'

/**
 * /api/help — layer 3 of the help assistant: free-form questions a keyword
 * list and a chart intent cannot anticipate.
 *
 * The model runs LOCALLY, always. The route probes OpenAI-compatible servers
 * on this machine — Ollama (11434), LM Studio (1234), llama.cpp (8081) — takes
 * the first that answers, and asks it. There is no hosted fallback: no question
 * leaves the machine (data residency, Law N° 058/2021). When no local model is
 * reachable the route answers 503 and the client falls back to its reviewed
 * knowledge base: an officer must never see a model error for asking how to use
 * the system.
 *
 * `HELP_LOCAL_LLM_URL` overrides the probe list (comma-separated base URLs, on
 * this machine only — anything else is ignored), `HELP_LOCAL_LLM_MODEL` pins the
 * model id when a server exposes several.
 *
 * Guarded by `withAuth`, so an unauthenticated caller cannot use this as a
 * free proxy to whatever is listening locally, and `question` is bounded so it
 * cannot be used as a general text-completion endpoint.
 */
const DEFAULT_BASES = [
  'http://127.0.0.1:11434',   // Ollama
  'http://127.0.0.1:1234',    // LM Studio
  'http://127.0.0.1:8081',    // llama.cpp (8080 is the Java backend)
]

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  fr: 'French',
  rw: 'Kinyarwanda',
}

/** The reviewed knowledge base, in English, as the model's ground truth. */
function knowledgeGuide(): string {
  return HELP_TOPICS
    .map(topic => `- ${en[topic.titleKey]}\n  ${en[topic.answerKey]}`)
    .join('\n')
}

function systemPrompt(locale: string): string {
  return `You are the in-app help assistant for Sentinel, the national intelligence management system of the Republic of Rwanda. You answer questions about how to USE the system, in ${LANGUAGE_NAMES[locale]}. Keep answers under 80 words, plain and operational: say which menu or page to open and what to do there.

- you may also answer questions about the system's own domain when they are about concepts the system itself handles: what the record fields mean, what a clearance level or threat level is for, how cases, suspects, warrants, alerts and custody records relate. stay inside that domain. never invent a feature, never give legal advice, crime statistics for the country, or opinions about any person or case.

- ground truth: this reviewed knowledge base — prefer it over guessing, and rephrase it for the question asked:
${knowledgeGuide()}

- if the question is outside the system and its domain, reply with one sentence saying you can only help with Sentinel, and offer to explain signing in, finding pages, and registering cases or suspects.`
}

interface LocalReply {
  answer: string
  provider: string
}

/** True for a URL on this machine (127.0.0.0/8, ::1, localhost). */
function isLoopback(base: string): boolean {
  try {
    const host = new URL(base).hostname.replace(/^\[|\]$/g, '')
    return host === 'localhost' || host === '::1' || /^127\./.test(host)
  } catch {
    return false
  }
}

async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await run(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Ask one OpenAI-compatible server. Returns null when it is not there, does
 * not speak the protocol, or fails — the probe list is tried in order.
 */
async function askLocal(base: string, system: string, question: string): Promise<LocalReply | null> {
  try {
    const model = await withTimeout(2500, async signal => {
      const res = await fetch(`${base}/v1/models`, { signal })
      if (!res.ok) return null
      const data = (await res.json()) as { data?: { id?: string }[] }
      const pinned = process.env.HELP_LOCAL_LLM_MODEL
      if (pinned) return pinned
      return data.data?.[0]?.id ?? null
    })
    if (!model) return null

    const reply = await withTimeout(45000, async signal => {
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: question },
          ],
          max_tokens: 400,
          temperature: 0.3,
        }),
      })
      if (!res.ok) return null
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[]
      }
      const text = data.choices?.[0]?.message?.content?.trim()
      return text || null
    })
    if (!reply) return null
    return { answer: reply, provider: base }
  } catch {
    return null
  }
}

export const POST = withAuth(async (req: NextRequest) => {
  let body: { question?: unknown; locale?: unknown }
  try {
    body = await req.json()
  } catch {
    return apiError('invalid JSON body', 400)
  }

  const question = typeof body.question === 'string' ? body.question.trim() : ''
  if (!question) return apiError('A question is required', 400)
  if (question.length > 600) return apiError('question too long', 400)

  const locale = typeof body.locale === 'string' && body.locale in LANGUAGE_NAMES
    ? body.locale
    : 'en'

  const system = systemPrompt(locale)

  // ── Tier 1: a model on this machine ──────────────────────────────────────
  // Only loopback addresses: a configured URL can never send questions elsewhere.
  const configured = (process.env.HELP_LOCAL_LLM_URL
    ? process.env.HELP_LOCAL_LLM_URL.split(',').map(s => s.trim()).filter(Boolean)
    : DEFAULT_BASES).filter(isLoopback)
  for (const base of configured) {
    const local = await askLocal(base, system, question)
    if (local) return apiSuccess({ answer: local.answer, local: true, provider: local.provider })
  }

  // ── Tier 2: nothing reachable — the client's knowledge base answers ─────
  return apiError('assistant unavailable', 503)
})
