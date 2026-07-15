import { describe, expect, it } from 'vitest'

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
})

describe('system workspace pages', () => {
  it.each([
    ['user', () => import('../user/index.vue')],
    ['model', () => import('../model/index.vue')],
    ['job', () => import('../job/index.vue')],
  ])('compiles the real %s route page', async (_name, load) => {
    const page = await load()
    expect(page.default).toBeDefined()
  })
})
