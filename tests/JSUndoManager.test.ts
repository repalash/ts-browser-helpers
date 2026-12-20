import {afterEach, describe, expect, it, vi} from 'vitest'
import {JSUndoManager, JSUndoManagerChangeEvent} from '../src/JSUndoManager'

const manager = (limit = 10) => new JSUndoManager({limit, debug: false, bindHotKeys: false})

describe('JSUndoManager.execute', () => {
    it('records the command and runs it', () => {
        const m = manager()
        let value = 0
        m.execute({redo: () => { value = 1 }, undo: () => { value = 0 }})
        expect(value).toBe(1)
        expect(m.getSize()).toBe(1)
        m.undo()
        expect(value).toBe(0)
        m.redo()
        expect(value).toBe(1)
    })

    it('tells the listeners after the command ran', () => {
        const m = manager()
        const state = {value: 0}
        let seen: unknown[] = []
        m.addChangeListener(e => { seen = [e.action, state.value] })
        m.execute({redo: () => { state.value = 1 }, undo: () => { state.value = 0 }})
        expect(seen).toEqual(['record', 1])
    })
})

describe('JSUndoManager options', () => {
    it('keeps the default limit when none is given', () => {
        const m = new JSUndoManager({debug: false})
        expect(m.limit).toBe(500)
        m.record({redo: () => {}, undo: () => {}})
        expect(m.canUndo()).toBe(true)
    })
})

describe('JSUndoManager change listeners', () => {
    it('reports every change to the stack, with what happened', () => {
        const m = manager(2)
        const seen: JSUndoManagerChangeEvent['action'][] = []
        const off = m.addChangeListener(e => seen.push(e.action))
        const cmd = () => ({redo: () => {}, undo: () => {}})
        m.record(cmd())
        m.undo()
        m.redo()
        m.replaceLast(cmd())
        m.setLimit(3)
        m.enabled = false
        m.enabled = true
        m.reset()
        expect(seen).toEqual(['record', 'undo', 'redo', 'replace', 'limit', 'enabled', 'enabled', 'reset'])
        off()
        m.record(cmd())
        expect(seen.length).toBe(8)
    })

    it('does not report what did not happen', () => {
        const m = manager()
        const seen: string[] = []
        m.addChangeListener(e => seen.push(e.action))
        m.undo() // nothing to undo
        m.redo() // nothing to redo
        m.enabled = true // unchanged
        m.setLimit(10) // unchanged
        expect(seen).toEqual([])
    })

    it('dispose removes the listeners, so a disposed manager keeps no UI alive', () => {
        const m = manager()
        const seen: string[] = []
        m.addChangeListener(e => seen.push(e.action))
        m.dispose()
        m.record({redo: () => {}, undo: () => {}})
        expect(seen).toEqual(['reset'])
    })

    it('passes the manager and the command', () => {
        const m = manager()
        const cmd = {redo: () => {}, undo: () => {}, label: 'Move'}
        let event: JSUndoManagerChangeEvent | undefined
        m.addChangeListener(e => { event = e })
        m.record(cmd)
        expect(event?.manager).toBe(m)
        expect(event?.command).toBe(cmd)
    })

    it('keeps notifying the others when one listener throws', () => {
        const m = manager()
        let called = false
        m.addChangeListener(() => { throw new Error('boom') })
        m.addChangeListener(() => { called = true })
        m.record({redo: () => {}, undo: () => {}})
        expect(called).toBe(true)
    })
})

describe('JSUndoManager labels', () => {
    it('reads a label from a command, plain or preset', () => {
        const m = manager()
        m.presets.setValue = c => ({redo: () => {}, undo: () => {}, label: (c as any).label})
        m.record({redo: () => {}, undo: () => {}, label: 'Extrude'})
        m.record({type: 'setValue', label: 'Set Color'})
        m.record({redo: () => {}, undo: () => {}})
        expect(m.stack.map(c => m.labelOf(c))).toEqual(['Extrude', 'Set Color', undefined])
    })
})

describe('JSUndoManager hot keys', () => {
    const root = () => {
        const listeners = new Set<(e: any) => void>()
        return {
            listeners,
            addEventListener: (_t: string, l: any) => listeners.add(l),
            removeEventListener: (_t: string, l: any) => listeners.delete(l),
            key: (init: Record<string, unknown>) => {
                const e = {key: 'z', code: 'KeyZ', ctrlKey: true, altKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, target: {tagName: 'DIV'}, preventDefault() { e.defaultPrevented = true }, ...init}
                listeners.forEach(l => l(e))
                return e
            },
        }
    }
    const withStep = (r: ReturnType<typeof root>) => {
        const m = new JSUndoManager({limit: 10, debug: false, bindHotKeys: true, hotKeyRoot: r})
        const state = {value: 0}
        m.execute({redo: () => { state.value = 1 }, undo: () => { state.value = 0 }})
        return {m, state}
    }

    it('Ctrl+Z undoes and Ctrl+Shift+Z redoes, and prevents the default', () => {
        const r = root()
        const {state} = withStep(r)
        expect(r.key({}).defaultPrevented).toBe(true)
        expect(state.value).toBe(0)
        r.key({shiftKey: true})
        expect(state.value).toBe(1)
    })

    it('leaves keys typed in a text field or an editable element to it', () => {
        const r = root()
        const {state} = withStep(r)
        for (const target of [{tagName: 'INPUT'}, {tagName: 'TEXTAREA'}, {tagName: 'SELECT'}, {tagName: 'DIV', isContentEditable: true}]) {
            const e = r.key({target})
            expect(e.defaultPrevented).toBe(false)
            expect(state.value).toBe(1)
        }
    })

    it('looks at the original target inside a shadow root', () => {
        const r = root()
        const {state} = withStep(r)
        const e = r.key({target: {tagName: 'MATH-FIELD'}, composedPath: () => [{tagName: 'TEXTAREA'}, {tagName: 'MATH-FIELD'}]})
        expect(e.defaultPrevented).toBe(false)
        expect(state.value).toBe(1)
    })

    it('leaves the key to the page when there is nothing to undo or redo', () => {
        const r = root()
        const {state} = withStep(r)
        expect(r.key({shiftKey: true}).defaultPrevented).toBe(false) // nothing to redo
        r.key({})
        expect(state.value).toBe(0)
        expect(r.key({}).defaultPrevented).toBe(false) // nothing left to undo
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('follows the letter on the key: Ctrl+Z on a QWERTZ keyboard undoes, Ctrl+Y redoes', () => {
        const r = root()
        const {state} = withStep(r)
        // the key labelled Y on QWERTZ is at the place of Z (KeyZ): it redoes, it does not undo
        expect(r.key({key: 'y', code: 'KeyZ'}).defaultPrevented).toBe(false)
        r.key({key: 'z', code: 'KeyY'})
        expect(state.value).toBe(0)
        r.key({key: 'y', code: 'KeyZ'})
        expect(state.value).toBe(1)
    })

    it('uses the place of the key when it types no Latin letter (Cyrillic)', () => {
        const r = root()
        const {state} = withStep(r)
        r.key({key: 'я', code: 'KeyZ'})
        expect(state.value).toBe(0)
    })

    it('leaves a key with Alt (AltGr on Windows types letters) to the page', () => {
        const r = root()
        const {state} = withStep(r)
        expect(r.key({key: 'ż', altKey: true}).defaultPrevented).toBe(false)
        expect(r.key({key: 'z', altKey: true}).defaultPrevented).toBe(false)
        expect(state.value).toBe(1)
    })

    it('uses Cmd on a Mac and Ctrl elsewhere', () => {
        const r = root()
        const {state} = withStep(r)
        expect(r.key({ctrlKey: false, metaKey: true}).defaultPrevented).toBe(false) // the Windows key elsewhere
        vi.stubGlobal('navigator', {platform: 'MacIntel', userAgent: 'Macintosh'})
        expect(r.key({}).defaultPrevented).toBe(false) // Ctrl+Z on a Mac
        r.key({ctrlKey: false, metaKey: true})
        expect(state.value).toBe(0)
        r.key({ctrlKey: false, metaKey: true, shiftKey: true, key: 'Z'})
        expect(state.value).toBe(1)
    })

    it('a focused checkbox, range or button does not block the keys; a text input does', () => {
        const r = root()
        const {state} = withStep(r)
        expect(r.key({target: {tagName: 'INPUT', type: 'text'}}).defaultPrevented).toBe(false)
        expect(state.value).toBe(1)
        r.key({target: {tagName: 'INPUT', type: 'checkbox'}})
        expect(state.value).toBe(0)
        r.key({target: {tagName: 'INPUT', type: 'range'}, shiftKey: true})
        expect(state.value).toBe(1)
        r.key({target: {tagName: 'BUTTON'}})
        expect(state.value).toBe(0)
    })

    it('can be unbound and bound again at any time, keeping the stack', () => {
        const r = root()
        const {m, state} = withStep(r)
        expect(m.hotKeysBound).toBe(true)
        m.bindHotKeys() // again: still one listener
        expect(r.listeners.size).toBe(1)
        m.unbindHotKeys()
        expect(m.hotKeysBound).toBe(false)
        r.key({})
        expect(state.value).toBe(1)
        expect(m.getSize()).toBe(1)
        m.bindHotKeys()
        r.key({})
        expect(state.value).toBe(0)
    })
})

describe('JSUndoManager with async commands', () => {
    const later = (ms = 5) => new Promise(r => setTimeout(r, ms))

    it('runs them one after the other: a quick second undo waits for the first', async() => {
        const m = manager()
        const state = {x: 0}
        // an ordinary edit 0 → 1, then a step that sets 2 then 3, awaiting between (a script's step, a change at the next frame)
        m.record({redo: () => { state.x = 1 }, undo: () => { state.x = 0 }})
        state.x = 1
        m.record({
            redo: async() => { state.x = 2; await later(); state.x = 3 },
            undo: async() => { state.x = 2; await later(); state.x = 1 },
        })
        state.x = 3
        m.undo()
        m.undo() // before the first has finished
        expect(m.sp).toBe(-1) // the pointer moves at once
        await m.settled()
        expect(state.x).toBe(0)
        m.redo()
        m.redo()
        await m.settled()
        expect(state.x).toBe(3)
    })

    it('a sync command still runs before undo() returns, when nothing is running', () => {
        const m = manager()
        let value = 1
        m.record({redo: () => { value = 1 }, undo: () => { value = 0 }})
        m.undo()
        expect(value).toBe(0)
        return expect(m.settled()).resolves.toBeUndefined()
    })

    it('a command that fails does not stop the ones after it', async() => {
        const m = manager()
        const log: string[] = []
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        m.record({redo: () => log.push('redo a'), undo: () => log.push('undo a')})
        m.record({redo: () => undefined, undo: async() => { await later(); throw new Error('boom') }})
        m.undo()
        m.undo()
        await m.settled()
        expect(log).toEqual(['undo a'])
        expect(error).toHaveBeenCalledWith('JSUndoManager: a command failed', expect.any(Error))
        error.mockRestore()
    })

    it('execute() resolves a preset when it runs, after a running command, from the state it left', async() => {
        const m = manager()
        const state = {value: 0}
        m.presets.increment = () => {
            const to = state.value + 1 // read when the preset is resolved
            return {redo: () => { state.value = to }, undo: () => { state.value = to - 1 }}
        }
        m.record({redo: () => undefined, undo: async() => { await later(); state.value += 10 }})
        m.undo() // adds 10, later
        m.execute({type: 'increment'})
        await m.settled()
        expect(state.value).toBe(11)
        expect(() => m.execute({type: 'missing'})).toThrow('Preset command not found')
        expect(m.getSize()).toBe(1) // the missing preset was not recorded
    })

    it('execute() waits for a running command too', async() => {
        const m = manager()
        const order: string[] = []
        m.record({redo: () => undefined, undo: async() => { await later(); order.push('undo') }})
        m.undo()
        m.execute({redo: () => order.push('execute'), undo: () => undefined})
        await m.settled()
        expect(order).toEqual(['undo', 'execute'])
    })

    it('pending counts the running and the waiting commands, and tells the listeners', async() => {
        const m = manager()
        const counts: number[] = []
        m.addChangeListener(e => { if (e.action === 'pending') counts.push(e.manager.pending) })
        m.record({redo: () => undefined, undo: () => undefined}) // sync, waits after the async one
        m.record({redo: async() => { await later() }, undo: async() => { await later() }})
        m.undo()
        expect(m.pending).toBe(1)
        m.undo()
        expect(m.pending).toBe(2)
        await m.settled()
        expect(m.pending).toBe(0)
        expect(counts).toEqual([1, 2, 1, 0])
    })

    it('sync commands never change pending', () => {
        const m = manager()
        const actions: string[] = []
        m.addChangeListener(e => actions.push(e.action))
        m.execute({redo: () => undefined, undo: () => undefined})
        m.undo()
        m.redo()
        expect(m.pending).toBe(0)
        expect(actions).toEqual(['record', 'undo', 'redo'])
    })

    it('settled() is resolved when a listener sees pending go back to 0', async() => {
        const m = manager()
        let atZero: Promise<void> | undefined
        m.addChangeListener(e => { if (e.action === 'pending' && m.pending === 0) atZero = m.settled() })
        m.record({redo: async() => undefined, undo: async() => { await later() }})
        m.undo()
        await m.settled()
        expect(atZero).toBeDefined()
        let resolved = false
        void atZero!.then(() => { resolved = true })
        await Promise.resolve()
        expect(resolved).toBe(true)
    })

    it('a listener told of a new pending command waits for it in settled(), and its own undo runs after it', async() => {
        const m = manager()
        const state = {x: 2}
        const order: string[] = []
        m.record({redo: () => undefined, undo: () => { order.push('undo a'); state.x = 0 }})
        m.record({redo: () => undefined, undo: async() => { await later(); order.push('undo b'); state.x = 1 }})
        let seen: number | undefined
        let undone = false
        m.addChangeListener(e => {
            if (e.action !== 'pending' || m.pending !== 1 || undone) return
            undone = true
            void m.settled().then(() => { seen = state.x })
            m.undo() // undo a: after b
        })
        m.undo()
        await m.settled()
        expect(order).toEqual(['undo b', 'undo a'])
        expect(seen).not.toBe(2)
    })

    it('a command started from inside a running one waits for it; settled() waits for both', async() => {
        const m = manager()
        const order: string[] = []
        const finish: Record<string, () => void> = {}
        const step = (name: string, inside?: () => void) => () => {
            order.push('start ' + name)
            inside?.()
            return new Promise<void>(r => { finish[name] = () => { order.push('end ' + name); r() } })
        }
        m.record({redo: () => undefined, undo: step('a')})
        m.record({redo: () => undefined, undo: step('b', () => m.undo())}) // its undo undoes again, synchronously
        m.undo()
        expect(order).toEqual(['start b']) // a waits
        expect(m.pending).toBe(2)
        let settled = false
        void m.settled().then(() => { settled = true })
        finish.b()
        await later()
        expect(order).toEqual(['start b', 'end b', 'start a'])
        expect(settled).toBe(false)
        expect(m.pending).toBe(1)
        finish.a()
        await m.settled()
        expect(m.pending).toBe(0)
        await Promise.resolve()
        expect(settled).toBe(true)
    })

    it('settled() called from inside a command that turns out async waits for it', async() => {
        const m = manager()
        let finish!: () => void
        let fromInside: Promise<void> | undefined
        m.record({redo: () => undefined, undo: () => {
            fromInside = m.settled() // an app's listener, while the command starts
            return new Promise<void>(r => { finish = r })
        }})
        m.undo()
        let resolved = false
        void fromInside!.then(() => { resolved = true })
        await later()
        expect(resolved).toBe(false)
        expect(m.pending).toBe(1)
        finish()
        await m.settled()
        await Promise.resolve()
        expect(resolved).toBe(true)
        expect(m.pending).toBe(0)
    })

    it('a sync command that undoes again from inside runs the inner one right after it', async() => {
        const m = manager()
        const order: string[] = []
        m.record({redo: () => undefined, undo: () => { order.push('a') }})
        m.record({redo: () => undefined, undo: () => { m.undo(); order.push('b') }})
        m.undo()
        expect(order).toEqual(['b'])
        await m.settled()
        expect(order).toEqual(['b', 'a'])
        expect(m.pending).toBe(0)
        // and the next undo with nothing running is sync again
        m.record({redo: () => undefined, undo: () => { order.push('c') }})
        m.undo()
        expect(order).toEqual(['b', 'a', 'c'])
    })

    it('execute(): a command whose preset (or redo) throws at once is not kept', () => {
        const m = manager()
        m.execute({redo: () => undefined, undo: () => undefined})
        m.presets.bad = () => { throw new Error('bad input') }
        const actions: string[] = []
        m.addChangeListener(e => actions.push(e.action))
        expect(() => m.execute({type: 'bad'})).toThrow('bad input')
        expect(() => m.execute({redo: () => { throw new Error('no') }, undo: () => undefined})).toThrow('no')
        expect([m.getSize(), m.sp]).toEqual([1, 0])
        expect(actions).toEqual([])
    })

    it('reset() ends a command that never finishes: the next undo runs, and what waited behind it never does', async() => {
        const m = manager()
        let stale = false
        m.record({redo: () => undefined, undo: () => { stale = true }})
        m.record({redo: () => undefined, undo: () => new Promise<void>(() => undefined)}) // never settles
        m.undo()
        m.undo() // waits behind it
        expect(m.pending).toBe(2)
        const counts: number[] = []
        m.addChangeListener(e => { if (e.action === 'pending') counts.push(m.pending) })
        m.reset()
        expect(m.pending).toBe(0)
        expect(counts).toEqual([0])
        await expect(m.settled()).resolves.toBeUndefined()
        let ran = false
        m.record({redo: () => undefined, undo: () => { ran = true }})
        m.undo()
        expect(ran).toBe(true) // at once, not behind the stuck one
        await later()
        expect(stale).toBe(false)
        expect(m.pending).toBe(0)
    })

    it('reset() during an async command: its end does not change the new queue\'s count', async() => {
        const m = manager()
        let finish!: () => void
        m.record({redo: () => undefined, undo: () => new Promise<void>(r => { finish = r })})
        m.undo()
        m.reset()
        m.record({redo: () => undefined, undo: () => later(20)})
        m.undo()
        expect(m.pending).toBe(1)
        finish()
        await later(5)
        expect(m.pending).toBe(1) // still the new one
        await m.settled()
        expect(m.pending).toBe(0)
    })

    it('a command that resets the manager and returns a promise is not counted', async() => {
        const m = manager()
        m.execute({redo: () => { m.reset(); return later() }, undo: () => undefined})
        expect(m.pending).toBe(0)
        await later(10)
        expect(m.pending).toBe(0)
        expect(m.getSize()).toBe(0)
        let ran = false
        m.record({redo: () => undefined, undo: () => { ran = true }})
        m.undo()
        expect(ran).toBe(true)
    })

    it('a command that resets the manager and then fails is logged, not an unhandled rejection', async() => {
        const m = manager()
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        m.execute({redo: () => { m.reset(); return Promise.reject(new Error('failed')) }, undo: () => undefined})
        await later()
        expect(error).toHaveBeenCalledWith('JSUndoManager: a command failed', expect.any(Error))
        expect(m.pending).toBe(0)
        error.mockRestore()
    })

    it('execute(): a command that executes another from inside and then throws keeps the inner step undoable', async() => {
        const m = manager()
        const state = {x: 0}
        const child = {redo: () => { state.x = 1 }, undo: () => { state.x = 0 }}
        expect(() => m.execute({redo: () => { m.execute(child); throw new Error('outer') }, undo: () => undefined})).toThrow('outer')
        await m.settled()
        expect(state.x).toBe(1) // the child ran, after the outer one
        expect([m.getSize(), m.sp, m.canUndo(), m.canRedo()]).toEqual([1, 0, true, false])
        m.undo()
        expect(state.x).toBe(0)
    })

    it('execute(): a rolled back step that the listeners saw is removed with a \'remove\' event', () => {
        const m = manager()
        const seen: [string, number][] = []
        m.addChangeListener(e => seen.push([e.action, m.getSize()]))
        const child = {redo: () => undefined, undo: () => undefined}
        const outer = {redo: () => { m.record(child); throw new Error('outer') }, undo: () => undefined}
        expect(() => m.execute(outer)).toThrow('outer')
        expect(seen).toEqual([['record', 2], ['remove', 1]])
        expect(m.stack).toEqual([child])
    })

    it('execute(): a command that resets the manager and then throws leaves the new history alone', () => {
        const m = manager()
        const cmd = {redo: () => { m.reset(); m.record(cmd); throw new Error('failed') }, undo: () => undefined}
        expect(() => m.execute(cmd)).toThrow('failed')
        expect([m.getSize(), m.sp]).toEqual([1, 0])
    })

    it('execute(): a command that throws at once keeps the redo history', () => {
        const m = manager()
        const a = {redo: () => undefined, undo: () => undefined}
        const b = {redo: () => undefined, undo: () => undefined}
        m.execute(a)
        m.execute(b)
        m.undo()
        expect(() => m.execute({redo: () => { throw new Error('no') }, undo: () => undefined})).toThrow('no')
        expect(m.stack).toEqual([a, b])
        expect([m.sp, m.canRedo()]).toEqual([0, true])
    })

    it('execute(): a command that throws at once at the limit keeps the oldest step', () => {
        const m = manager()
        m.setLimit(2)
        const a = {redo: () => undefined, undo: () => undefined}
        const b = {redo: () => undefined, undo: () => undefined}
        m.execute(a)
        m.execute(b)
        expect(() => m.execute({redo: () => { throw new Error('no') }, undo: () => undefined})).toThrow('no')
        expect(m.stack).toEqual([a, b])
        expect(m.sp).toBe(1)
    })

    it('execute(): a sync command that resets the manager sends no pending and no record', () => {
        const m = manager()
        const actions: string[] = []
        m.addChangeListener(e => actions.push(e.action))
        m.execute({redo: () => { m.reset() }, undo: () => undefined})
        expect(actions).toEqual(['reset'])
        expect([m.getSize(), m.pending]).toEqual([0, 0])
    })

    it('execute(): a command that undoes itself and then throws: the undo queued for it does not run', async() => {
        const m = manager()
        let undone = 0
        const c = {redo: () => { m.undo(); throw new Error('e') }, undo: () => { undone++ }}
        expect(() => m.execute(c)).toThrow('e')
        await m.settled()
        expect([m.getSize(), undone]).toEqual([0, 0])
    })

    it('execute(): a command removed after a failure and executed again undoes normally', async() => {
        const m = manager()
        let fail = true
        let undone = 0
        const c = {redo: () => { if (fail) { m.record({redo: () => undefined, undo: () => undefined}); throw new Error('e') } }, undo: () => { undone++ }}
        expect(() => m.execute(c)).toThrow('e')
        fail = false
        m.execute(c)
        m.undo()
        await m.settled()
        expect(undone).toBe(1)
    })

    it('execute(): a failed run of a command does not stop the undo of its earlier run', async() => {
        const m = manager()
        let fail = false
        let undone = 0
        const c = {redo: () => { if (fail) { m.record({redo: () => undefined, undo: () => undefined}); throw new Error('e') } }, undo: () => { undone++ }}
        m.execute(c)
        fail = true
        expect(() => m.execute(c)).toThrow('e')
        m.undo() // the child
        m.undo() // the first, successful run of c
        await m.settled()
        expect(undone).toBe(1)
    })

    it('reset() resolves a settled() taken before it, while a command never finishes', async() => {
        const m = manager()
        m.record({redo: () => undefined, undo: () => new Promise<void>(() => undefined)}) // never settles
        m.undo()
        let done = false
        void m.settled().then(() => { done = true })
        m.reset()
        await later()
        expect(done).toBe(true)
    })

    it('a failed command leaves pending', async() => {
        const m = manager()
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        m.record({redo: () => undefined, undo: async() => { await later(); throw new Error('boom') }})
        m.undo()
        expect(m.pending).toBe(1)
        await m.settled()
        expect(m.pending).toBe(0)
        error.mockRestore()
    })
})
