import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createTestContext } from '#tests/utils/fs-utils'
import { writeFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { text } from 'node:stream/consumers'
import { join } from 'node:path'

import getHandler from '#server/api/attachment/[file].get'
import postHandler from '#server/api/attachment/index.post'

let testContext: ReturnType<typeof createTestContext>

vi.mock('#server/folder', () => {
  return {
    get uploadPath() {
      return testContext?.uploadsDir
    }
  }
})

// Stub readMultipartFormData
vi.stubGlobal('readMultipartFormData', vi.fn())

describe('server/api/attachment', () => {
  beforeEach(() => {
    testContext = createTestContext()
    vi.resetModules()

    // Create attachments dir
    mkdirSync(join(testContext.uploadsDir, 'attachments'), { recursive: true })
  })

  afterEach(() => {
    testContext.cleanup()
  })

  describe('[file].get', () => {
    it('streams an encoded attachment name without changing its contents', async () => {
      const fileName = 'test file.txt'
      writeFileSync(join(testContext.uploadsDir, 'attachments', fileName), 'hello world')
      const event = { context: { params: { file: encodeURIComponent(fileName) } } } as any

      expect(await text(await getHandler(event))).toBe('hello world')
    })

    it.each(['root', 'PDF token'])('rejects traversal with a %s', async access => {
      const verifyToken = vi.fn().mockResolvedValue(true)
      writeFileSync(join(testContext.uploadsDir, 'outside.txt'), 'private')
      if (access === 'PDF token') {
        vi.mocked(getUserSession).mockResolvedValueOnce({} as any)
        vi.mocked(getRequestHeader).mockReturnValueOnce('valid-token')
        vi.stubGlobal('verifyPdfToken', verifyToken)
      }

      const event = { context: { params: { file: '..%2Foutside.txt' } } } as any
      await expect(getHandler(event)).rejects.toMatchObject({ statusCode: 404 })
      if (access === 'PDF token') {
        expect(verifyToken).toHaveBeenCalledWith('valid-token')
      }
    })

    it('rejects an encoded absolute path', async () => {
      const outside = join(testContext.uploadsDir, 'outside.txt')
      writeFileSync(outside, 'private')
      const event = { context: { params: { file: encodeURIComponent(outside) } } } as any
      await expect(getHandler(event)).rejects.toMatchObject({ statusCode: 404 })
    })

    it('rejects a symlink to a file outside attachments', async () => {
      const outside = join(testContext.uploadsDir, 'outside.txt')
      writeFileSync(outside, 'private')
      symlinkSync(outside, join(testContext.uploadsDir, 'attachments', 'link.txt'))
      const event = { context: { params: { file: 'link.txt' } } } as any
      await expect(getHandler(event)).rejects.toMatchObject({ statusCode: 404 })
    })

    it.each(['.', '..', '..%5Coutside.txt', 'C%3Afile.txt', 'file%00.txt'])('rejects %s', async file => {
      const event = { context: { params: { file } } } as any
      await expect(getHandler(event)).rejects.toMatchObject({ statusCode: 404 })
    })

    it('should throw 404 if file missing', async () => {
      const fileName = 'missing.txt'
      const event = {
        context: { params: { file: fileName } }
      } as any

      await expect(getHandler(event)).rejects.toMatchObject({
        statusCode: 404
      })
    })

    it('should throw 400 if file param missing', async () => {
      const event = {
        context: { params: {} }
      } as any

      await expect(getHandler(event)).rejects.toMatchObject({
        statusCode: 400
      })
    })
  })

  describe('index.post', () => {
    it('should save uploaded file', async () => {
      const fileContent = Buffer.from('uploaded content')
      const fileName = 'upload.txt'

      vi.mocked(readMultipartFormData).mockResolvedValue([
        { name: 'file', filename: fileName, data: fileContent },
        { name: 'path', data: Buffer.from('/') }
      ] as any)

      const event = {} as any
      const result = await postHandler(event)

      expect(result).toContain(fileName) // ID is prepended

      // Verify file exists
      // We need to find the file in the dir since ID is random
      const fs = await import('node:fs')
      const files = fs.readdirSync(join(testContext.uploadsDir, 'attachments'))
      expect(files.length).toBe(1)
      expect(files[0]).toContain(fileName)
    })

    it('should throw 400 if form data missing', async () => {
      vi.mocked(readMultipartFormData).mockResolvedValue(undefined)

      const event = {} as any
      await expect(postHandler(event)).rejects.toMatchObject({
        statusCode: 400
      })
    })
  })
})
