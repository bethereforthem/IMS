// swagger-ui-react ships no type definitions and has no @types package that
// tracks v5. Only the props used by src/app/(dashboard)/api-docs are declared.
declare module 'swagger-ui-react' {
  import type { ComponentType } from 'react'

  export interface SwaggerUIProps {
    spec?: object
    url?: string
    docExpansion?: 'list' | 'full' | 'none'
    /** How deep to expand the Models section. `-1` hides it entirely. */
    defaultModelsExpandDepth?: number
    /** How deep to expand an individual schema within Models. */
    defaultModelExpandDepth?: number
    persistAuthorization?: boolean
    tryItOutEnabled?: boolean
    /** Anchor links per operation, so a tester can share a link to one endpoint. */
    deepLinking?: boolean
    /** Render the tag filter box. */
    filter?: boolean | string
    supportedSubmitMethods?: string[]
    requestInterceptor?: (req: {
      url: string
      method: string
      headers: Record<string, string>
      body?: unknown
    }) => unknown
    responseInterceptor?: (res: unknown) => unknown
    onComplete?: (system: unknown) => void
  }

  const SwaggerUI: ComponentType<SwaggerUIProps>
  export default SwaggerUI
}

declare module 'swagger-ui-react/swagger-ui.css'
