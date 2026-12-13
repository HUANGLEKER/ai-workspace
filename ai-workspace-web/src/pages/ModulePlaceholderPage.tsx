import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  PageHeader,
  PageShell,
} from '@/components/ui'

interface ModulePlaceholderPageProps {
  title: string
  description: string
  phase: string
  stackHint: string
}

export function ModulePlaceholderPage({
  title,
  description,
  phase,
  stackHint,
}: ModulePlaceholderPageProps) {
  return (
    <PageShell>
      <PageHeader
        title={title}
        description={description}
        actions={<Badge variant="default">{phase}</Badge>}
      />
      <Card>
        <CardHeader>
          <CardTitle>React 19 迁移排期中</CardTitle>
          <CardDescription>
            路由守卫、认证隔离与 API 客户端已就绪，页面视图将在 {phase} 完成迁移。
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-ink-muted">
          目标技术实现：<span className="font-medium text-ink">{stackHint}</span>
        </CardContent>
      </Card>
    </PageShell>
  )
}
