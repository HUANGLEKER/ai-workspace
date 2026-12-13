import { initSlideCaptcha, verifySlideCaptcha } from '@/api/auth'
import { Button } from '@/components/ui'
import type { SlideCaptchaInit } from '@/types'
import { CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

interface SlideCaptchaProps {
  onVerified: (captchaToken: string) => void
  onReset?: () => void
}

export function SlideCaptcha({ onVerified, onReset }: SlideCaptchaProps) {
  const [puzzle, setPuzzle] = useState<SlideCaptchaInit | null>(null)
  const [loading, setLoading] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [sliderX, setSliderX] = useState(0)
  const [verified, setVerified] = useState(false)
  const [errorText, setErrorText] = useState('')

  const loadPuzzle = useCallback(async () => {
    setLoading(true)
    setVerified(false)
    setSliderX(0)
    setErrorText('')
    onReset?.()
    try {
      const data = await initSlideCaptcha()
      setPuzzle(data)
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : '加载验证码失败')
    } finally {
      setLoading(false)
    }
  }, [onReset])

  useEffect(() => {
    void loadPuzzle()
  }, [loadPuzzle])

  async function handleCommit(x: number) {
    if (!puzzle || verifying || verified) return
    setVerifying(true)
    setErrorText('')
    try {
      const res = await verifySlideCaptcha({ captchaId: puzzle.captchaId, x })
      if (res.success && res.captchaToken) {
        setVerified(true)
        onVerified(res.captchaToken)
      } else {
        setErrorText('拼图位置不匹配，请重试')
        void loadPuzzle()
      }
    } catch {
      setErrorText('验证失败，请重试')
      void loadPuzzle()
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-surface-sunken/60 p-3">
      <div className="flex items-center justify-between text-xs text-ink-muted">
        <span>安全验证：拖动滑块完成拼图</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-xs"
          disabled={loading}
          onClick={() => void loadPuzzle()}
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          换一张
        </Button>
      </div>

      {puzzle ? (
        <div className="relative mx-auto w-[300px] overflow-hidden rounded-lg border border-line bg-surface select-none">
          <img
            src={puzzle.masterImage}
            alt="滑块验证背景"
            className="block h-auto w-[300px]"
            draggable={false}
          />
          <img
            src={puzzle.tileImage}
            alt="滑块拼图"
            draggable={false}
            style={{
              position: 'absolute',
              top: `${puzzle.tileY}px`,
              left: `${sliderX}px`,
              width: `${puzzle.tileWidth}px`,
            }}
          />
        </div>
      ) : (
        <div className="flex h-36 items-center justify-center text-xs text-ink-muted">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : '验证码暂不可用'}
        </div>
      )}

      {verified ? (
        <div className="flex items-center justify-center gap-1.5 rounded-lg bg-success/12 py-2 text-xs font-medium text-success">
          <CheckCircle2 className="h-4 w-4" />
          验证通过
        </div>
      ) : (
        <div className="space-y-1">
          <input
            type="range"
            aria-label="拖动滑块对齐拼图"
            min={0}
            max={Math.max(220, 300 - (puzzle?.tileWidth ?? 48))}
            value={sliderX}
            disabled={!puzzle || verifying}
            onChange={(e) => setSliderX(Number(e.target.value))}
            onMouseUp={() => void handleCommit(sliderX)}
            onTouchEnd={() => void handleCommit(sliderX)}
            onKeyUp={(e) => {
              if (e.key === 'Enter' || e.key === ' ') void handleCommit(sliderX)
            }}
            className="w-full accent-primary cursor-pointer"
          />
          {errorText ? <p className="text-xs text-danger">{errorText}</p> : null}
        </div>
      )}
    </div>
  )
}
