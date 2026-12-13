import { expect, it } from 'vitest'
import { teamMembers } from '../teamMembers'

it('preserves mixed members, order and extensions when renaming', () => {
  const config = { agents: [3, { id: 2, role: 'writer' }], max_steps: 7, extra: true }
  const members = teamMembers(JSON.stringify(config), ['1', '2', '3'])
  expect(members.ids).toEqual(['3', '2'])
  expect(members.save(members.ids, members.maxSteps)).toEqual(config)
  expect(() => teamMembers(config, ['1', '2'])).toThrow()
  expect(() => teamMembers('{', [])).toThrow()
})
