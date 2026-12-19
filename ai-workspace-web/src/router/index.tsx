import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
} from '@tanstack/react-router'
import { Compass } from 'lucide-react'
import { type ComponentType, lazy, Suspense } from 'react'
import { Button, EmptyState, PageShell, Skeleton, SkeletonCards } from '@/components/ui'
import { AppLayout } from '@/layout/AppLayout'
import { DashboardPage } from '@/pages/DashboardPage'
import { useAuthStore } from '@/stores/auth'

function RouteLoadingSkeleton() {
  return (
    <div className="min-h-full bg-canvas" role="status" aria-busy="true" aria-label="页面加载中">
      <PageShell>
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3.5 w-64" />
          </div>
          <Skeleton className="h-8 w-24 rounded-[var(--radius-control)]" />
        </div>
        <SkeletonCards count={3} columns={3} />
        <div className="rounded-[var(--radius-panel)] border border-line bg-surface p-4">
          <div className="space-y-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-5/6" />
          </div>
        </div>
      </PageShell>
    </div>
  )
}

function NotFoundView() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-canvas px-4">
      <EmptyState
        icon={<Compass className="h-4 w-4" aria-hidden="true" />}
        title="404 · 页面不存在"
        description="您访问的路径不存在、已被移除或当前账号无权查看。"
        action={
          <Button asChild size="sm">
            <Link to="/dashboard">返回工作台</Link>
          </Button>
        }
      />
    </div>
  )
}

function lazyPage(loader: () => Promise<{ default: ComponentType }>) {
  const LazyComp = lazy(loader)
  // biome-ignore lint/correctness/noComponentHookFactories: each route creates a stable module-level wrapper once at startup
  return function LazyRouteWrapper() {
    return (
      <Suspense fallback={<RouteLoadingSkeleton />}>
        <LazyComp />
      </Suspense>
    )
  }
}

const LoginPage = lazyPage(() =>
  import('@/pages/LoginPage').then((m) => ({ default: m.LoginPage })),
)
const ProfilePage = lazyPage(() =>
  import('@/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
)
const ChatPage = lazyPage(() => import('@/pages/ChatPage').then((m) => ({ default: m.ChatPage })))
const KnowledgeBasePage = lazyPage(() =>
  import('@/pages/knowledge/KnowledgeBasePage').then((m) => ({ default: m.KnowledgeBasePage })),
)
const KnowledgeDocumentPage = lazyPage(() =>
  import('@/pages/knowledge/KnowledgeDocumentPage').then((m) => ({
    default: m.KnowledgeDocumentPage,
  })),
)
const KnowledgeRagPage = lazyPage(() =>
  import('@/pages/knowledge/KnowledgeRagPage').then((m) => ({ default: m.KnowledgeRagPage })),
)
const MemoryPage = lazyPage(() =>
  import('@/pages/MemoryPage').then((m) => ({ default: m.MemoryPage })),
)
const PromptPage = lazyPage(() =>
  import('@/pages/PromptPage').then((m) => ({ default: m.PromptPage })),
)
const AgentPage = lazyPage(() =>
  import('@/pages/AgentPage').then((m) => ({ default: m.AgentPage })),
)
const WorkflowPage = lazyPage(() =>
  import('@/pages/WorkflowPage').then((m) => ({ default: m.WorkflowPage })),
)
const EvalDatasetPage = lazyPage(() =>
  import('@/pages/evaluation/EvalDatasetPage').then((m) => ({ default: m.EvalDatasetPage })),
)
const EvalExperimentPage = lazyPage(() =>
  import('@/pages/evaluation/EvalExperimentPage').then((m) => ({ default: m.EvalExperimentPage })),
)
const EvalExperimentReportPage = lazyPage(() =>
  import('@/pages/evaluation/EvalExperimentReportPage').then((m) => ({
    default: m.EvalExperimentReportPage,
  })),
)
const FilePage = lazyPage(() => import('@/pages/FilePage').then((m) => ({ default: m.FilePage })))
const ToolPage = lazyPage(() => import('@/pages/ToolPage').then((m) => ({ default: m.ToolPage })))
const PluginPage = lazyPage(() =>
  import('@/pages/PluginPage').then((m) => ({ default: m.PluginPage })),
)
const WebhookPage = lazyPage(() =>
  import('@/pages/WebhookPage').then((m) => ({ default: m.WebhookPage })),
)
const McpPage = lazyPage(() => import('@/pages/McpPage').then((m) => ({ default: m.McpPage })))
const ObservabilityPage = lazyPage(() =>
  import('@/pages/ObservabilityPage').then((m) => ({ default: m.ObservabilityPage })),
)
const MonitorPage = lazyPage(() =>
  import('@/pages/MonitorPage').then((m) => ({ default: m.MonitorPage })),
)
const SystemUserPage = lazyPage(() =>
  import('@/pages/system/SystemUserPage').then((m) => ({ default: m.SystemUserPage })),
)
const SystemModelPage = lazyPage(() =>
  import('@/pages/system/SystemModelPage').then((m) => ({ default: m.SystemModelPage })),
)
const SystemJobPage = lazyPage(() =>
  import('@/pages/system/SystemJobPage').then((m) => ({ default: m.SystemJobPage })),
)

async function requireAuth(locationHref: string) {
  const auth = useAuthStore.getState()
  if (!auth.isLoggedIn) {
    throw redirect({ to: '/login', search: { redirect: locationHref } })
  }
  if (!auth.userInfo) {
    try {
      await auth.fetchUserInfo()
    } catch (err) {
      console.warn('[router] failed to fetch user info', err)
    }
  }
}

async function requireAdmin(locationHref: string) {
  await requireAuth(locationHref)
  if (!useAuthStore.getState().isAdmin) {
    throw redirect({ to: '/dashboard' })
  }
}

const rootRoute = createRootRoute({
  component: () => <Outlet />,
  notFoundComponent: NotFoundView,
})

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
  beforeLoad: () => {
    if (useAuthStore.getState().isLoggedIn) {
      throw redirect({ to: '/dashboard' })
    }
  },
  component: LoginPage,
})

const appLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app-layout',
  beforeLoad: async ({ location }) => {
    await requireAuth(location.href)
  },
  component: AppLayout,
})

const indexRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/dashboard' })
  },
})

const dashboardRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/dashboard',
  component: DashboardPage,
})

const profileRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/profile',
  component: ProfilePage,
})

const chatRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/chat',
  component: ChatPage,
})

const knowledgeBaseRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/knowledge/base',
  component: KnowledgeBasePage,
})

const knowledgeDocumentRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/knowledge/document',
  component: KnowledgeDocumentPage,
})

const knowledgeRagRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/knowledge/rag',
  component: KnowledgeRagPage,
})

const memoryRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/memory',
  component: MemoryPage,
})

const promptRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/prompt',
  component: PromptPage,
})

const agentRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/agent',
  component: AgentPage,
})

const workflowRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/workflow',
  component: WorkflowPage,
})

const evalDatasetRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/evaluation/dataset',
  component: EvalDatasetPage,
})

const evalExperimentRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/evaluation/experiment',
  component: EvalExperimentPage,
})

const evalExperimentReportRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/evaluation/experiment/$id',
  component: EvalExperimentReportPage,
})

const fileRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/file',
  component: FilePage,
})

const toolRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/tool',
  component: ToolPage,
})

const pluginRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/plugin',
  component: PluginPage,
})

const webhookRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/webhook',
  component: WebhookPage,
})

const mcpRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/mcp',
  component: McpPage,
})

const observabilityRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/observability',
  component: ObservabilityPage,
})

const monitorRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/monitor',
  beforeLoad: async ({ location }) => {
    await requireAdmin(location.href)
  },
  component: MonitorPage,
})

const systemUserRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/system/user',
  beforeLoad: async ({ location }) => {
    await requireAdmin(location.href)
  },
  component: SystemUserPage,
})

const systemModelRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/system/model',
  beforeLoad: async ({ location }) => {
    await requireAdmin(location.href)
  },
  component: SystemModelPage,
})

const systemJobRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/system/job',
  beforeLoad: async ({ location }) => {
    await requireAdmin(location.href)
  },
  component: SystemJobPage,
})

const routeTree = rootRoute.addChildren([
  loginRoute,
  appLayoutRoute.addChildren([
    indexRoute,
    dashboardRoute,
    profileRoute,
    chatRoute,
    knowledgeBaseRoute,
    knowledgeDocumentRoute,
    knowledgeRagRoute,
    memoryRoute,
    promptRoute,
    agentRoute,
    workflowRoute,
    evalDatasetRoute,
    evalExperimentRoute,
    evalExperimentReportRoute,
    fileRoute,
    toolRoute,
    pluginRoute,
    webhookRoute,
    mcpRoute,
    observabilityRoute,
    monitorRoute,
    systemUserRoute,
    systemModelRoute,
    systemJobRoute,
  ]),
])

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  defaultNotFoundComponent: NotFoundView,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

export default router
