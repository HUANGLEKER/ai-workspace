import DOMPurify from 'dompurify'
import { memo, useEffect, useMemo, useRef } from 'react'
import { cn } from '@/lib/cn'
import { useThemeStore } from '@/stores/theme'
import { renderMarkdown } from '@/utils/markdown'

interface MarkdownViewProps {
  content: string
  caret?: 'blink' | 'fade' | 'none'
  className?: string
}

let mermaidRenderCounter = 0

export const MarkdownView = memo(function MarkdownView({
  content,
  caret = 'none',
  className,
}: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const isDark = useThemeStore((s) => s.isDark)

  const html = useMemo(() => {
    if (caret === 'none') return renderMarkdown(content)
    const modifier = caret === 'fade' ? 'streaming-caret--fade' : 'streaming-caret--blink'
    const caretHtml = `<span class="streaming-caret ${modifier}" aria-hidden="true"></span>`
    return renderMarkdown(content, caretHtml)
  }, [content, caret])

  // Delegated copy-code click handler (Chinese localized feedback)
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const timers = new WeakMap<HTMLElement, number>()

    const handleClick = (e: MouseEvent) => {
      const btn = (e.target as HTMLElement).closest('[data-copy]') as HTMLElement | null
      if (!btn) return
      const code = btn.closest('.code-block')?.querySelector('code')?.textContent ?? ''
      if (!code) return

      const prevTimer = timers.get(btn)
      if (prevTimer) window.clearTimeout(prevTimer)

      void navigator.clipboard.writeText(code).then(
        () => {
          const label = btn.querySelector('.code-block__copy-text')
          btn.classList.add('code-block__copy--done')
          if (label) label.textContent = '已复制'
          const timer = window.setTimeout(() => {
            btn.classList.remove('code-block__copy--done')
            if (label) label.textContent = '复制'
          }, 1500)
          timers.set(btn, timer)
        },
        () => {
          const label = btn.querySelector('.code-block__copy-text')
          btn.classList.remove('code-block__copy--done')
          if (label) label.textContent = '复制失败'
          const timer = window.setTimeout(() => {
            if (label) label.textContent = '复制'
          }, 1500)
          timers.set(btn, timer)
        },
      )
    }

    el.addEventListener('click', handleClick)
    return () => el.removeEventListener('click', handleClick)
  }, [])

  // Lazy-load Mermaid & re-render reactively on Light/Dark theme switch
  useEffect(() => {
    if (!html || caret === 'blink') return
    const el = containerRef.current
    if (!el) return
    const rawBlocks = Array.from(el.querySelectorAll('code.language-mermaid'))
    const renderedWrappers = Array.from(el.querySelectorAll<HTMLElement>('[data-mermaid-source]'))
    if (rawBlocks.length === 0 && renderedWrappers.length === 0) return

    let cancelled = false
    void (async () => {
      try {
        const { default: mermaid } = await import('mermaid')
        if (cancelled) return
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: isDark ? 'dark' : 'neutral',
        })

        for (const codeEl of rawBlocks) {
          const source = codeEl.textContent?.trim()
          if (!source) continue
          mermaidRenderCounter += 1
          const renderId = `mmd-${Date.now().toString(36)}-${mermaidRenderCounter}`
          const { svg } = await mermaid.render(renderId, source)
          if (cancelled) return
          const wrapper = document.createElement('div')
          wrapper.dataset.mermaidSource = source
          wrapper.className =
            'my-3 overflow-x-auto rounded-[var(--radius-panel)] border border-line bg-surface p-3'
          wrapper.innerHTML = DOMPurify.sanitize(svg, {
            USE_PROFILES: { svg: true, svgFilters: true },
          })
          const target = codeEl.closest('.code-block') ?? codeEl.parentElement
          target?.replaceWith(wrapper)
        }

        for (const wrapper of renderedWrappers) {
          const source = wrapper.dataset.mermaidSource?.trim()
          if (!source) continue
          mermaidRenderCounter += 1
          const renderId = `mmd-${Date.now().toString(36)}-${mermaidRenderCounter}`
          const { svg } = await mermaid.render(renderId, source)
          if (cancelled) return
          wrapper.innerHTML = DOMPurify.sanitize(svg, {
            USE_PROFILES: { svg: true, svgFilters: true },
          })
        }
      } catch {
        // Keep raw mermaid code block visible if syntax is invalid
      }
    })()

    return () => {
      cancelled = true
    }
  }, [html, caret, isDark])

  return (
    <div
      ref={containerRef}
      className={cn(
        'prose prose-slate dark:prose-invert max-w-none prose-pre:overflow-x-auto text-sm leading-6',
        className,
      )}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML is sanitized by DOMPurify inside renderMarkdown
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
})
