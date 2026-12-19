import { CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { initSlideCaptcha, verifySlideCaptcha } from '@/api/auth'
import { Button } from '@/components/ui'
import type { SlideCaptchaInit } from '@/types'

interface SlideCaptchaProps {
  onVerified: (captchaToken: string) => void
  onReset?: () => void
}

const DEFAULT_MASTER_WIDTH = 300
const DEFAULT_MASTER_HEIGHT = 150

export function SlideCaptcha({ onVerified, onReset }: SlideCaptchaProps) {
  const [puzzle, setPuzzle] = useState<SlideCaptchaInit | null>(null)
  const [masterSize, setMasterSize] = useState({
    width: DEFAULT_MASTER_WIDTH,
    height: DEFAULT_MASTER_HEIGHT,
  })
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
    setMasterSize({ width: DEFAULT_MASTER_WIDTH, height: DEFAULT_MASTER_HEIGHT })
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

  const maxSliderX = Math.max(200, masterSize.width - (puzzle?.tileWidth ?? 48))

  return (
    <div className="w-full space-y-2.5 rounded-[var(--radius-panel)] border border-line bg-surface-subtle p-3">
      <div className="flex items-center justify-between text-xs text-ink-muted">
        <span>安全验证：拖动滑块完成拼图</span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-6 px-1.5 text-xs"
          disabled={loading}
          onClick={() => void loadPuzzle()}
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          换一张
        </Button>
      </div>

      {puzzle ? (
        <div className="relative mx-auto w-full max-w-[320px] overflow-hidden rounded-[var(--radius-control)] border border-line bg-surface select-none">
          <img
            src={puzzle.masterImage}
            alt="滑块验证背景"
            className="block h-auto w-full"
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setMasterSize({ width: img.naturalWidth, height: img.naturalHeight })
              }
            }}
          />
          <img
            src={puzzle.tileImage}
            alt="滑块拼图"
            draggable={false}
            style={{
              position: 'absolute',
              top: `${(puzzle.tileY / masterSize.height) * 100}%`,
              left: `${(sliderX / masterSize.width) * 100}%`,
              width: `${(puzzle.tileWidth / masterSize.width) * 100}%`,
            }}
          />
        </div>
      ) : (
        <div className="flex h-36 items-center justify-center rounded-[var(--radius-control)] border border-line bg-surface text-xs text-ink-muted">
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            '验证码暂不可用'
          )}
        </div>
      )}

      {verified ? (
        <div className="flex items-center justify-center gap-1.5 rounded-[var(--radius-control)] bg-success-bg py-2 text-xs font-medium text-success">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          验证通过
        </div>
      ) : (
        <div className="space-y-1">
          <input
            type="range"
            aria-label="拖动滑块对齐拼图"
            min={0}
            max={maxSliderX}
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
          {errorText ? (
            <p role="alert" className="text-xs text-danger">
              {errorText}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
