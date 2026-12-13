import { renderMarkdown } from '@/utils/markdown'
import { memo, useEffect, useMemo, useRef } from 'react'

interface MarkdownViewProps {
  content: string
  caret?: 'blink' | 'fade' | 'none'
}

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

  return (
    <div
      ref={containerRef}
      className="prose prose-zinc dark:prose-invert max-w-none prose-pre:overflow-x-auto text-sm"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML is sanitized by DOMPurify inside renderMarkdown
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
})
