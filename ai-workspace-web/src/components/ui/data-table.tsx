import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { cn } from '@/lib/cn'
import { Button } from './button'
import { EmptyState } from './empty-state'
import { ErrorState } from './error-state'
import { Skeleton } from './skeleton'

export interface DataTablePagination {
  page: number
  size: number
  total: number
  onPageChange: (nextPage: number) => void
}

export interface DataTableProps<TData> {
  columns: ColumnDef<TData, any>[]
  data: TData[]
  isLoading?: boolean
  isError?: boolean
  error?: string | null
  onRetry?: () => void
  emptyText?: string
  emptyTitle?: string
  emptyDescription?: string
  emptyAction?: ReactNode
  pagination?: DataTablePagination
  compact?: boolean
  selectedRowId?: string | number | null
  getRowId?: (row: TData) => string
  onRowClick?: (row: TData) => void
  skeletonRows?: number
  className?: string
}

export function DataTable<TData>({
  columns,
  data,
  isLoading = false,
  isError = false,
  error = null,
  onRetry,
  emptyText = '暂无数据',
  emptyTitle,
  emptyDescription,
  emptyAction,
  pagination,
  compact = false,
  selectedRowId,
  getRowId,
  onRowClick,
  skeletonRows = 5,
  className,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([])

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const totalPages = pagination ? Math.max(1, Math.ceil(pagination.total / pagination.size)) : 1
  const hasError = Boolean(isError || error)
  const colSpan = Math.max(1, columns.length)

  return (
    <div
      className={cn(
        'overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface',
        className,
      )}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13.5px]">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id} className="border-b border-line bg-surface-subtle/80">
                {headerGroup.headers.map((header) => {
                  const canSort = !header.isPlaceholder && header.column.getCanSort()
                  const sorted = header.column.getIsSorted()
                  const ariaSort = canSort
                    ? sorted === 'asc'
                      ? 'ascending'
                      : sorted === 'desc'
                        ? 'descending'
                        : 'none'
                    : undefined

                  return (
                    <th
                      key={header.id}
                      aria-sort={ariaSort}
                      className="h-9 whitespace-nowrap px-3.5 py-2 text-xs font-medium text-ink-muted"
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] transition-colors hover:text-ink cursor-pointer"
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? (
                            <ArrowUp className="h-3.5 w-3.5 text-primary-text" aria-hidden="true" />
                          ) : sorted === 'desc' ? (
                            <ArrowDown
                              className="h-3.5 w-3.5 text-primary-text"
                              aria-hidden="true"
                            />
                          ) : (
                            <ArrowUpDown className="h-3 w-3 opacity-50" aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-line">
            {isLoading ? (
              Array.from({ length: skeletonRows }, (_, i) => `dt-sk-row-${i}`).map((rowKey) => (
                <tr key={rowKey}>
                  {columns
                    .map((column, i) => ({
                      key: `${rowKey}-${column.id ?? `col-${i}`}`,
                      widthClass: i === 0 ? 'w-3/4' : i === columns.length - 1 ? 'w-16' : 'w-2/3',
                    }))
                    .map((cell) => (
                      <td key={cell.key} className={cn('px-3.5', compact ? 'py-2' : 'py-3')}>
                        <Skeleton className={cn('h-4', cell.widthClass)} />
                      </td>
                    ))}
                </tr>
              ))
            ) : hasError ? (
              <tr>
                <td colSpan={colSpan} className="p-4">
                  <ErrorState
                    message={error}
                    onRetry={onRetry}
                    compact
                    className="border-0 bg-transparent"
                  />
                </td>
              </tr>
            ) : table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={colSpan} className="p-2">
                  <EmptyState
                    title={emptyTitle ?? emptyText}
                    description={emptyDescription}
                    action={emptyAction}
                    compact
                  />
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => {
                const isSelected =
                  selectedRowId !== undefined &&
                  selectedRowId !== null &&
                  String(row.id) === String(selectedRowId)
                return (
                  <tr
                    key={row.id}
                    aria-selected={onRowClick ? isSelected : undefined}
                    data-selected={isSelected ? 'true' : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.target !== e.currentTarget) return
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              onRowClick(row.original)
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      'transition-colors duration-[var(--duration-fast)] hover:bg-surface-hover/70',
                      isSelected && 'bg-accent/70',
                      onRowClick && 'cursor-pointer',
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className={cn('px-3.5 align-middle text-ink', compact ? 'py-2' : 'py-2.5')}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {pagination && pagination.total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-subtle/40 px-3.5 py-2.5 text-xs text-ink-muted">
          <span className="tabular-nums">
            共 {pagination.total.toLocaleString()} 条 · 第 {pagination.page} / {totalPages} 页
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="xs"
              disabled={pagination.page <= 1}
              onClick={() => pagination.onPageChange(pagination.page - 1)}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              上一页
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={pagination.page >= totalPages}
              onClick={() => pagination.onPageChange(pagination.page + 1)}
            >
              下一页
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
