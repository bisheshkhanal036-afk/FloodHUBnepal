import proj4 from 'proj4'
import { describe, expect, it } from 'vitest'
import { CITIZEN_CRITERIA, PILOT_BBOX, VALIDATION, assess, inPilotArea, preparePilot } from '../citizen'
import TEXT from '../resources/citizen_text.json'

// A 10 x 10 map in central Kathmandu where every layer runs from 0 to 99.
const grid = { origin: [333000, 3066000], resolution: 30, width: 10, height: 10 }
const encoding = { dtype: 'uint8', kind: 'linear', scale: 1, offset: 0, nodata: 255 }
const codes = Uint8Array.from({ length: 100 }, (_, i) => i)
codes[99] = 255
const pilot = preparePilot({ grid, layers: Object.fromEntries(CITIZEN_CRITERIA.map((id) => [id, { codes, encoding }])) })
const at = (cell) => {
  const [lon, lat] = proj4('EPSG:32645', 'EPSG:4326').forward([333015 + (cell % 10) * 30, 3065985 - Math.floor(cell / 10) * 30])
  return { lon, lat }
}

describe('assess', () => {
  it('answers outside the valley without needing the map', () => {
    const answer = assess({ lat: 28.2, lon: 83.9, lang: 'ne' })
    expect(answer).toMatchObject({ covered: false, message: TEXT.not_covered.ne, disclaimer: TEXT.disclaimer.ne, reasons: [] })
    expect(inPilotArea(PILOT_BBOX[0], PILOT_BBOX[1])).toBe(true)
  })

  it('is not covered where a layer has no data', () => {
    expect(assess({ ...at(99), pilot }).covered).toBe(false)
  })

  it('explains the score, strongest reason first', () => {
    const answer = assess({ ...at(0), pilot })
    // Low ground: height, elevation and slope raise it (class 5), wetness and streams lower it (class 1).
    expect(answer).toMatchObject({ covered: true, message: null, hazard_class: 4, risk_level: 'high', risk_level_text: 'HIGH', risk_score: 0.7667 })
    expect(answer.reasons.map((r) => r.code)).toEqual(['elevation_low', 'slope_flat', 'twi_low', 'hand_low', 'drainage_low'])
    expect(answer.reasons[0]).toMatchObject({
      text: 'At about 0.0 m, this is among the lower-lying ground in the valley.', percentile: 1,
      percentile_text: 'lower than 99% of the valley', risk_class: 5, weight: 0.3667, severity: 'raises',
    })
    expect(answer.how_it_works.criteria.map((c) => c.weight_pct)).toEqual([13, 37, 27, 17, 7])
  })

  it('always carries the disclaimer, and claims fit to past floods, not an independent test', () => {
    for (const lang of ['en', 'ne']) {
      const answer = assess({ ...at(5), lang, pilot })
      expect(answer.disclaimer).toBe(TEXT.disclaimer[lang])
      expect(answer.experimental_notice).toBe(TEXT.experimental_notice[lang])
      expect(answer.validation).toMatchObject(VALIDATION)
      expect(answer.validation.note).toContain({ en: 'chosen using the same records', ne: 'यिनै अभिलेख हेरेर' }[lang])
      expect(answer.summary).not.toMatch(/histor|ऐतिहासिक/)
    }
    expect(TEXT.disclaimer.en).toContain('NOT a live flood warning')
    expect(VALIDATION.auc_holdout).toBeNull()
    expect(TEXT.disclaimer.en).toContain('not a record of past floods')
    expect(TEXT.context.how_it_works.en).toContain('our own choice')
  })

  it('says where a value sits in the valley, never 0% or 100%', () => {
    const top = assess({ ...at(98), pilot }).reasons.map((r) => r.percentile_text)
    expect(new Set(top)).toEqual(new Set(['higher than 99% of the valley']))
  })

  it('leaves no placeholder in any sentence', () => {
    for (const lang of ['en', 'ne']) {
      for (const cell of [0, 45, 98]) expect(JSON.stringify(assess({ ...at(cell), lang, pilot }))).not.toMatch(/\{\w+\}|undefined|NaN/)
    }
  })
})
