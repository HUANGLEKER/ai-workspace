import { CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { initSlideCaptcha, verifySlideCaptcha } from '@/api/auth'
import { Button } from '@/components/ui'
import type { SlideCaptchaInit } from '@/types'

interface SlideCaptchaProps {
  onVerified: (captchaToken: string) => void
  onReset?: () => void
}

export function SlideCaptcha({ onVerified, onReset }: SlideCaptchaProps) {
  const [puzzle, setPuzzle] = useState<SlideCaptchaInit | null>(null)
  const [masterSize, setMasterSize] = useState<{ width: number; height: number } | null>(null)
  const generation = useRef(0)
  const [loading, setLoading] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [sliderX, setSliderX] = useState(0)
  const [verified, setVerified] = useState(false)
  const [errorText, setErrorText] = useState('')

  const loadPuzzle = useCallback(
    async (feedback = '') => {
      const request = ++generation.current
      setPuzzle(null)
      setLoading(true)
      setVerified(false)
      setSliderX(0)
      setErrorText(feedback)
      setMasterSize(null)
      onReset?.()
      try {
        const data = await initSlideCaptcha()
        if (request !== generation.current) return
        setSliderX(data.tileX)
        setPuzzle(data)
      } catch (err) {
        if (request !== generation.current) return
        setErrorText(err instanceof Error ? err.message : '加载验证码失败')
      } finally {
        if (request === generation.current) setLoading(false)
      }
    },
    [onReset],
  )

  useEffect(() => {
    void loadPuzzle()
    return () => {
      generation.current++
    }
  }, [loadPuzzle])

  async function handleCommit(x: number) {
    if (!puzzle || !masterSize || verifying || verified) return
    const request = generation.current
    setVerifying(true)
    setErrorText('')
    try {
      const res = await verifySlideCaptcha({ captchaId: puzzle.captchaId, x })
      if (request !== generation.current) return
      if (res.success && res.captchaToken) {
        setVerified(true)
        onVerified(res.captchaToken)
      } else {
        void loadPuzzle('拼图位置不匹配，请重试')
      }
    } catch {
      if (request !== generation.current) return
      void loadPuzzle('验证失败，请重试')
    } finally {
      setVerifying(false)
    }
  }

  const maxSliderX = puzzle && masterSize ? masterSize.width - puzzle.tileWidth : 0
  const tileWidth = puzzle && masterSize ? (puzzle.tileWidth / masterSize.width) * 100 : 0

  return (
    <div className="w-full space-y-2.5 rounded-[var(--radius-panel)] border border-line bg-surface-subtle p-3">
      <div className="flex items-center justify-between text-xs text-ink-muted">
        <span>安全验证：拖动滑块完成拼图</span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-6 px-1.5 text-xs"
          disabled={loading || verifying}
          onClick={() => void loadPuzzle()}
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          换一张
        </Button>
      </div>

      {puzzle ? (
        <div className="relative mx-auto w-full max-w-[320px] overflow-hidden rounded-[var(--radius-control)] border border-line bg-surface select-none">
          <img
            key={puzzle.captchaId}
            src={puzzle.masterImage}
            alt="滑块验证背景"
            className="block h-auto w-full"
            style={{ aspectRatio: 'auto 300 / 220' }}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setMasterSize({ width: img.naturalWidth, height: img.naturalHeight })
              }
            }}
          />
          {masterSize && (
            <img
              src={puzzle.tileImage}
              alt="滑块拼图"
              draggable={false}
              style={{
                position: 'absolute',
                top: `${(puzzle.tileY / masterSize.height) * 100}%`,
                left: `${(sliderX / masterSize.width) * 100}%`,
                width: `${tileWidth}%`,
              }}
            />
          )}
        </div>
      ) : (
        <div className="mx-auto flex aspect-[300/220] w-full max-w-[320px] items-center justify-center rounded-[var(--radius-control)] border border-line bg-surface text-xs text-ink-muted">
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
        <div className="mx-auto w-full max-w-[320px] space-y-1 px-px">
          {/* Keep the 20px thumb centered under the piece in image coordinates. */}
          <div style={masterSize ? { marginInline: `calc(${tileWidth / 2}% - 10px)` } : undefined}>
            <input
              type="range"
              aria-label="拖动滑块对齐拼图"
              min={0}
              max={maxSliderX}
              value={sliderX}
              disabled={!masterSize || verifying}
              onChange={(e) => setSliderX(Number(e.target.value))}
              onMouseUp={(e) => void handleCommit(e.currentTarget.valueAsNumber)}
              onTouchEnd={(e) => void handleCommit(e.currentTarget.valueAsNumber)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault()
              }}
              onKeyUp={(e) => {
                if (e.key === 'Enter' || e.key === ' ') void handleCommit(sliderX)
              }}
              className="captcha-range block w-full cursor-pointer"
            />
          </div>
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
