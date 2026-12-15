import {
  Badge,
  Button,
  EmptyState,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StatusBadge,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { appShell } from '@/styles/design'
import type { RagSource } from '@/types'
import { BookOpen, ChevronDown, ChevronUp, FileText, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export interface RagCitationInspectorProps {
  sources: RagSource[]
  highlightedIndex: number | null
  desktopOpen: boolean
  mobileOpen: boolean
  onCloseDesktop: () => void
  onMobileOpenChange: (open: boolean) => void
}

function formatRelation(rel: Record<string, unknown>): string {
  const src = rel.source ?? rel.subject ?? rel.from ?? rel.head
  const pred = rel.relation ?? rel.predicate ?? rel.type ?? rel.edge
  const dst = rel.target ?? rel.object ?? rel.to ?? rel.tail
  if (src && pred && dst) {
    return `${String(src)} — ${String(pred)} → ${String(dst)}`
  }
  return JSON.stringify(rel)
}

function CitationEntry({
  source,
  index,
  highlighted,
}: {
  source: RagSource
  index: number
  highlighted: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const itemRef = useRef<HTMLDivElement>(null)
  const excerpt = source.quote || source.content || ''
  const isLong = excerpt.length > 220

  useEffect(() => {
    if (highlighted) {
      itemRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
    }
  }, [highlighted])

  return (
    <div
      ref={itemRef}
      className={cn(
        'px-4 py-3.5 transition-colors duration-[var(--duration-fast)]',
        highlighted ? 'bg-accent/50' : 'bg-transparent',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-1.5">
          <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start gap-1.5">
              <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-ink-muted leading-4">
                #{index + 1}
              </span>
              <span
                className="min-w-0 break-words text-xs font-semibold leading-4 text-ink"
                title={source.file_name || undefined}
              >
                {source.file_name || `来源 #${index + 1}`}
              </span>
            </div>
          </div>
        </div>
        {source.cited ? (
          <StatusBadge status="APPROVED" variant="success" label="已引用" className="shrink-0" />
        ) : null}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {source.source_kind ? <Badge variant="outline">{source.source_kind}</Badge> : null}
        {source.page_no != null ? (
          <Badge variant="secondary" className="tabular-nums">
            第 {source.page_no} 页
          </Badge>
        ) : null}
        {source.sheet_name ? <Badge variant="secondary">Sheet: {source.sheet_name}</Badge> : null}
        {source.section_title ? <Badge variant="secondary">{source.section_title}</Badge> : null}
        {source.start_offset != null && source.end_offset != null ? (
          <Badge variant="outline" className="font-mono tabular-nums">
            offset {source.start_offset}–{source.end_offset}
          </Badge>
        ) : null}
        {source.rerank_score != null ? (
          <span className="font-mono text-[11px] tabular-nums text-ink-muted">
            精排 {source.rerank_score.toFixed(2)}
          </span>
        ) : source.score != null ? (
          <span className="font-mono text-[11px] tabular-nums text-ink-muted">
            相关度 {source.score.toFixed(2)}
          </span>
        ) : null}
      </div>

      {excerpt ? (
        <div className="mt-2.5 border-l-2 border-line-strong pl-2.5">
          <p
            className={cn(
              'text-xs leading-5 text-ink-secondary whitespace-pre-wrap break-words',
              !expanded && isLong && 'line-clamp-4',
            )}
          >
            {excerpt}
          </p>
          {isLong ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-primary-text hover:underline cursor-pointer"
            >
              {expanded ? (
                <>
                  <span>收起摘录</span>
                  <ChevronUp className="h-3 w-3" aria-hidden="true" />
                </>
              ) : (
                <>
                  <span>展开全部</span>
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                </>
              )}
            </button>
          ) : null}
        </div>
      ) : null}

      {source.entities && source.entities.length > 0 ? (
        <div className="mt-2.5 space-y-1">
          <div className="text-[11px] font-medium text-ink-muted">关联实体</div>
          <div className="flex flex-wrap gap-1">
            {source.entities.map((entity) => (
              <Badge key={entity} variant="secondary">
                {entity}
              </Badge>
            ))}
          </div>
        </div>
      ) : null}

      {source.relations && source.relations.length > 0 ? (
        <div className="mt-2.5 space-y-1">
          <div className="text-[11px] font-medium text-ink-muted">实体关系</div>
          <ul className="space-y-1 text-[11px] leading-4 text-ink-secondary">
            {source.relations.map((rel) => {
              const formatted = formatRelation(rel)
              return (
                <li
                  key={`${source.chunk_id ?? source.document_id}-${formatted}`}
                  className="font-mono break-all"
                >
                  · {formatted}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

export function RagCitationInspector({
  sources,
  highlightedIndex,
  desktopOpen,
  mobileOpen,
  onCloseDesktop,
  onMobileOpenChange,
}: RagCitationInspectorProps) {
  const inspectorBody =
    sources.length === 0 ? (
      <div className="flex flex-1 items-center justify-center p-4">
        <EmptyState
          compact
          icon={<BookOpen className="h-4 w-4" aria-hidden="true" />}
          title="暂无引用来源"
          description="点击回答下方的引用标签，可在此查看完整原文摘录、页码与实体溯源"
        />
      </div>
    ) : (
      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-line">
        {sources.map((src, idx) => (
          <CitationEntry
            key={src.chunk_id ?? `${src.document_id}-${idx}`}
            source={src}
            index={idx}
            highlighted={highlightedIndex === idx}
          />
        ))}
      </div>
    )

  return (
    <>
      {desktopOpen ? (
        <aside
          aria-label="引用溯源面板"
          className={cn(
            'hidden xl:flex shrink-0 flex-col border-l border-line bg-surface',
            appShell.inspectorPanel,
          )}
        >
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-4">
            <div className="flex items-center gap-2">
              <BookOpen className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <span className="text-xs font-semibold text-ink">引用溯源</span>
              <Badge variant="secondary" className="tabular-nums">
                {sources.length}
              </Badge>
            </div>
            <Tooltip content="关闭引用溯源">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="关闭引用溯源"
                onClick={onCloseDesktop}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </Tooltip>
          </div>
          {inspectorBody}
        </aside>
      ) : null}

      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent side="right" className="w-[340px] max-w-[92vw] p-0 bg-surface">
          <SheetHeader className="py-3">
            <div className="flex items-center gap-2">
              <SheetTitle>引用溯源</SheetTitle>
              <Badge variant="secondary" className="tabular-nums">
                {sources.length}
              </Badge>
            </div>
            <SheetDescription>原文摘录、位置偏移与实体关系</SheetDescription>
          </SheetHeader>
          {inspectorBody}
        </SheetContent>
      </Sheet>
    </>
  )
}
