// @vitest-environment happy-dom
import {afterEach, describe, expect, it} from 'vitest'
import {htmlDialogWrapper} from '../src/HTMLDialogWrapper'

const texts = () => Array.from(document.querySelectorAll('.dialog-toast')).map(t => t.firstElementChild?.textContent)
const action = {label: 'Retry', onClick: () => {}}

afterEach(() => {
    document.body.innerHTML = ''
})

describe('htmlDialogWrapper.toast: at most 3 toasts', () => {
    it('a new toast takes out the oldest one', () => {
        for (const m of ['a', 'b', 'c', 'd']) htmlDialogWrapper.toast(m, {duration: 0})
        expect(texts()).toEqual(['b', 'c', 'd'])
    })

    it('the oldest toast without an action goes first', () => {
        htmlDialogWrapper.toast('a1', {action, duration: 0})
        htmlDialogWrapper.toast('p1', {duration: 0})
        htmlDialogWrapper.toast('a2', {action, duration: 0})
        htmlDialogWrapper.toast('p2', {duration: 0})
        expect(texts()).toEqual(['a1', 'a2', 'p2'])
    })

    it('a new toast without an action is shown when 3 toasts with an action are open (the oldest one goes)', () => {
        for (const m of ['a1', 'a2', 'a3']) htmlDialogWrapper.toast(m, {action, duration: 0})
        htmlDialogWrapper.toast('plain', {duration: 0})
        expect(texts()).toEqual(['a2', 'a3', 'plain'])
        // an error too; the older toast without an action goes first
        htmlDialogWrapper.toast('failed', {kind: 'error', duration: 0})
        expect(texts()).toEqual(['a2', 'a3', 'failed'])
    })
})
