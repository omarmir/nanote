import { constants, lstat, open } from 'node:fs/promises'
import { resolve } from 'node:path'
import { uploadPath } from '~~/server/folder'
import mime from 'mime'
import { defineEventHandlerWithError } from '~~/server/wrappers/error'

export default defineEventHandlerWithError(async event => {
  const file = event.context.params?.file

  if (!file) {
    const t = await useTranslation(event)
    throw createError({
      statusCode: 400,
      statusMessage: t('errors.httpCodes.400'),
      message: t('errors.missingFileParam')
    })
  }

  const fileName = decodeURIComponent(file)

  const userSession = await getUserSession(event)

  if (!userSession.user) {
    const headerToken = getRequestHeader(event, 'x-pdf-token')
    const validToken = headerToken ? await verifyPdfToken(headerToken) : false

    await authorize(event, viewAttachment, fileName, { validToken })
  } else if (userSession.user.role === 'shared') {
    // @ts-expect-error - not sure why it doesnt see it here
    const notePath = userSession.secure?.share?.apiPath

    const attachments = notePath ? await useStorage().hasItem(`${SHARED_ATTACHMENT_PREFIX}${notePath}`) : []

    const shared = { attachments, apiPath: notePath }

    await authorize(event, viewAttachment, fileName, { shared })
  }

  // Uploads are single filenames. Reject both separator styles and Windows drive/stream syntax.
  const invalidName = fileName === '.' || fileName === '..' || /[\\/:]/.test(fileName) || fileName.includes('\0')
  const filePath = invalidName ? null : resolve(uploadPath, 'attachments', fileName)
  if (!filePath || !(await lstat(filePath)).isFile()) {
    const t = await useTranslation(event)
    throw createError({
      statusCode: 404,
      statusMessage: t('errors.httpCodes.404'),
      message: t('errors.fileDoesNotExist')
    })
  }

  const mimeType = mime.getType(filePath) || 'application/octet-stream'

  setHeaders(event, {
    'Content-Type': mimeType,
    'Content-Disposition': `attachment; filename="${file}"`,
    'Cache-Control': 'no-cache'
  })

  // Prevent a symlink swap between lstat and open on platforms supporting O_NOFOLLOW.
  const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  return handle.createReadStream()
})
