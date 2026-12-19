import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { ChevronDown, LogOut, Menu, Monitor, Moon, Search, Sun, User } from 'lucide-react'
import { useState } from 'react'
import { logout as apiLogout } from '@/api/auth'
import {
  Button,
  ErrorBoundary,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Tooltip,
  TooltipProvider,
} from '@/components/ui'
import { SelectionIndicator } from '@/components/ui/selection-indicator'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import { appShell } from '@/styles/design'
import { BrandMark } from './BrandMark'
import { CommandPalette } from './CommandPalette'
import { ForcePasswordChangeModal } from './ForcePasswordChangeModal'
import {
  getActiveDomain,
  getVisibleDomains,
  isNavItemActive,
  type NavDomain,
  partitionDomainsByPlacement,
} from './navigation'

function RailDomainLink({ domain, isActive }: { domain: NavDomain; isActive: boolean }) {
  const Icon = domain.icon
  const targetPath = domain.items[0]?.path ?? '/dashboard'

  return (
    <div className="relative flex w-full items-center justify-center">
      {isActive ? (
        <SelectionIndicator
          id="product-rail"
          className="left-0 inset-y-0 my-auto h-[18px] w-0.5 rounded-r-full bg-primary"
        />
      ) : null}
      <Tooltip content={domain.label} side="right">
        <Link
          to={targetPath}
          aria-label={domain.label}
          aria-current={isActive ? 'page' : undefined}
          className={cn(
            'flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)]',
            isActive
              ? 'bg-accent text-accent-fg'
              : 'text-ink-muted hover:bg-surface-hover hover:text-ink',
          )}
        >
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        </Link>
      </Tooltip>
    </div>
  )
}

export function AppLayout() {
  const [commandOpen, setCommandOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null)

  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navigate = useNavigate()

  const userInfo = useAuthStore((s) => s.userInfo)
  const isAdmin = useAuthStore((s) => s.isAdmin)
  const logoutStore = useAuthStore((s) => s.logout)

  const preference = useThemeStore((s) => s.preference)
  const cycleTheme = useThemeStore((s) => s.cycle)

  const avatarUrl = userInfo?.avatar?.trim() || ''
  const showAvatarImage = Boolean(avatarUrl && failedAvatarUrl !== avatarUrl)

  const visibleDomains = getVisibleDomains(isAdmin)
  const { main: mainDomains, bottom: bottomDomains } = partitionDomainsByPlacement(visibleDomains)
  const activeDomain = getActiveDomain(pathname, isAdmin) ?? visibleDomains[0]
  const activeItem = activeDomain?.items.find((item) => isNavItemActive(pathname, item.path))
  const hasSubNav = Boolean(activeDomain && activeDomain.items.length > 1)
  const useCompactHeaderSubNav = Boolean(hasSubNav && activeItem?.compactHeaderSubNav)
  const showDesktopDomainNav = Boolean(hasSubNav && !useCompactHeaderSubNav)
  const suppressHeaderTitle = Boolean(activeItem?.suppressHeaderTitle)
  const pageTitle = activeItem?.title ?? (pathname === '/profile' ? '个人信息' : 'AI Workspace')
  const displayName = userInfo?.nickname || userInfo?.username || '用户'
  const initialLetter = displayName.slice(0, 1).toUpperCase()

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
    <TooltipProvider delayDuration={240}>
      <div className="flex h-screen w-screen overflow-hidden bg-canvas text-ink">
        {/* Desktop ProductRail (56px, hairline-only, zero shadow) */}
        <aside
          aria-label="产品域导航"
          className={cn(
            'hidden shrink-0 flex-col items-center border-r border-line bg-surface-subtle py-2.5 md:flex',
            appShell.rail,
          )}
        >
          <Tooltip content="AI Workspace 首页" side="right">
            <Link
              to="/dashboard"
              aria-label="AI Workspace 首页"
              className="mb-3 inline-flex items-center justify-center rounded-[var(--radius-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface-subtle"
            >
              <BrandMark size="sm" />
            </Link>
          </Tooltip>

          <nav className="flex min-h-0 w-full flex-1 flex-col items-center">
            <div className="flex w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-0.5">
              {mainDomains.map((domain) => (
                <RailDomainLink
                  key={domain.id}
                  domain={domain}
                  isActive={activeDomain?.id === domain.id}
                />
              ))}
            </div>

            {bottomDomains.length > 0 ? (
              <div className="mt-auto flex w-full shrink-0 flex-col items-center gap-1 border-t border-line pt-2">
                {bottomDomains.map((domain) => (
                  <RailDomainLink
                    key={domain.id}
                    domain={domain}
                    isActive={activeDomain?.id === domain.id}
                  />
                ))}
              </div>
            ) : null}
          </nav>
        </aside>

        {/* Secondary DomainNav on Desktop (lg+, 212px; hidden when compact inline header sub-tabs are active) */}
        {showDesktopDomainNav && activeDomain ? (
          <aside
            aria-label={`${activeDomain.label}子导航`}
            className={cn(
              'hidden shrink-0 flex-col border-r border-line bg-surface px-2.5 py-3 lg:flex',
              appShell.domainNav,
            )}
          >
            <div className="mb-2 px-2 text-[11px] font-semibold text-ink-muted">
              {activeDomain.label}
            </div>
            <nav className="flex flex-col gap-0.5">
              {activeDomain.items.map((item) => {
                const Icon = item.icon
                const active = isNavItemActive(pathname, item.path)
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'relative isolate flex h-8 items-center gap-2 rounded-[var(--radius-control)] px-2.5 text-[13px] font-medium transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)]',
                      active
                        ? 'text-accent-fg'
                        : 'text-ink-secondary hover:bg-surface-hover hover:text-ink',
                    )}
                  >
                    {active && (
                      <SelectionIndicator
                        id={`domain-${activeDomain.id}`}
                        className="inset-0 -z-10 rounded-[inherit] bg-accent"
                      />
                    )}
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.title}</span>
                  </Link>
                )
              })}
            </nav>
          </aside>
        ) : null}

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* GlobalHeader (48px solid opaque surface, zero backdrop-blur, zero shadow) */}
          <header
            className={cn(
              'flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 sm:px-4',
              appShell.topbar,
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden"
                aria-label="打开导航菜单"
                onClick={() => setMobileNavOpen(true)}
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </Button>

              {useCompactHeaderSubNav && activeDomain ? (
                <>
                  {/* Compact breadcrumb on <lg where Tablet strip / Mobile Sheet carries domain sub-nav */}
                  <nav
                    aria-label="当前位置"
                    className="flex min-w-0 items-center gap-1.5 text-sm lg:hidden"
                  >
                    <span className="hidden shrink-0 text-xs font-medium text-ink-muted sm:inline">
                      {activeDomain.label}
                    </span>
                    <span
                      aria-hidden="true"
                      className="hidden shrink-0 text-xs text-line-strong sm:inline"
                    >
                      /
                    </span>
                    <span className="truncate font-semibold tracking-tight text-ink">
                      {pageTitle}
                    </span>
                  </nav>

                  {/* Inline domain sub-tabs on lg+ reclaiming 212px left DomainNav width */}
                  <div className="hidden min-w-0 items-center gap-2.5 lg:flex">
                    <span className="shrink-0 text-xs font-semibold text-ink-muted">
                      {activeDomain.label}
                    </span>
                    <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-line" />
                    <nav
                      aria-label={`${activeDomain.label}子导航`}
                      className="flex min-w-0 items-center gap-1"
                    >
                      {activeDomain.items.map((item) => {
                        const Icon = item.icon
                        const active = isNavItemActive(pathname, item.path)
                        return (
                          <Link
                            key={item.path}
                            to={item.path}
                            aria-current={active ? 'page' : undefined}
                            className={cn(
                              'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)]',
                              active
                                ? 'bg-accent text-accent-fg'
                                : 'text-ink-secondary hover:bg-surface-hover hover:text-ink',
                            )}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{item.title}</span>
                          </Link>
                        )
                      })}
                    </nav>
                  </div>
                </>
              ) : suppressHeaderTitle ? (
                /* Subtle context breadcrumb so full-bleed Studio pages keep a single authoritative <h1> */
                <nav aria-label="当前位置" className="flex min-w-0 items-center gap-1.5 text-xs">
                  <span className="shrink-0 font-medium text-ink-muted">AI Workspace</span>
                  <span aria-hidden="true" className="shrink-0 text-line-strong">
                    /
                  </span>
                  <span className="truncate font-medium text-ink-secondary">
                    {activeDomain?.label ?? '工作流'}
                  </span>
                </nav>
              ) : (
                <nav aria-label="当前位置" className="flex min-w-0 items-center gap-1.5 text-sm">
                  {hasSubNav && activeDomain ? (
                    <>
                      <span className="hidden shrink-0 text-xs font-medium text-ink-muted sm:inline">
                        {activeDomain.label}
                      </span>
                      <span
                        aria-hidden="true"
                        className="hidden shrink-0 text-xs text-line-strong sm:inline"
                      >
                        /
                      </span>
                    </>
                  ) : null}
                  <span className="truncate font-semibold tracking-tight text-ink">
                    {pageTitle}
                  </span>
                </nav>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {/* Mobile CommandPalette trigger */}
              <Button
                variant="ghost"
                size="icon"
                className="sm:hidden"
                aria-label="打开命令面板"
                onClick={() => setCommandOpen(true)}
              >
                <Search className="h-4 w-4" aria-hidden="true" />
              </Button>

              {/* Desktop CommandPalette trigger */}
              <Button
                variant="outline"
                size="sm"
                className="hidden h-8 w-44 justify-between border-line bg-surface-subtle px-2.5 text-xs font-normal text-ink-muted transition-[border-color,background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:border-line-strong hover:bg-surface-hover hover:text-ink sm:inline-flex"
                onClick={() => setCommandOpen(true)}
              >
                <span className="flex items-center gap-1.5">
                  <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>快速跳转…</span>
                </span>
                <kbd className="rounded-[var(--radius-sm)] border border-line-strong bg-surface px-1 py-0.5 font-mono text-[10px] leading-none text-ink-muted">
                  ⌘K
                </kbd>
              </Button>

              <Tooltip content={`切换主题（${themeLabel}）`} side="bottom">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`切换主题（当前：${themeLabel}）`}
                  onClick={cycleTheme}
                >
                  <ThemeIcon className="h-4 w-4" aria-hidden="true" />
                </Button>
              </Tooltip>

              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 gap-2 px-1.5 sm:px-2"
                    aria-label={`账号菜单（${displayName}）`}
                  >
                    {showAvatarImage ? (
                      <img
                        src={avatarUrl}
                        alt={displayName}
                        onError={() => setFailedAvatarUrl(avatarUrl)}
                        className="h-6 w-6 rounded-full border border-line object-cover"
                      />
                    ) : (
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-fg">
                        {initialLetter}
                      </span>
                    )}
                    <span className="hidden max-w-[110px] truncate text-xs font-medium text-ink sm:inline">
                      {displayName}
                    </span>
                    <ChevronDown
                      className="hidden h-3.5 w-3.5 text-ink-muted sm:inline"
                      aria-hidden="true"
                    />
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="end"
                    sideOffset={6}
                    className="z-50 min-w-[180px] rounded-[var(--radius-panel)] border border-line bg-surface-raised p-1 shadow-[var(--shadow-popover)] transition-[opacity,transform] duration-[var(--duration-fast)] ease-[var(--ease-standard)] starting:opacity-0 starting:-translate-y-1"
                  >
                    <div className="px-2.5 py-1.5">
                      <p className="truncate text-xs font-semibold text-ink">{displayName}</p>
                      {userInfo?.email ? (
                        <p className="truncate text-[11px] text-ink-muted">{userInfo.email}</p>
                      ) : null}
                    </div>
                    <DropdownMenu.Separator className="my-1 h-px bg-line" />
                    <DropdownMenu.Item
                      onSelect={() => void navigate({ to: '/profile' })}
                      className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-ink outline-none transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-surface-hover focus:bg-surface-hover"
                    >
                      <User className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                      个人信息
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator className="my-1 h-px bg-line" />
                    <DropdownMenu.Item
                      onSelect={() => void handleLogout()}
                      className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-danger outline-none transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-danger-bg focus:bg-danger-bg"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      退出登录
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
          </header>

          {/* Tablet-only Horizontal Sub-Nav Strip (768px–1023px, keeps md sub-nav accessible) */}
          {hasSubNav && activeDomain ? (
            <nav
              aria-label={`${activeDomain.label}子导航`}
              className={cn(
                'hidden shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-4 md:flex lg:hidden',
                appShell.subNavBar,
              )}
            >
              {activeDomain.items.map((item) => {
                const Icon = item.icon
                const active = isNavItemActive(pathname, item.path)
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)]',
                      active
                        ? 'bg-accent text-accent-fg'
                        : 'text-ink-secondary hover:bg-surface-hover hover:text-ink',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{item.title}</span>
                  </Link>
                )
              })}
            </nav>
          ) : null}

          {/* Route Content */}
          <main className="min-h-0 flex-1 overflow-y-auto">
            <ErrorBoundary>
              <Outlet />
            </ErrorBoundary>
          </main>
        </div>

        {/* Accessible Radix Sheet Mobile Navigation Drawer (<768px) */}
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent side="left" className="w-72 max-w-[85vw] bg-surface p-0 md:hidden">
            <SheetHeader className="flex flex-row items-center gap-2.5 space-y-0">
              <BrandMark size="sm" />
              <div className="min-w-0">
                <SheetTitle>AI Workspace</SheetTitle>
                <SheetDescription className="sr-only">选择工作台模块进行导航</SheetDescription>
              </div>
            </SheetHeader>
            <SheetBody className="space-y-4 p-3">
              {mainDomains.map((domain) => (
                <div key={domain.id}>
                  <div className="mb-1 px-2 text-[11px] font-semibold text-ink-muted">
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
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setMobileNavOpen(false)}
                          className={cn(
                            'flex h-8 items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13px] font-medium transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)]',
                            active
                              ? 'bg-accent text-accent-fg'
                              : 'text-ink-secondary hover:bg-surface-hover hover:text-ink',
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.title}</span>
                        </Link>
                      )
                    })}
                  </div>
                </div>
              ))}

              {bottomDomains.length > 0 ? (
                <div className="space-y-4 border-t border-line pt-3">
                  {bottomDomains.map((domain) => (
                    <div key={domain.id}>
                      <div className="mb-1 px-2 text-[11px] font-semibold text-ink-muted">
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
                              aria-current={active ? 'page' : undefined}
                              onClick={() => setMobileNavOpen(false)}
                              className={cn(
                                'flex h-8 items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[13px] font-medium transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)]',
                                active
                                  ? 'bg-accent text-accent-fg'
                                  : 'text-ink-secondary hover:bg-surface-hover hover:text-ink',
                              )}
                            >
                              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                              <span className="truncate">{item.title}</span>
                            </Link>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </SheetBody>
          </SheetContent>
        </Sheet>

        <CommandPalette
          open={commandOpen}
          onOpenChange={setCommandOpen}
          onLogout={() => void handleLogout()}
        />
        <ForcePasswordChangeModal />
      </div>
    </TooltipProvider>
  )
}
