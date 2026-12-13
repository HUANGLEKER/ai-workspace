import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from './button'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || '页面渲染发生未知错误' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[320px] flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-ink">页面加载异常</h2>
            <p className="max-w-md text-sm text-ink-muted">{this.state.message}</p>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              this.setState({ hasError: false, message: '' })
              window.location.reload()
            }}
          >
            重新加载页面
          </Button>
        </div>
      )
    }
    return this.props.children
  }
}
