import { describe, expect, it } from 'vitest'
import { batchFor, UndoStack, type Change } from '../history'
import { changedFields, diffPlans, sameJson } from '../diff'
import { toInput } from '../types'
import { obj } from './fixtures'

const cp = obj({ id: 'cp', kind: 'symbol', symbol_code: 'CP', label: 'CP Alpha', rev: 3 })

describe('batchFor', () => {
  it('turns undoing a creation into a delete, and redoing it into an upsert', () => {
    const c: Change = { label: 'add', items: [{ id: 'cp', before: null, after: toInput(cp, false) }] }
    expect(batchFor(c, 'undo')).toEqual({ upserts: [], deletes: ['cp'] })
    expect(batchFor(c, 'redo').upserts.map(u => u.id)).toEqual(['cp'])
    expect(batchFor(c, 'redo').deletes).toEqual([])
  })

  it('turns undoing a delete into re-creating the object under the same id', () => {
    const c: Change = { label: 'delete', items: [{ id: 'cp', before: toInput(cp, false), after: null }] }
    const b = batchFor(c, 'undo')
    expect(b.deletes).toEqual([])
    expect(b.upserts[0]).toMatchObject({ id: 'cp', label: 'CP Alpha' })
  })

  it('never sends a stale base_rev, so undo is not refused as a conflict', () => {
    const before = toInput(cp, true)
    const after = { ...toInput(cp, true), label: 'CP Bravo' }
    expect(before.base_rev).toBe(3)
    const b = batchFor({ label: 'edit', items: [{ id: 'cp', before, after }] }, 'undo')
    expect(b.upserts[0].label).toBe('CP Alpha')
    expect(b.upserts[0]).not.toHaveProperty('base_rev')
  })

  it('keeps every item of a grouped change (cordons, grid cells) in one batch', () => {
    const items = ['a', 'b', 'c'].map(id => ({ id, before: null, after: toInput(obj({ id, kind: 'circle' }), false) }))
    expect(batchFor({ label: 'cordons', items }, 'undo').deletes).toEqual(['a', 'b', 'c'])
  })
})

describe('UndoStack', () => {
  const ch = (label: string): Change => ({ label, items: [{ id: label, before: null, after: toInput(cp, false) }] })

  it('undoes and redoes in order', () => {
    const s = new UndoStack()
    s.push(ch('one'))
    s.push(ch('two'))
    expect(s.undoLabel).toBe('two')
    expect(s.takeUndo()?.label).toBe('two')
    expect(s.redoLabel).toBe('two')
    expect(s.takeRedo()?.label).toBe('two')
    expect(s.canRedo).toBe(false)
  })

  it('drops the redo branch when a new change is made', () => {
    const s = new UndoStack()
    s.push(ch('one'))
    s.takeUndo()
    s.push(ch('other'))
    expect(s.canRedo).toBe(false)
    expect(s.undoLabel).toBe('other')
  })

  it('ignores empty changes and keeps only the most recent `limit`', () => {
    const s = new UndoStack(2)
    s.push({ label: 'empty', items: [] })
    expect(s.canUndo).toBe(false)
    s.push(ch('1')); s.push(ch('2')); s.push(ch('3'))
    expect(s.takeUndo()?.label).toBe('3')
    expect(s.takeUndo()?.label).toBe('2')
    expect(s.takeUndo()).toBeNull()
  })

  it('puts a change back after its save fails', () => {
    const s = new UndoStack()
    const c = ch('one')
    s.push(c)
    s.takeUndo()
    s.restore(c, 'undo')
    expect(s.canUndo).toBe(true)
    expect(s.canRedo).toBe(false)
  })
})

describe('diff', () => {
  it('compares JSON regardless of key order and ignores empty values', () => {
    expect(sameJson({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })).toBe(true)
    expect(sameJson({ a: 1, notes: '' }, { a: 1 })).toBe(true)
    expect(sameJson({ a: 1 }, { a: 2 })).toBe(false)
  })

  it('names the fields that changed', () => {
    const moved = { ...cp, label: 'CP Bravo', geometry: { type: 'Point' as const, coordinates: [30.07, -1.95] as [number, number] } }
    expect(changedFields(cp, moved)).toEqual(['label', 'geometry'])
    expect(changedFields(cp, { ...cp, releasable_to: ['RIB'] })).toEqual(['sharing'])
    expect(changedFields(cp, { ...cp, rev: 9 })).toEqual([])
  })

  it('finds added, removed and changed objects and phase changes', () => {
    const rvp = obj({ id: 'rvp', kind: 'symbol', symbol_code: 'RVP' })
    const op = obj({ id: 'op', kind: 'symbol', symbol_code: 'OP' })
    const phases = [{ id: 'p1', name: 'Cordon', ord: 1, starts_at: null, ends_at: null, description: null }]
    const d = diffPlans(
      { objects: [cp, rvp], phases },
      { objects: [{ ...cp, status: 'PRESENT' }, op], phases: [{ ...phases[0], name: 'Seal' }] },
    )
    expect(d.added.map(o => o.id)).toEqual(['op'])
    expect(d.removed.map(o => o.id)).toEqual(['rvp'])
    expect(d.changed).toHaveLength(1)
    expect(d.changed[0].fields).toEqual(['status'])
    expect(d.phasesChanged).toBe(true)
  })
})
