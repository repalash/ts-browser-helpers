import {afterEach, describe, expect, it, vi} from 'vitest'
import {setUrlQueryParam} from '../src/url'

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('setUrlQueryParam', () => {
    it('keeps the hash of the page when it replaces the URL', () => {
        const replaceState = vi.fn()
        vi.stubGlobal('window', {
            location: {href: 'https://example.com/page/?a=1#text-url', search: '?a=1', hash: '#text-url'},
            history: {replaceState},
        })
        setUrlQueryParam('color', 'teal')
        expect(replaceState).toHaveBeenCalledWith({}, '', '?a=1&color=teal#text-url')
        setUrlQueryParam('a', null)
        expect(replaceState).toHaveBeenLastCalledWith({}, '', '?#text-url')
    })
})
