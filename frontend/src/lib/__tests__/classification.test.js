import { describe, expect, it, vi } from 'vitest'
import {
  breaksToRules,
  codeClassesToRules,
  defaultClassificationEntry,
  rulesForClassification,
  rulesToBreaks,
  rulesToCodeClasses,
  selectClassificationMethod,
} from '../classification'

describe('breaksToRules', () => {
  const breaks = [10, 20, 30, 40]

  it('ascending: risk_class increases with value (1 lowest .. 5 highest)', () => {
    const rules = breaksToRules(breaks, 'ascending')
    expect(rules).toEqual([
      { min: null, max: 10, risk_class: 1 },
      { min: 10, max: 20, risk_class: 2 },
      { min: 20, max: 30, risk_class: 3 },
      { min: 30, max: 40, risk_class: 4 },
      { min: 40, max: null, risk_class: 5 },
    ])
  })

  it('descending: risk_class decreases with value (5 lowest end .. 1 highest end)', () => {
    const rules = breaksToRules(breaks, 'descending')
    expect(rules.map((r) => r.risk_class)).toEqual([5, 4, 3, 2, 1])
    // The min/max edges themselves are identical regardless of direction --
    // only which class each band gets changes.
    expect(rules.map((r) => [r.min, r.max])).toEqual([
      [null, 10],
      [10, 20],
      [20, 30],
      [30, 40],
      [40, null],
    ])
  })
})

describe('rulesToBreaks / breaksToRules round-trip', () => {
  it('recovers the original 4 breaks regardless of direction', () => {
    const original = [1360, 1520, 1680, 1840]
    expect(rulesToBreaks(breaksToRules(original, 'ascending'))).toEqual(original)
    expect(rulesToBreaks(breaksToRules(original, 'descending'))).toEqual(original)
  })
})

describe('codeClassesToRules / rulesToCodeClasses round-trip', () => {
  it('produces one min===max point rule per code, both inclusive flags true', () => {
    const rules = codeClassesToRules({ 10: 1, 50: 5 })
    expect(rules).toEqual([
      { min: 10, max: 10, min_inclusive: true, max_inclusive: true, risk_class: 1 },
      { min: 50, max: 50, min_inclusive: true, max_inclusive: true, risk_class: 5 },
    ])
  })

  it('round-trips back to the original code->class mapping', () => {
    const original = { 10: 1, 20: 2, 50: 5 }
    const recovered = rulesToCodeClasses(codeClassesToRules(original))
    // rulesToCodeClasses keys by the rule's own `min`, which is a number;
    // Object keys are always strings, so compare after normalizing both sides.
    expect(Object.fromEntries(Object.entries(recovered).map(([k, v]) => [Number(k), v]))).toEqual(original)
  })
})

describe('defaultClassificationEntry', () => {
  const continuousCriterion = {
    type: 'continuous',
    riskDirection: 'ascending',
    defaultReclassificationRules: breaksToRules([1, 2, 3, 4], 'ascending'),
  }
  const categoricalCriterion = {
    type: 'categorical',
    defaultReclassificationRules: codeClassesToRules({ 10: 1, 50: 5 }),
  }

  it('seeds breaks (not riskClassByCode) for a continuous criterion', () => {
    const entry = defaultClassificationEntry(continuousCriterion)
    expect(entry.method).toBe('jenks') // from the chosen area; the static breaks are placeholders
    expect(entry.breaks).toEqual([1, 2, 3, 4])
    expect(entry.riskClassByCode).toBeNull()
    expect(entry.fetch.status).toBe('idle')
  })

  it('seeds riskClassByCode (not breaks) for a categorical criterion', () => {
    const entry = defaultClassificationEntry(categoricalCriterion)
    expect(entry.breaks).toBeNull()
    expect(entry.riskClassByCode).toEqual({ 10: 1, 50: 5 })
  })
})

describe('rulesForClassification', () => {
  it('falls back to the criterion static defaults when entry is missing', () => {
    const criterion = { type: 'continuous', defaultReclassificationRules: [{ min: null, max: null, risk_class: 3 }] }
    expect(rulesForClassification(criterion, null)).toBe(criterion.defaultReclassificationRules)
  })

  it('builds continuous rules from entry.breaks + criterion.riskDirection', () => {
    const criterion = { type: 'continuous', riskDirection: 'descending' }
    const entry = { breaks: [10, 20, 30, 40] }
    expect(rulesForClassification(criterion, entry)).toEqual(breaksToRules([10, 20, 30, 40], 'descending'))
  })

  it('builds categorical rules from entry.riskClassByCode', () => {
    const criterion = { type: 'categorical' }
    const entry = { riskClassByCode: { 10: 1, 50: 5 } }
    expect(rulesForClassification(criterion, entry)).toEqual(codeClassesToRules({ 10: 1, 50: 5 }))
  })
})

describe('selectClassificationMethod', () => {
  it('always sets the method', () => {
    const dispatch = vi.fn()
    const entry = { fetch: { status: 'idle' } }
    selectClassificationMethod(dispatch, 'dem_elevation', 'jenks', entry)
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CLASSIFICATION_METHOD', id: 'dem_elevation', method: 'jenks' })
  })

  it('also applies already-fetched breaks immediately when loaded', () => {
    const dispatch = vi.fn()
    const entry = { fetch: { status: 'loaded', jenks: [1, 2, 3, 4] } }
    selectClassificationMethod(dispatch, 'dem_elevation', 'jenks', entry)
    expect(dispatch).toHaveBeenCalledWith({ type: 'SET_CLASSIFICATION_BREAKS', id: 'dem_elevation', breaks: [1, 2, 3, 4] })
  })

  it('does NOT apply breaks when the fetch has not loaded yet', () => {
    const dispatch = vi.fn()
    const entry = { fetch: { status: 'idle' } }
    selectClassificationMethod(dispatch, 'dem_elevation', 'jenks', entry)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_CLASSIFICATION_BREAKS' }))
  })
})
