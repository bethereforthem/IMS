// ---------------------------------------------------------------------------
// Undo / redo for the plan editor.
//
// Every edit is recorded as the before and after state of each object it
// touched (null = did not exist). Undo writes the "before" states back, redo the
// "after" states — both as ordinary saves, so each is versioned and audited like
// any other change. Object ids are client-generated, which is what lets a
// re-created object come back under the same id.
// ---------------------------------------------------------------------------
import type { ObjectInput } from './types'

export interface ChangeItem {
  id: string
  before: ObjectInput | null
  after: ObjectInput | null
}

export interface Change {
  label: string
  items: ChangeItem[]
}

export interface Batch {
  upserts: ObjectInput[]
  deletes: string[]
}

/** The save that takes the plan to one side of a change. */
export function batchFor(change: Change, direction: 'undo' | 'redo'): Batch {
  const upserts: ObjectInput[] = []
  const deletes: string[] = []
  for (const item of change.items) {
    const target = direction === 'undo' ? item.before : item.after
    const other = direction === 'undo' ? item.after : item.before
    if (target) {
      // base_rev is dropped: the object's current rev is whatever the last save
      // made it, and undo must not be refused for being "out of date".
      const { base_rev: _ignored, ...rest } = target
      void _ignored
      upserts.push(rest)
    } else if (other) {
      deletes.push(item.id)
    }
  }
  return { upserts, deletes }
}

export class UndoStack {
  private done: Change[] = []
  private undone: Change[] = []

  constructor(private readonly limit = 100) {}

  push(change: Change): void {
    if (change.items.length === 0) return
    this.done.push(change)
    if (this.done.length > this.limit) this.done.shift()
    this.undone = []
  }

  get canUndo(): boolean { return this.done.length > 0 }
  get canRedo(): boolean { return this.undone.length > 0 }
  get undoLabel(): string | null { return this.done.at(-1)?.label ?? null }
  get redoLabel(): string | null { return this.undone.at(-1)?.label ?? null }

  /** Take the change to undo. Call {@link restore} if saving it fails. */
  takeUndo(): Change | null {
    const c = this.done.pop() ?? null
    if (c) this.undone.push(c)
    return c
  }

  takeRedo(): Change | null {
    const c = this.undone.pop() ?? null
    if (c) this.done.push(c)
    return c
  }

  /** Put a change back where it was after its save failed. */
  restore(change: Change, from: 'undo' | 'redo'): void {
    if (from === 'undo') {
      const i = this.undone.lastIndexOf(change)
      if (i >= 0) this.undone.splice(i, 1)
      this.done.push(change)
    } else {
      const i = this.done.lastIndexOf(change)
      if (i >= 0) this.done.splice(i, 1)
      this.undone.push(change)
    }
  }

  clear(): void {
    this.done = []
    this.undone = []
  }
}
