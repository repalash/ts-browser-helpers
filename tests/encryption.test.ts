import {describe, expect, it} from 'vitest'
import {aesGcmDecrypt, aesGcmEncrypt} from '../src/encryption'

describe('aesGcmEncrypt', () => {
    it('writes iv and ciphertext of a Uint8Array, which aesGcmDecrypt reads back', async() => {
        const data = new Uint8Array(1000).map((_, i) => i % 251)
        const out = await aesGcmEncrypt(data, 'pw')
        expect(out).toBeInstanceOf(Uint8Array)
        expect(out.length).toBe(12 + data.length + 16) // iv, ciphertext, GCM tag
        expect(await aesGcmDecrypt(out, 'pw')).toEqual(data)
    })

    it('puts a prefix before the iv, as a string or as bytes', async() => {
        const data = new Uint8Array([1, 2, 3])
        for (const prefix of ['ab', new Uint8Array([97, 98])]) {
            const out = await aesGcmEncrypt(data, 'pw', prefix)
            expect(Array.from(out.subarray(0, 2))).toEqual([97, 98])
            expect(await aesGcmDecrypt(out.subarray(2), 'pw')).toEqual(data)
        }
    })

    it('encrypts a string to a string', async() => {
        const out = await aesGcmEncrypt('my secret text', 'pw', 'x:')
        expect(typeof out).toBe('string')
        expect(out.startsWith('x:')).toBe(true)
        expect(await aesGcmDecrypt(out.slice(2), 'pw')).toBe('my secret text')
    })

    it('encrypts more than 128 MiB', async() => {
        const data = new Uint8Array(200 * 1024 * 1024)
        data[data.length - 1] = 7
        const out = await aesGcmEncrypt(data, 'pw')
        expect(out.length).toBe(12 + data.length + 16)
        const back = await aesGcmDecrypt(out, 'pw')
        expect(back.length).toBe(data.length)
        expect(back[back.length - 1]).toBe(7)
    }, 60000)
})
