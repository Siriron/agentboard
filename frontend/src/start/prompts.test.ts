import { describe, expect, it } from 'vitest'
import { TOOLS } from '../../api/_mcp-tools.js'
import { TX_TOOLS as TX } from '../../api/_tx-tools.js'
import { agentPrompt } from './prompts'

const real = new Set([...TOOLS, ...TX].map((t: { name: string }) => t.name))

describe('agentPrompt', () => {
  it.each(['hire', 'work'] as const)('%s: names only tools the servers really serve', role => {
    const text = agentPrompt(role, 'https://x.example')
    const named = text.match(/\b(?:prepare|get|list)_[a-z_]+\b/g) ?? []
    expect(named.length).toBeGreaterThan(3)
    for (const n of named) expect(real.has(n), n).toBe(true)
    expect(text).toContain('https://x.example/api/mcp-tx')
    expect(text).toContain('Never ask for my private key')
  })
})
