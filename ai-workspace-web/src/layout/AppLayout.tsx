import { logout as apiLogout } from '@/api/auth'
import { Button, ErrorBoundary } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { LogOut, Menu, Monitor, Moon, Search, Sparkles, Sun, User, X } from 'lucide-react'
import { useState } from 'react'
import { CommandPalette } from './CommandPalette'
import { ForcePasswordChangeModal } from './ForcePasswordChangeModal'
import { getActiveDomain, getVisibleDomains, isNavItemActive } from './navigation'

export function AppLayout() {
  const [commandOpen, setCommandOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navigate = useNavigate()

  const userInfo = useAuthStore((s) => s.userInfo)
  const isAdmin = useAuthStore((s) => s.isAdmin)
  const logoutStore = useAuthStore((s) => s.logout)

  const preference = useThemeStore((s) => s.preference)
  const cycleTheme = useThemeStore((s) => s.cycle)

  const visibleDomains = getVisibleDomains(isAdmin)
  const activeDomain = getActiveDomain(pathname, isAdmin) ?? visibleDomains[0]

  const ThemeIcon = preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor
  const themeLabel =
    preference === 'dark' ? '暗色主题' : preference === 'light' ? '亮色主题' : '跟随系统'

  async function handleLogout() {
    try {
      await apiLogout()
    } catch {
      // Ignore network errors on logout; always clear local session.
    } finally {
      logoutStore()
      void navigate({ to: '/login', replace: true })
    }
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-canvas text-ink">
      {/* Desktop ProductRail */}
      <aside
        aria-label="产品域导航"
        className="hidden w-[68px] shrink-0 flex-col items-center border-r border-line bg-rail-surface py-3 shadow-[var(--shadow-rail)] md:flex"
      >
        <Link
          to="/dashboard"
          aria-label="AI Workspace 首页"
          className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-fg shadow-xs"
        >
          <Sparkles className="h-5 w-5" />
        </Link>

        <nav className="flex flex-1 flex-col items-center gap-1.5 overflow-y-auto px-1">
          {visibleDomains.map((domain) => {
            const Icon = domain.icon
            const isActive = activeDomain?.id === domain.id
            const targetPath = domain.items[0]?.path ?? '/dashboard'
            return (
              <Link
                key={domain.id}
                to={targetPath}
                title={domain.label}
                aria-label={domain.label}
                className={cn(
                  'flex h-11 w-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium transition-colors',
                  isActive
                    ? 'bg-accent text-accent-fg'
                    : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
                )}
              >
                <Icon className="h-4 w-4" />
                <span className="truncate max-w-[44px]">{domain.label}</span>
              </Link>
            )
          })}
        </nav>
      </aside>

      {/* Secondary DomainNav when active domain has multiple items */}
      {activeDomain && activeDomain.items.length > 1 ? (
        <aside
          aria-label={`${activeDomain.label}子导航`}
          className="hidden w-52 shrink-0 flex-col border-r border-line bg-surface px-3 py-4 lg:flex"
        >
          <div className="mb-3 px-2 text-xs font-semibold tracking-wider text-ink-muted">
            {activeDomain.label}
          </div>
          <nav className="flex flex-col gap-1">
            {activeDomain.items.map((item) => {
              const Icon = item.icon
              const active = isNavItemActive(pathname, item.path)
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                    active
                      ? 'bg-accent text-accent-fg'
                      : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.title}</span>
                </Link>
              )
            })}
          </nav>
        </aside>
      ) : null}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* GlobalHeader */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-header-surface px-4 backdrop-blur-md">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label="打开导航菜单"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <span className="text-sm font-semibold text-ink">
              {activeDomain?.items.find((i) => isNavItemActive(pathname, i.path))?.title ??
                'AI Workspace'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="hidden gap-2 text-ink-muted sm:inline-flex"
              onClick={() => setCommandOpen(true)}
            >
              <Search className="h-3.5 w-3.5" />
              <span>快速跳转…</span>
              <kbd className="rounded bg-surface-sunken px-1.5 py-0.5 text-[10px]">⌘K</kbd>
            </Button>

            <Button
              variant="ghost"
              size="icon"
              aria-label={`切换主题（当前：${themeLabel}）`}
              title={themeLabel}
              onClick={cycleTheme}
            >
              <ThemeIcon className="h-4 w-4" />
            </Button>

            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="ghost" size="sm" className="gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-fg">
                    {(userInfo?.nickname || userInfo?.username || 'U').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden max-w-[120px] truncate text-sm text-ink sm:inline">
                    {userInfo?.nickname || userInfo?.username || '用户'}
                  </span>
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={6}
                  className="z-50 min-w-[180px] rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow-float)]"
                >
                  <DropdownMenu.Item
                    onSelect={() => void navigate({ to: '/profile' })}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-ink outline-none hover:bg-surface-sunken"
                  >
                    <User className="h-4 w-4 text-ink-muted" />
                    个人信息
                  </DropdownMenu.Item>
                  <DropdownMenu.Separator className="my-1 h-px bg-line" />
                  <DropdownMenu.Item
                    onSelect={() => void handleLogout()}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-danger outline-none hover:bg-danger/10"
                  >
                    <LogOut className="h-4 w-4" />
                    退出登录
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </header>

        {/* Route Content */}
        <main className="min-h-0 flex-1 overflow-y-auto">
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <button
            type="button"
            aria-label="关闭导航菜单"
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-line bg-surface p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-primary" />
                AI Workspace
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="关闭导航菜单"
                onClick={() => setMobileNavOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <nav className="flex-1 space-y-4 overflow-y-auto">
              {visibleDomains.map((domain) => (
                <div key={domain.id}>
                  <div className="mb-1 px-2 text-xs font-semibold text-ink-muted">
                    {domain.label}
                  </div>
                  <div className="space-y-0.5">
                    {domain.items.map((item) => {
                      const Icon = item.icon
                      const active = isNavItemActive(pathname, item.path)
                      return (
                        <Link
                          key={item.path}
                          to={item.path}
                          onClick={() => setMobileNavOpen(false)}
                          className={cn(
                            'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium',
                            active
                              ? 'bg-accent text-accent-fg'
                              : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
                          )}
                        >
                          <Icon className="h-4 w-4" />
                          {item.title}
                        </Link>
                      )
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>
        </div>
      ) : null}

      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
      <ForcePasswordChangeModal />
    </div>
  )
}
