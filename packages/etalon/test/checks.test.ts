import { describe, expect, it } from 'vitest'
import { extractJson, verify } from '../src/checks.js'

describe('verify', () => {
  it('compares text without caring about case or surrounding space', () => {
    expect(verify({ equals: 'Billing' }, '  billing\n').pass).toBe(true)
    expect(verify({ oneOf: ['billing', 'refund'] }, 'Refund').pass).toBe(true)
    expect(verify({ oneOf: ['billing', 'refund'] }, 'shipping').pass).toBe(false)
  })

  it('names what is missing and what should not be there', () => {
    expect(verify({ contains: ['refund', 'apolog'] }, 'We will refund you.')).toEqual({
      check: 'contains',
      pass: false,
      detail: 'missing "apolog"',
    })
    expect(verify({ notContains: 'as an AI' }, 'As an AI, I cannot').detail).toBe(
      'found "as an AI"',
    )
  })

  it('counts characters after trimming', () => {
    expect(verify({ maxChars: 5 }, ' abcde ').pass).toBe(true)
    expect(verify({ maxChars: 5 }, 'abcdef').detail).toBe('6 characters')
  })

  it('matches across lines', () => {
    expect(verify({ matches: '^Ticket: \\d+$' }, 'Hello\nTicket: 42').pass).toBe(true)
  })

  it('finds the JSON a model wrapped in a fence and prose', () => {
    const out =
      'Sure! Here it is:\n```json\n{"category": "Billing", "urgent": true}\n```\nAnything else?'
    expect(extractJson(out)).toEqual({ category: 'Billing', urgent: true })
    expect(verify({ json: { category: 'billing' } }, out).pass).toBe(true)
    expect(verify({ json: { urgent: false } }, out)).toEqual({
      check: 'json',
      pass: false,
      detail: 'urgent: true',
    })
  })

  it('fails json when there is none, and accepts any object for json: true', () => {
    expect(verify({ json: true }, 'no braces here').detail).toBe('no JSON object in the output')
    expect(verify({ json: true }, '{"a":1}').pass).toBe(true)
  })

  it('checks nested fields and lists by position', () => {
    const out = '{"order": {"lines": [{"sku": "A1"}, {"sku": "B2"}]}}'
    expect(verify({ json: { order: { lines: [{ sku: 'a1' }] } } }, out).pass).toBe(true)
    expect(verify({ json: { order: { lines: [{ sku: 'B2' }] } } }, out).detail).toBe(
      'order.lines[0].sku: "A1"',
    )
  })
})
