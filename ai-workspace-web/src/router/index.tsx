import { AppLayout } from '@/layout/AppLayout'
import { DashboardPage } from '@/pages/DashboardPage'
import { LoginPage } from '@/pages/LoginPage'
import { ModulePlaceholderPage } from '@/pages/ModulePlaceholderPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { useAuthStore } from '@/stores/auth'
import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router'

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
  component: () => (
    <ModulePlaceholderPage
      title="AI 对话"
      description="流式多轮对话、模型切换、记忆召回与安全 Markdown 渲染"
      phase="Phase 3"
      stackHint="fetch SSE + TanStack Virtual + Web Worker Markdown + DOMPurify"
    />
  ),
})

const knowledgeBaseRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/knowledge/base',
  component: () => (
    <ModulePlaceholderPage
      title="知识库"
      description="知识库创建、向量检索配置与文档版本管理"
      phase="Phase 3"
      stackHint="TanStack Query + TanStack Table + React Hook Form + Zod"
    />
  ),
})

const knowledgeDocumentRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/knowledge/document',
  component: () => (
    <ModulePlaceholderPage
      title="文档管理"
      description="文档上传、OCR/解析切片任务状态轮询与索引管理"
      phase="Phase 3"
      stackHint="TanStack Query 轮询 + TanStack Table"
    />
  ),
})

const knowledgeRagRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/knowledge/rag',
  component: () => (
    <ModulePlaceholderPage
      title="知识库问答"
      description="基于知识库检索的流式问答与引用溯源高亮"
      phase="Phase 3"
      stackHint="fetch SSE + CitationPanel + TanStack Virtual"
    />
  ),
})

const memoryRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/memory',
  component: () => (
    <ModulePlaceholderPage
      title="记忆中心"
      description="用户长期记忆管理、作用域隔离与记忆抽取"
      phase="Phase 2"
      stackHint="TanStack Query + TanStack Table"
    />
  ),
})

const promptRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/prompt',
  component: () => (
    <ModulePlaceholderPage
      title="提示词中心"
      description="提示词模板版本管理与变量预览"
      phase="Phase 2"
      stackHint="TanStack Query + React Hook Form + Zod"
    />
  ),
})

const agentRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/agent',
  component: () => (
    <ModulePlaceholderPage
      title="Agent 智能体"
      description="单 Agent 与多 Agent Team 协作编排及流式执行"
      phase="Phase 3"
      stackHint="fetch SSE + TanStack Query"
    />
  ),
})

const workflowRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/workflow',
  component: () => (
    <ModulePlaceholderPage
      title="工作流编排"
      description="可视化 DAG 编排、可靠运行检查点、人工审批与事件重放"
      phase="Phase 4"
      stackHint="@xyflow/react (原版 React Flow) + streamEventSSE"
    />
  ),
})

const evalDatasetRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/evaluation/dataset',
  component: () => (
    <ModulePlaceholderPage
      title="评测数据集"
      description="评测样本集管理与批量导入"
      phase="Phase 4"
      stackHint="TanStack Query + TanStack Table"
    />
  ),
})

const evalExperimentRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/evaluation/experiment',
  component: () => (
    <ModulePlaceholderPage
      title="评测实验"
      description="自动化评测任务、指标对比与 Judge 成本拆分"
      phase="Phase 4"
      stackHint="TanStack Query + TanStack Table"
    />
  ),
})

const evalExperimentReportRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/evaluation/experiment/$id',
  component: () => (
    <ModulePlaceholderPage
      title="评测报告"
      description="单次实验明细、目标与 Judge Token 用量分析"
      phase="Phase 4"
      stackHint="TanStack Query + TanStack Router 强类型参数"
    />
  ),
})

const fileRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/file',
  component: () => (
    <ModulePlaceholderPage
      title="文件中心"
      description="对象存储文件上传、预览与管理"
      phase="Phase 2"
      stackHint="TanStack Query + TanStack Table"
    />
  ),
})

const toolRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/tool',
  component: () => (
    <ModulePlaceholderPage
      title="工具中心"
      description="自定义 HTTP 工具配置与调试"
      phase="Phase 2"
      stackHint="TanStack Query + React Hook Form + Zod"
    />
  ),
})

const pluginRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/plugin',
  component: () => (
    <ModulePlaceholderPage
      title="插件平台"
      description="OpenAPI 插件导入与能力注册"
      phase="Phase 2"
      stackHint="TanStack Query + React Hook Form + Zod"
    />
  ),
})

const webhookRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/webhook',
  component: () => (
    <ModulePlaceholderPage
      title="Webhook"
      description="Webhook 端点配置与事件投递日志"
      phase="Phase 2"
      stackHint="TanStack Query + TanStack Table"
    />
  ),
})

const mcpRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/mcp',
  component: () => (
    <ModulePlaceholderPage
      title="MCP 服务"
      description="Model Context Protocol 外部服务接入与工具发现"
      phase="Phase 2"
      stackHint="TanStack Query + React Hook Form + Zod"
    />
  ),
})

const observabilityRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/observability',
  component: () => (
    <ModulePlaceholderPage
      title="调用观测"
      description="LLM 调用日志、已知/未知成本统计与审计日志"
      phase="Phase 2"
      stackHint="TanStack Query + TanStack Table"
    />
  ),
})

const monitorRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/monitor',
  beforeLoad: async ({ location }) => {
    await requireAdmin(location.href)
  },
  component: () => (
    <ModulePlaceholderPage
      title="系统监控"
      description="管理员系统资源与服务健康监控"
      phase="Phase 2"
      stackHint="TanStack Query 轮询"
    />
  ),
})

const systemUserRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/system/user',
  beforeLoad: async ({ location }) => {
    await requireAdmin(location.href)
  },
  component: () => (
    <ModulePlaceholderPage
      title="用户管理"
      description="系统用户、角色与状态管理"
      phase="Phase 2"
      stackHint="TanStack Query + TanStack Table"
    />
  ),
})

const systemModelRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/system/model',
  beforeLoad: async ({ location }) => {
    await requireAdmin(location.href)
  },
  component: () => (
    <ModulePlaceholderPage
      title="模型管理"
      description="LLM / Embedding Provider 配置与加密密钥管理"
      phase="Phase 2"
      stackHint="TanStack Query + React Hook Form + Zod"
    />
  ),
})

const systemJobRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/system/job',
  beforeLoad: async ({ location }) => {
    await requireAdmin(location.href)
  },
  component: () => (
    <ModulePlaceholderPage
      title="定时任务"
      description="后台定时任务调度与执行日志"
      phase="Phase 2"
      stackHint="TanStack Query + TanStack Table"
    />
  ),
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
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

export default router
