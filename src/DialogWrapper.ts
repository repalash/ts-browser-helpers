export interface IDialogChooseOption {
    id: string
    text: string
    primary?: boolean
}

/**
 * The kind of a toast ({@link IDialogWrapper.toast}): a message, a warning or an error
 */
export type DialogToastKind = 'info' | 'warn' | 'error'

/**
 * A button in a toast ({@link IDialogToastOptions.action}), like "Report" or "Retry"
 */
export interface IDialogToastAction {
    label: string
    /** Called on a click of the button; the toast then closes */
    onClick: () => void
}

export interface IDialogToastOptions {
    /** A message (default), a warning or an error */
    kind?: DialogToastKind
    /**
     * How long the toast stays, in ms. `0` keeps it until a click. Default: 4000, an error 8000; with an `action` 8000, an
     * error 10000. htmlDialogWrapper pauses it while the pointer is on the toast or it has the focus.
     */
    duration?: number
    /**
     * The element to show it in, like the container of a canvas. The toasts are placed at its top, so it must be positioned
     * (`position: relative`, `absolute` or `fixed`, not `static`). Default: the page.
     */
    container?: HTMLElement
    /** A button in the toast. A dialog wrapper without one (the browser's) leaves it out. */
    action?: IDialogToastAction
    /**
     * Who shows the toast, like a threepipe plugin's type (`'CanvasRecorder'`), and the error it is about, if any. Not shown: an app that wraps
     * `toast` reads them to change the message of one source or one error, add an action, or show nothing.
     */
    source?: string
    error?: unknown
}

/**
 * A toast that is shown ({@link IDialogWrapper.toast}): close it when what it tells is over, like "Undoing…" once the
 * undo is done. A toast with `duration: 0` stays until this or a click.
 */
export interface IDialogToast {
    /** Removes the toast now; nothing happens when it is already gone (its time ran out, a click, a newer toast) */
    close: () => void
    /**
     * Changes the text of the toast in place, without a new toast or its animation, like a count that goes down
     * ("Undoing… (2 more waiting)", then "(1 more waiting)"). Its time and its button stay. Nothing happens when it is
     * already gone. Optional: a wrapper whose toasts cannot change leaves it out, and a caller closes the toast and shows
     * a new one instead.
     */
    update?: (message: string) => void
}

/**
 * A simple interface for dialog wrappers that can be used to abstract away the browser's built-in dialog methods or custom implementations.
 * @category Browser
 */
export interface IDialogWrapper {
    alert: (message?: string) => Promise<void>
    prompt: (message?: string, _default?: string, cancel?: boolean) => Promise<string | null>
    confirm: (message?: string) => Promise<boolean>
    confirmSync: (message?: string) => boolean
    /**
     * Multi-button dialog. Resolves with the clicked option's `id`, or `null`
     * if the user dismisses it with Escape. The first option flagged
     * `primary: true` (or the first option, when none is flagged) is the
     * default action and is bound to Enter. Optional, so existing
     * implementations of this interface stay valid.
     */
    choose?: (message?: string, options?: IDialogChooseOption[]) => Promise<string | null>
    /**
     * A short message that goes away by itself, like "Link copied" or an error of an action. It does not wait for the
     * person and takes no focus. Optional, so existing implementations of this interface stay valid.
     * Returns the toast, to close it before its time ({@link IDialogToast}); a wrapper that shows none (the browser's,
     * or an app's that shows nothing for this one) may return nothing, so a caller writes `toast(...)?.close()`.
     */
    toast?: (message: string, options?: IDialogToastOptions) => IDialogToast | void
}

/**
 * A dialog wrapper that uses the browser's built-in `window.alert`, `window.prompt`, and `window.confirm` methods.
 * @category Browser
 */
export const windowDialogWrapper: IDialogWrapper = {
    alert: async(message?: string) => window.alert(message),
    prompt: async(message?: string, _default?: string, _?: boolean) => window.prompt(message, _default),
    confirm: async(message?: string) => window.confirm(message),
    confirmSync: (message?: string) => window.confirm(message),
    choose: async(message, options) => {
        if (!options?.length) return null
        const list = options.map((o, i) => `${i + 1}. ${o.text}`).join('\n')
        // the default answer is the primary option, as in htmlDialogWrapper (else the first one)
        const primary = Math.max(0, options.findIndex(o => o.primary))
        const ans = window.prompt(`${message ?? ''}\n\n${list}\n\nEnter number:`, String(primary + 1))
        if (ans === null) return null
        const idx = parseInt(ans.trim(), 10) - 1
        return options[idx]?.id ?? null
    },
    // the browser has no toast: the console
    toast: (message, options) => {
        const kind = options?.kind
        if (kind === 'error') console.error(message)
        else if (kind === 'warn') console.warn(message)
        else console.log(message)
    },
}
