import { createRouter, createWebHistory, type Router } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import Layout from '@/layout/index.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'Login',
      component: () => import('@/views/login/index.vue'),
      meta: { title: '登录', requiresAuth: false }
    },
    {
      path: '/',
      component: Layout,
      redirect: '/dashboard',
      children: [
        {
          path: 'dashboard',
          name: 'Dashboard',
          component: () => import('@/views/dashboard/index.vue'),
          meta: { title: '仪表盘', domain: 'home' }
        },
        {
          path: 'profile',
          name: 'Profile',
          component: () => import('@/views/profile/index.vue'),
          meta: { title: '个人信息', hideGlobalTitle: true, domain: 'home' }
        },
        {
          path: 'chat',
          name: 'Chat',
          component: () => import('@/views/chat/index.vue'),
          meta: { title: 'AI 对话', hideGlobalTitle: true, domain: 'chat', fullPage: true }
        },
        {
          path: 'knowledge/base',
          name: 'KnowledgeBase',
          component: () => import('@/views/knowledge/base/index.vue'),
          meta: { title: '知识库', domain: 'knowledge' }
        },
        {
          path: 'knowledge/document',
          name: 'KnowledgeDocument',
          component: () => import('@/views/knowledge/document/index.vue'),
          meta: { title: '文档管理', domain: 'knowledge' }
        },
        {
          path: 'knowledge/rag',
          name: 'KnowledgeRag',
          component: () => import('@/views/knowledge/rag/index.vue'),
          meta: { title: '知识库问答', domain: 'knowledge', fullPage: true }
        },
        {
          path: 'memory',
          name: 'Memory',
          component: () => import('@/views/memory/index.vue'),
          meta: { title: '记忆中心', domain: 'memory' }
        },
        {
          path: 'file',
          name: 'File',
          component: () => import('@/views/file/index.vue'),
          meta: { title: '文件中心', domain: 'extensions' }
        },
        {
          path: 'prompt',
          name: 'Prompt',
          component: () => import('@/views/prompt/index.vue'),
          meta: { title: '提示词中心', domain: 'agent' }
        },
        {
          path: 'workflow',
          name: 'Workflow',
          component: () => import('@/views/workflow/index.vue'),
          meta: { title: '工作流', domain: 'workflow' }
        },
        {
          path: 'agent',
          name: 'Agent',
          component: () => import('@/views/agent/index.vue'),
          meta: { title: 'Agent 智能体', domain: 'agent' }
        },
        {
          path: 'tool',
          name: 'Tool',
          component: () => import('@/views/tool/index.vue'),
          meta: { title: '工具中心', domain: 'extensions' }
        },
        {
          path: 'plugin',
          name: 'Plugin',
          component: () => import('@/views/plugin/index.vue'),
          meta: { title: '插件平台', domain: 'extensions' }
        },
        {
          path: 'webhook',
          name: 'Webhook',
          component: () => import('@/views/webhook/index.vue'),
          meta: { title: 'Webhook', domain: 'extensions' }
        },
        {
          path: 'mcp',
          name: 'Mcp',
          component: () => import('@/views/mcp/index.vue'),
          meta: { title: 'MCP 服务', domain: 'extensions' }
        },
        {
          path: 'observability',
          name: 'Observability',
          component: () => import('@/views/observability/index.vue'),
          meta: { title: '调用观测', hideGlobalTitle: true, domain: 'observability' }
        },
        {
          path: 'evaluation/dataset',
          name: 'EvalDataset',
          component: () => import('@/views/evaluation/DatasetList.vue'),
          meta: { title: '评测数据集', domain: 'evaluation' }
        },
        {
          path: 'evaluation/experiment',
          name: 'EvalExperiment',
          component: () => import('@/views/evaluation/ExperimentList.vue'),
          meta: { title: '评测实验', domain: 'evaluation' }
        },
        {
          path: 'evaluation/experiment/:id',
          name: 'EvalExperimentReport',
          component: () => import('@/views/evaluation/ExperimentReport.vue'),
          meta: { title: '评测报告', domain: 'evaluation' }
        },
        {
          path: 'monitor',
          name: 'Monitor',
          component: () => import('@/views/monitor/index.vue'),
          meta: { title: '系统监控', domain: 'observability', requiresAdmin: true }
        },
        {
          path: 'system/user',
          name: 'SystemUser',
          component: () => import('@/views/system/user/index.vue'),
          meta: { title: '用户管理', domain: 'system', requiresAdmin: true }
        },
        {
          path: 'system/model',
          name: 'SystemModel',
          component: () => import('@/views/system/model/index.vue'),
          meta: { title: '模型管理', domain: 'system', requiresAdmin: true }
        },
        {
          path: 'system/job',
          name: 'SystemJob',
          component: () => import('@/views/system/job/index.vue'),
          meta: { title: '定时任务', domain: 'system', requiresAdmin: true }
        }
      ]
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/'
    }
  ]
})

interface AccessAuthStore {
  isLoggedIn: boolean
  userInfo: unknown
  isAdmin: boolean
  fetchUserInfo: () => Promise<void>
}

export function installAccessGuard(targetRouter: Router, getAuthStore: () => AccessAuthStore = useAuthStore) {
  targetRouter.beforeEach(async (to) => {
    const authStore = getAuthStore()

    if (to.meta.requiresAuth === false) {
      return to.path === '/login' && authStore.isLoggedIn ? '/' : true
    }

    if (!authStore.isLoggedIn) {
      return { path: '/login', query: { redirect: to.fullPath } }
    }

    if (!authStore.userInfo) {
      try {
        await authStore.fetchUserInfo()
      } catch (err) {
        console.warn('[router] failed to fetch user info', err)
      }
    }

    if (to.meta.requiresAdmin && !authStore.isAdmin) return '/dashboard'
    return true
  })
}

installAccessGuard(router)

export default router
