'use client'

import dynamic from 'next/dynamic'
import Cookies from 'js-cookie'
import { Loader2 } from 'lucide-react'
import 'swagger-ui-react/swagger-ui.css'

// swagger-ui-react touches `window` on import — must stay out of SSR.
const SwaggerUI = dynamic(() => import('swagger-ui-react'), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center gap-2 py-20 text-slate-400">
      <Loader2 className="h-5 w-5 animate-spin" />
      Loading API explorer…
    </div>
  ),
})

/**
 * The Swagger UI itself.
 *
 * Split out from the page so the page can stay a server component and hand the
 * spec straight in as a prop — no fetch, no auth-gated spec endpoint, nothing
 * to fail at runtime.
 */
export default function SwaggerViewer({ spec }: { spec: object }) {
  return (
    <SwaggerUI
      spec={spec}
      docExpansion="none"
      defaultModelsExpandDepth={1}
      defaultModelExpandDepth={3}
      persistAuthorization
      tryItOutEnabled
      deepLinking
      filter
      requestInterceptor={(req: { headers: Record<string, string> }) => {
        // Whatever was entered via Authorize always wins. The cookie is only a
        // convenience for a reader who happens to have a dashboard session open
        // in the same browser — this page never requires one.
        if (!req.headers.Authorization) {
          const token = Cookies.get('ims_access_token')
          if (token) req.headers.Authorization = `Bearer ${token}`
        }
        return req
      }}
    />
  )
}
