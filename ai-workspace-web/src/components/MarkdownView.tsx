import { renderMarkdown } from '@/utils/markdown'
import DOMPurify from 'dompurify'
import { memo, useEffect, useMemo, useRef } from 'react'

interface MarkdownViewProps {
  content: string
  caret?: 'blink' | 'fade' | 'none'
}

let mermaidInitialized = false

export const MarkdownView = memo(function MarkdownView({
  content,
  caret = 'none',
}: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)

  const html = useMemo(() => {
    const safeHtml = renderMarkdown(content)
    if (caret === 'none') return safeHtml
    const modifier = caret === 'fade' ? 'streaming-caret--fade' : 'streaming-caret--blink'
    return `${safeHtml}<span class="streaming-caret ${modifier}" aria-hidden="true">|</span>`
  }, [content, caret])

  // Delegated copy-code click handler
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const handleClick = (e: MouseEvent) => {
      const btn = (e.target as HTMLElement).closest('[data-copy]') as HTMLElement | null
      if (!btn) return
      const code = btn.closest('.code-block')?.querySelector('code')?.textContent ?? ''
      if (!code) return
      void navigator.clipboard.writeText(code).then(
        () => {
          const label = btn.querySelector('.code-block__copy-text')
          if (label) {
            label.textContent = 'Copied!'
            window.setTimeout(() => {
              label.textContent = 'Copy'
            }, 1500)
          }
        },
        () => {
          const label = btn.querySelector('.code-block__copy-text')
          if (label) label.textContent = 'Failed'
        },
      )
    }
    el.addEventListener('click', handleClick)
    return () => el.removeEventListener('click', handleClick)
  }, [])

  // Lazy-load Mermaid only when finalized content contains mermaid code blocks
  useEffect(() => {
    if (!html || caret === 'blink') return
    const el = containerRef.current
    if (!el) return
    const blocks = Array.from(el.querySelectorAll('code.language-mermaid'))
    if (blocks.length === 0) return

    let cancelled = false
    void (async () => {
      try {
        const { default: mermaid } = await import('mermaid')
        if (cancelled) return
        if (!mermaidInitialized) {
          mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' })
          mermaidInitialized = true
        }
        for (let i = 0; i < blocks.length; i++) {
          const codeEl = blocks[i]
          const source = codeEl.textContent?.trim()
          if (!source) continue
          const renderId = `mmd-${Date.now().toString(36)}-${i}`
          const { svg } = await mermaid.render(renderId, source)
          if (cancelled) return
          const wrapper = document.createElement('div')
          wrapper.className = 'my-3 overflow-x-auto rounded-lg border border-line bg-surface p-3'
          wrapper.innerHTML = DOMPurify.sanitize(svg, {
            USE_PROFILES: { svg: true, svgFilters: true },
          })
          const target = codeEl.closest('.code-block') ?? codeEl.parentElement
          target?.replaceWith(wrapper)
        }
      } catch {
        // Keep raw mermaid code block visible if syntax is invalid
      }
    })()

    return () => {
      cancelled = true
    }
  }, [html, caret])

  return (
    <div
      ref={containerRef}
      className="prose prose-zinc dark:prose-invert max-w-none prose-pre:overflow-x-auto text-sm"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML is sanitized by DOMPurify inside renderMarkdown
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
})
