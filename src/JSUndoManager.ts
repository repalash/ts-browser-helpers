/**
 * JSUndoManagerOptions interface that defines the options for the JSUndoManager class.
 *
 * @category Undo
 */
export interface JSUndoManagerOptions{
    /**
     * Maximum commands stack size.
     */
    limit: number;
    /**
     * Whether to emit execution status in console.
     */
    debug: boolean;
    /**
     * Whether to bind "undo" and "redo" commands to "Ctrl+Z", "Ctrl+Y" & "Ctrl+Shift+Z" hot keys in the DOM
     */
    bindHotKeys: boolean;
    /**
     * Root element for hot keys binding.
     */
    hotKeyRoot?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
    // useTransactions: boolean;
}

/**
 * Simple command interface for JSUndoManager with explicit actions
 *
 * This is used for commands that are executed immediately and have no type field.
 *
 * @category Undo
 */
export type JSUndoManagerCommand1 = {
    redo: Function;
    undo: Function;
    /** What the step is called in an undo history, e.g. `Move`, `Extrude`. Optional. */
    label?: string;
}
/**
 * Command interface for JSUndoManager with a type field.
 *
 * This is used for commands that can be preset or predefined, allowing for easier management of commands.
 *
 * @category Undo
 */
export type JSUndoManagerCommand2 = {
    type: string,
    /** What the step is called in an undo history. Optional; a preset may also supply one. */
    label?: string,
    // [key: string]: any
}

/**
 * Combined command type for JSUndoManager that can be either a simple command or a preset command.
 *
 * @category Undo
 */
export type JSUndoManagerCommand = JSUndoManagerCommand1 | JSUndoManagerCommand2

/** The input types that take no text: a focused one does not stop the hot keys ({@link JSUndoManager.shouldHandleKeyEvent}) */
const NO_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color', 'file', 'hidden'])

/** The browser runs on a Mac, an iPhone or an iPad: the hot keys use Cmd */
function isMacPlatform() {
    if (typeof navigator === 'undefined') return false
    return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || '')
}

/**
 * What changed in a {@link JSUndoManager}, passed to listeners added with
 * {@link JSUndoManager.addChangeListener}.
 *
 * @category Undo
 */
export interface JSUndoManagerChangeEvent {
    /**
     * What happened to the stack. `'pending'`: the count of commands still running or waiting
     * ({@link JSUndoManager.pending}) changed; only async commands change it. `'remove'`: a step that `execute` recorded
     * was taken off again because its command threw, after the listeners had seen it (the command recorded or executed
     * another step from inside before it threw).
     */
    action: 'record' | 'undo' | 'redo' | 'replace' | 'reset' | 'limit' | 'enabled' | 'pending' | 'remove'
    manager: JSUndoManager
    /** The command recorded, undone, redone, put in by `replaceLast` or removed, when there is one. */
    command?: JSUndoManagerCommand
}

/**
 * Simple JavaScript undo/redo command manager supporting transactions with no dependencies.
 *
 * Fork Of JavaScript Undo Manager 1.0.0, by Alexey Grinko, licensed under MIT License.
 *
 * Changes -
 * 1. Added presets commands
 * 2. Port to TypeScript
 * 3. Remove transactions, see {@link SetValueUndoCommand} for a replacement
 * @class JSUndoManager
 * @category Undo
 */
export class JSUndoManager {
    limit: number;
    options: JSUndoManagerOptions = {
        limit: 500,             // maximum commands stack size
        debug: false,           // whether to emit execution status in console
        bindHotKeys: false,     // whether to bind "undo" and "redo" commands to "Ctrl+Z", "Ctrl+Y" & "Ctrl+Shift+Z" hot keys
        // useTransactions: true   // whether to initialize transactions manager
    }
    private _enabled = true;

    /** When false, nothing is recorded, undone or redone. */
    get enabled(): boolean {
        return this._enabled
    }

    set enabled(value: boolean) {
        if (value === this._enabled) return
        this._enabled = value
        this._changed('enabled')
    }

    stack: JSUndoManagerCommand[];
    sp: number;
    // transaction: TransactionManager;
    /**
     * Presets for commands, allows to define command types and their handlers.
     * A preset maps from a JSUndoManagerCommand2 to a JSUndoManagerCommand1.
     *
     * To add a preset, simply set it on this object, or using `Object.assign`.
     *
     * @type {Record<string, (c: JSUndoManagerCommand2)=>JSUndoManagerCommand1>}
     */
    presets: Record<string, (c: JSUndoManagerCommand2)=>JSUndoManagerCommand1> = {}

    private _changeListeners = new Set<(e: JSUndoManagerChangeEvent) => void>()

    // the command that undo, redo or execute started and that has not finished: an async one (it returned a promise)
    private _pending?: Promise<void>

    /**
     * Resolves when the commands that {@link undo}, {@link redo} and {@link execute} started have finished. A command
     * may be async (its `undo` or `redo` returns a promise, like a change that waits for the next frame): the next one
     * starts after it, in order, and a caller that needs the result waits here. Resolves at once when none is running.
     *
     * A command returns a promise only when its work finishes later: a promise, even one already resolved, makes the
     * next command wait for it, at least until the microtask queue runs. A command that is done when it returns
     * returns nothing, and a second undo in the same tick then runs at once, as before.
     */
    settled(): Promise<void> {
        if (!this._pending) return Promise.resolve()
        // reset() resolves it too: a command that never finishes does not hold a caller that waited before the reset
        if (!this._resetSignal) {
            let resolve!: () => void
            this._resetSignal = {promise: new Promise<void>(r => { resolve = r }), resolve}
        }
        return Promise.race([this._pending, this._resetSignal.promise])
    }

    private _resetSignal?: {promise: Promise<void>, resolve: () => void}

    // the queue is empty: nothing is running or waiting
    private _idle() {
        this._pending = undefined
        this._resetSignal = undefined
    }

    private _pendingCount = 0

    /**
     * How many commands that {@link undo}, {@link redo} and {@link execute} started have not finished: the async one
     * running and the ones waiting after it. A command that is done when it returns never counts, so this stays 0 for
     * sync commands started from outside a command; one started from inside a running command waits after it, and
     * counts until it has run. The change listeners get the `'pending'` action each time it changes: a UI shows that the app is
     * still busy (like "Undoing…") while it is above 0, and {@link settled} resolves when it is back to 0.
     */
    get pending(): number {
        return this._pendingCount
    }

    // the listeners are told after the command is in the queue: settled() then waits for it, and an undo they start
    // runs after it
    // the queue's generation: reset() starts a new one, and what the old one still has running or waiting no longer
    // counts, holds the queue or runs
    private _queueGen = 0

    private _addPending(n: number) {
        this._pendingCount += n
        this._changed('pending')
    }

    /**
     * Runs a command's undo or redo: at once when no command is running (a sync command takes effect before undo()
     * returns, as always), else after the running one, so async commands never overlap (two quick undos of async
     * steps run one after the other, each from the value the one before left)
     */
    private _run(fn: () => unknown) {
        const gen = this._queueGen
        if (this._pending) {
            // waiting after the running one: it counts from now, even if it turns out to be sync. After a reset it does
            // not run: it belongs to the stack that is gone
            this._track(this._pending.then(() => gen === this._queueGen ? fn() : undefined))
            this._addPending(1)
            return
        }
        // the queue is held while the command runs: a command started from inside it (an app's listener that undoes
        // again) waits until this one has finished, instead of running beside it
        let release!: () => void
        const reserved = new Promise<void>(r => { release = r })
        this._pending = reserved
        let r: unknown
        try {
            r = fn()
        } catch (e) {
            if (this._pending === reserved) this._idle()
            release()
            throw e
        }
        const isAsync = !!r && typeof (r as Promise<unknown>).then === 'function'
        if (gen !== this._queueGen) {
            // the command reset the manager: it belongs to the stack that is gone, and the new queue does not count it.
            // A failure is still logged, as for any command
            release()
            if (isAsync) void (r as Promise<unknown>).then(undefined, e => { console.error('JSUndoManager: a command failed', e) })
            return
        }
        if (!isAsync) {
            // with none started inside, the queue is empty again when a sync command returns, as before
            if (this._pending === reserved) this._idle()
            release()
            return
        }
        // `reserved` stays the queue (and what settled() gave out while the command started) until it is done; the
        // commands started inside wait for it
        this._addPending(1)
        void (r as Promise<unknown>)
            .then(undefined, e => { console.error('JSUndoManager: a command failed', e) })
            .then(() => {
                release()
                if (gen !== this._queueGen) return
                if (this._pending === reserved) this._idle()
                this._addPending(-1)
            })
    }

    private _track(p: Promise<unknown>) {
        // a command that fails does not stop the ones after it
        const done: Promise<void> = p.then(() => undefined, e => { console.error('JSUndoManager: a command failed', e) })
        this._pending = done
        // before the next command starts (it is chained on `done` later): settled() is resolved when pending is 0
        const gen = this._queueGen
        void done.then(() => {
            if (gen !== this._queueGen) return
            if (this._pending === done) this._idle()
            this._addPending(-1)
        })
    }

    /**
     * Be told whenever the stack changes: a step recorded, undone, redone or replaced, the stack reset,
     * the limit changed, or the manager enabled/disabled. An undo history list or a menu's enabled state
     * listens here instead of polling `stack` and `sp`. A continuous edit (a slider drag, `recordUndoCommand`) replaces
     * the last step on each change, so a listener that redraws a list can wait for the next frame. A listener keeps what
     * it closes over alive: remove it (the returned function) when its UI goes; {@link dispose} removes all of them.
     * @returns a function that removes the listener
     */
    addChangeListener(listener: (e: JSUndoManagerChangeEvent) => void): () => void {
        this._changeListeners.add(listener)
        return () => this.removeChangeListener(listener)
    }

    removeChangeListener(listener: (e: JSUndoManagerChangeEvent) => void): void {
        this._changeListeners.delete(listener)
    }

    // the commands execute() is running now (sync part), each with the undos and redos of it started meanwhile: when
    // its command throws and execute() takes the step back, those are cancelled. Only those: the same command object
    // can be in the history more than once
    private _executing: {command: JSUndoManagerCommand, ops: {cancelled: boolean}[]}[] = []

    // an undo or redo of a command: cancellable by an execute() of the same command that is running now
    private _op(command: JSUndoManagerCommand) {
        const op = {cancelled: false}
        for (const run of this._executing) if (run.command === command) run.ops.push(op)
        return op
    }

    // counts the change events, so execute() knows if the listeners saw a step it takes off again
    private _changeCount = 0
    // counts the resets, so execute() leaves the new stack alone when its command reset the manager
    private _resetCount = 0

    private _changed(action: JSUndoManagerChangeEvent['action'], command?: JSUndoManagerCommand): void {
        this._changeCount++
        // none yet during construction; none at all: no event object and no copy of the set (a slider drag replaces often)
        if (!this._changeListeners?.size) return
        for (const listener of [...this._changeListeners]) {
            try {
                listener({action, manager: this, command})
            } catch (e) {
                console.error('JSUndoManager: a change listener threw', e)
            }
        }
    }

    /**
     * The label of a command: its own `label`, or for a preset command the label of what the preset
     * makes of it. For a preset command without its own `label` this runs the preset on each call, so a history list of
     * many steps can keep the labels, or give the commands a `label`.
     */
    labelOf(command: JSUndoManagerCommand | null | undefined): string | undefined {
        if (!command) return undefined
        if (command.label !== undefined) return command.label
        if ((command as JSUndoManagerCommand2).type) {
            const p = this.presets[(command as JSUndoManagerCommand2).type]
            return typeof p === 'function' ? p(command as JSUndoManagerCommand2).label : undefined
        }
        return undefined
    }

    constructor(options: JSUndoManagerOptions) {
        // the defaults stay for an option that is not given (limit 500)
        Object.assign(this.options, options);

        this.limit = this.options.limit;
        this.reset();

        // if (options.useTransactions) {
        //     this.transaction = new TransactionManager(this);
        // }
        if (options.bindHotKeys) {
            this.bindHotKeys();
        }

        this.log(`Initialized with stack limit of ${this.limit} commands`);
    }

    private _hotKeyRoot?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

    /** Whether the Ctrl/Cmd+Z, Ctrl+Y and Ctrl/Cmd+Shift+Z listener is bound (see {@link bindHotKeys}). */
    get hotKeysBound(): boolean {
        return !!this._hotKeyRoot
    }

    /**
     * Bind 'undo' and 'redo' to the hot keys, on `options.hotKeyRoot` (default `document`): Cmd+Z and Cmd+Shift+Z on a
     * Mac, Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y elsewhere. The keys follow the letter printed on the key (on a QWERTZ
     * keyboard, Ctrl + the key labelled Z undoes), and its place when it types no Latin letter (Cyrillic, Greek). A key
     * with Alt (AltGr on Windows types letters) or the other modifier is left alone. Calling it again does nothing. Keys
     * typed in a text field or an editable element are left to it ({@link shouldHandleKeyEvent}). An app that handles
     * the keys itself calls {@link unbindHotKeys} (at any time) and calls {@link undo} / {@link redo}.
     * @returns {JSUndoManager}
     */
    bindHotKeys() {
        if (this._hotKeyRoot) return this
        const elem = this.options.hotKeyRoot ?? (typeof document !== 'undefined' ? document : undefined)
        if (!elem) return this
        this.log("Bound 'undo' and 'redo' actions to 'Ctrl/Cmd+Z', 'Ctrl+Y' & 'Ctrl/Cmd+Shift+Z' hot keys");
        elem.addEventListener("keydown", this._keyDown as EventListener);
        this._hotKeyRoot = elem
        return this;
    }

    /** Removes the hot key listener of {@link bindHotKeys}; the stack is kept. */
    unbindHotKeys() {
        this._hotKeyRoot?.removeEventListener("keydown", this._keyDown as EventListener);
        this._hotKeyRoot = undefined
        return this
    }

    /**
     * Whether the hot keys act on this key event. Default: not when it comes from a text field (an input that takes
     * text, a textarea, a select) or an editable element, which keep their own undo (also inside an open shadow root,
     * through composedPath), or when it was already handled (`defaultPrevented`). A focused checkbox, radio button,
     * range, color input or button does not stop the keys. Override to change it. With nothing to undo or redo the key
     * is not taken either.
     */
    shouldHandleKeyEvent(e: KeyboardEvent): boolean {
        if (e.defaultPrevented) return false
        // the original target: inside an (open) shadow root, e.target is the shadow host (a math field's input)
        const t = (e.composedPath?.()[0] ?? e.target) as (HTMLElement & {isContentEditable?: boolean, type?: string}) | null
        if (!t || typeof t !== 'object') return true
        if (t.isContentEditable) return false
        const tag = t.tagName ?? ''
        if (tag === 'INPUT') return NO_TEXT_INPUTS.has((t.type ?? 'text').toLowerCase())
        return tag !== 'TEXTAREA' && tag !== 'SELECT'
    }

    /**
     * Removes the hot key listener and clears the stack. The change listeners get the `reset`, then they are removed
     * too, so a disposed manager keeps no listener (and no UI that it closes over) alive.
     */
    dispose() {
        this.unbindHotKeys()
        this.reset()
        this._changeListeners.clear()
        return this
    }

    private _keyDown = (e: KeyboardEvent) => {
        if(!this.enabled) return
        // Cmd on a Mac, Ctrl elsewhere; the other one, or Alt (AltGr on Windows is Ctrl+Alt and types letters): not a hot key
        const mac = isMacPlatform()
        if (!(mac ? e.metaKey : e.ctrlKey) || (mac ? e.ctrlKey : e.metaKey) || e.altKey) return
        // the letter on the key; its place when it types no Latin letter (Cyrillic, Greek)
        const key = (e.key ?? '').toLowerCase()
        const letter = /^[a-z]$/.test(key) ? key : /^Key[A-Z]$/.test(e.code ?? '') ? e.code.slice(3).toLowerCase() : ''
        const undo = letter === 'z' && !e.shiftKey
        const redo = letter === 'z' && e.shiftKey || !mac && letter === 'y' && !e.shiftKey
        if (!(undo || redo) || !this.shouldHandleKeyEvent(e)) return
        // nothing to undo or redo: the key is left to the page (the browser's own undo)
        if (undo ? !this.canUndo() : !this.canRedo()) return
        e.preventDefault() // the browser's own undo (of the last typed text) must not run too
        if (undo) this.undo()
        else this.redo()
    }

    /**
     * Remember executed command containing "redo" and "undo" functions
     * @param {Object|Function} command - either an object with "redo" and "undo" functions
     * @returns {JSUndoManager}
     */
    record(command: JSUndoManagerCommand): this {
        if(!this.enabled) return this
        this._record(command);
        return this;
    }

    replaceLast(command: JSUndoManagerCommand) {
        const last = this.peek()
        if(!last) return

        this.log('replace', last, 'with', command)

        this.stack[this.sp] = command
        this._changed('replace', command)

        return this
    }

    /**
     * Execute function and record it with its opposite "undo" function.
     *
     * A command that throws at once (its preset, or its `redo`) is not recorded, and the error is rethrown. One that
     * waits behind an async command runs later: when it throws then, the error is only logged and its step stays on
     * the stack, so undoing it runs its `undo` for a `redo` that did not finish.
     * @param {Object|Function} command - either an object with "redo" and "undo" functions
     * @param {Function} [undo] - "undo" function, used if the first argument is also a function
     * @returns {JSUndoManager}
     */
    execute(command: JSUndoManagerCommand) {
        if(!this.enabled) return

        // a preset that does not exist throws here, before anything is recorded; the preset itself is resolved when
        // the command runs (after a command still running), so it sees the state the commands before it left
        const type = (command as JSUndoManagerCommand2).type
        if (type && typeof this.presets[type] !== 'function') this._rc(command)

        // Record the command itself. This used to be `this.record.apply(this, command1)`, which passed the
        // command object as the argument list, so `record` received `undefined` and pushed it onto the stack.
        // The listeners are told after the command ran, as for undo and redo.
        // Recording drops the redo history and, at the limit, the oldest step: kept, to be put back if the command throws
        const stack = this.stack.slice()
        const sp = this.sp
        this._record(command, false);

        this.log("Executing function...");
        const at = this.sp
        const changes = this._changeCount
        const resets = this._resetCount
        const run = {command, ops: [] as {cancelled: boolean}[]}
        this._executing.push(run)
        try {
            this._run(() => {
                const command1 = this._rc(command)
                return command1.redo.apply(command1)
            });
        } catch (e) {
            // the command reset the manager: the step went with the old stack, and what is there now is not its to remove
            if (this._resetCount !== resets) throw e
            // it threw at once (its preset, or its redo): the step is not kept, as nothing was done. Steps recorded
            // after it (a command it executed from inside) stay, and so does where the pointer is among them
            if (this._changeCount === changes) {
                // the listeners saw nothing while it ran: the stack is put back as it was, its redo history too
                this.stack = stack
                this.sp = sp
                throw e
            }
            const i = this.stack[at] === command ? at : this.stack.lastIndexOf(command)
            if (i >= 0) {
                // an undo or redo of it queued while it ran (it undid itself from inside) does not run
                for (const op of run.ops) op.cancelled = true
                this.stack.splice(i, 1)
                if (this.sp >= i) this.sp--
                // the listeners saw the stack with it (a step recorded from inside): tell them it is gone
                this._changed('remove', command)
            }
            throw e
        } finally {
            this._executing.splice(this._executing.lastIndexOf(run), 1)
        }
        // the command reset the manager: its step went with the old stack
        if (this._resetCount === resets) this._changed('record', command);

        return this;
    }

    _rc(command: JSUndoManagerCommand1 | JSUndoManagerCommand2) {
        if ((command as JSUndoManagerCommand2).type) {
            const p = this.presets[(command as JSUndoManagerCommand2).type]
            if (typeof p === 'function') {
                return p((command as JSUndoManagerCommand2))
            } else {
                console.error(command, p, this.presets)
                throw new Error(`Preset command not found`)
            }
        } else
            return command as JSUndoManagerCommand1
    }

    _record(command: JSUndoManagerCommand, notify = true) {
        if(!this.enabled) return
        // if (this.transaction.isInProgress())
        //     return this.transaction._record(command);

        this.log("Recording command", command);

        this._rebase();

        this.stack.push(command);
        this.sp++;

        this._keepLimit();
        if (notify) this._changed('record', command);
    }

    //forget "future" commands if stack pointer is not at the end
    _rebase() {
        if (this.canRedo())
            this.stack.length = this.sp + 1;
    }

    //sustain limited size of stack; cut extra commands starting with the latest ones
    _keepLimit() {
        if (this.stack.length <= this.limit)
            return;

        let exceedsBy = this.stack.length - this.limit;

        this.log("Stack size reached its limit: ${this.limit} commands. Cutting off most old commands...");

        if (exceedsBy === 1)
            this.stack.shift(); //this is the most common case, so using "shift" will increase performance a bit
        else
            this.stack.splice(0, exceedsBy);

        this.sp -= exceedsBy; //normalize stack pointer for the new stack length
    }

    /**
     * Undo previous command if possible. The stack pointer moves at once; the command runs at once, or after a command
     * still running (an async one), and {@link settled} resolves when it has finished. A command that throws: when it
     * runs at once, undo() throws; when it waits after an async one, the error is logged (console.error).
     * @returns {JSUndoManager}
     */
    undo() {
        if (!this.canUndo())
            return this;

        let command = this.stack[this.sp];

        this.log("undo");

        this.sp--;

        // the preset is resolved when the command runs: after the one running now, for an async one
        // skipped when execute() took the command back while this waited (it failed after undoing itself from inside)
        const op = this._op(command)
        this._run(() => op.cancelled ? undefined : this._rc(command).undo());
        this._changed('undo', command);

        return this;
    }

    /**
     * Check whether undoing previous command is possible
     * @returns {boolean}
     */
    canUndo() {
        return this.sp >= 0 && this.enabled;
    }

    /**
     * Get the last command that was done
     */
    peek() {
        return this.canUndo() ? this.stack[this.sp] : null
    }

    /**
     * Redo the command which was previously undone. As {@link undo}: it runs after a command still running.
     * @returns {JSUndoManager}
     */
    redo() {
        if (!this.canRedo())
            return this;

        let command = this.stack[this.sp + 1]; //execute next command after stack pointer

        this.log("redo");

        this.sp++;

        const op = this._op(command)
        this._run(() => op.cancelled ? undefined : this._rc(command).redo());
        this._changed('redo', command);

        return this;
    }

    /**
     * Check whether redoing command is possible
     * @returns {boolean}
     */
    canRedo() {
        return this.sp < this.stack.length - 1 && this.enabled; //if stack pointer is not at the end
    }

    /**
     * Gets the last command that was undone
     */
    peekForward() {
        return this.canRedo() ? this.stack[this.sp + 1] : null
    }

    /**
     * Change stack size limit initially defined in the constructor options
     * @param {number} limit
     */
    setLimit(limit: number) {
        let redoable = this.stack.length - this.sp - 1;

        if (limit < 1 || !(typeof limit === "number"))
            throw new TypeError(`JSUndoManager.setLimit(): unexpected argument limit=${limit}. Should be a positive number`);

        if (limit < redoable) {
            console.warn(`JSUndoManager.setLimit(): cannot set stack limit (${limit}) less than the number of 'redoable' commands (${redoable})`);
        } else if (Math.floor(limit) !== this.limit) {
            this.limit = Math.floor(limit);
            this._keepLimit();
            this._changed('limit');
        }

        return this;
    }

    /**
     * Reset all commands from memory
     */
    reset() {
        this.log("reset");
        this._resetCount++
        this.stack = [];
        this.sp = -1;
        // a command that never finishes would hold the queue for good: the queue starts again, and what it still had
        // waiting does not run (settled() resolves at once, pending is 0)
        if (this._pending || this._pendingCount) {
            this._queueGen++
            this._resetSignal?.resolve()
            this._idle()
            // a sync command holds the queue while it runs, but never counts: pending changes only if it was above 0
            if (this._pendingCount) {
                this._pendingCount = 0
                this._changed('pending')
            }
        }
        this._changed('reset');
        return this;
    }

    /**
     * Check whether the commands stack is empty
     * @returns {boolean}
     */
    isEmpty() {
        return !this.stack.length;
    }

    /**
     * Check whether the commands stack size reaches its limit
     * @returns {boolean}
     */
    isFull() {
        return this.stack.length === this.limit;
    }

    /**
     * Get number of commands in memory stack
     * @returns {Number}
     */
    getSize() {
        return this.stack.length;
    }

    log(msg: string, ...args: any[]) {
        if (this.options.debug)
            console.log(`Command Manager: ${msg}`, ...args);
    }
}

// /**
//  * Transaction manager helper.
//  * Allows working with transactions from JSUndoManager. Requires its instance as a constructor's parameter.
//  * @class TransactionManager
//  */
// class TransactionManager {
//     static _execForward(sequence) {
//         for (let i = 0; i < sequence.length; i++)
//             sequence[i].redo();
//     }
//
//     static _execBack(sequence) {
//         for (let i = sequence.length - 1; i >= 0; i--)
//             sequence[i].undo();
//     }
//
//     constructor(tracker) {
//         this.tracker = tracker;
//         this._reset();
//
//         tracker.log("TransactionManager is initialized");
//     }
//
//     begin() {
//         this.state = TransactionManager.IN_PROGRESS;
//         this.tracker.log("Begin transaction");
//     }
//
//     end() {
//         let seq = this.sequence;
//
//         this._reset();
//
//         if (seq.length > 0) {
//             this.tracker.record({
//                 redo: TransactionManager._execForward.bind(null, seq),
//                 undo: TransactionManager._execBack.bind(null, seq)
//             });
//         }
//
//         this.tracker.log("End transaction");
//     }
//
//     cancel() {
//         TransactionManager._execBack(this.sequence);
//         this._reset();
//
//         this.tracker.log("Cancel transaction");
//     }
//
//     isInProgress() {
//         return this.state === TransactionManager.IN_PROGRESS;
//     }
//
//     isPending() {
//         return this.state === TransactionManager.PENDING;
//     }
//
//     _record(command) {
//         this.sequence.push(command);
//         this.tracker.log("Recording command in transaction...", command);
//     }
//
//     _reset() {
//         this.state = TransactionManager.PENDING;
//         this.sequence = [];
//     }
// }
//
// TransactionManager.PENDING = 0;
// TransactionManager.IN_PROGRESS = 1;
//
