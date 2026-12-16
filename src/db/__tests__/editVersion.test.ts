import { beforeEach, describe, expect, it } from 'vitest'
import {
  createNewFileFromBrowserDrop,
  db,
  listVersionsForFile,
  saveEditedVersion,
} from '../schema'

describe('saveEditedVersion', () => {
  beforeEach(async () => {
    await db.files.clear()
    await db.versions.clear()
    await db.groups.clear()
  })

  it('appends a new edit version and updates currentVersionId', async () => {
    const { file } = await createNewFileFromBrowserDrop('notes.md', '# Initial')

    const saved = await saveEditedVersion(file.id!, '# Updated\n\nBody text')

    expect(saved.version.source).toBe('edit')
    expect(saved.version.content).toBe('# Updated\n\nBody text')
    expect(saved.versionOrdinal).toBe('v2')
    expect(saved.file.currentVersionId).toBe(saved.version.id)

    const versions = await listVersionsForFile(file.id!)
    expect(versions).toHaveLength(2)
    expect(versions[0]!.id).toBe(saved.version.id)
  })

  it('throws when the target file does not exist', async () => {
    await expect(saveEditedVersion(999999, '# Ghost')).rejects.toThrow(
      'File not found.'
    )
  })
})
