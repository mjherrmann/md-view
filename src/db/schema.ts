import Dexie, { type Table } from 'dexie'
import { buildGroupMaps, computeDepth, MAX_DEPTH, validateReparent } from './groupTree'

export type GroupPlacement = 'auto' | 'manual'

export interface FileRecord {
  id?: number
  name: string
  currentVersionId: number
  updatedAt: number
  groupId?: number | null
  groupPlacement: GroupPlacement
}

export type VersionSource = 'drop' | 'restore' | 'library' | 'split' | 'edit'

export interface VersionRecord {
  id?: number
  fileId: number
  content: string
  createdAt: number
  source: VersionSource
}

export interface GroupRecord {
  id?: number
  name: string
  sortOrder: number
  parentId: number | null
}

/** New OS drops land in this group (created on first use). */
export const DEFAULT_DROP_GROUP_NAME = 'Dropped'

export class MdDatabase extends Dexie {
  files!: Table<FileRecord, number>
  versions!: Table<VersionRecord, number>
  groups!: Table<GroupRecord, number>

  constructor() {
    super('md-viewer')
    this.version(1).stores({
      files: '++id, name, updatedAt, currentVersionId',
      versions: '++id, fileId, createdAt',
    })
    this.version(2).stores({
      files: '++id, name, updatedAt, currentVersionId, groupId',
      versions: '++id, fileId, createdAt',
      groups: '++id, name, sortOrder',
    })
    this.version(3)
      .stores({
        files:
          '++id, entryPath, name, updatedAt, currentVersionId, groupId, groupPlacement',
        versions: '++id, fileId, createdAt',
        groups: '++id, name, sortOrder',
      })
      .upgrade(async (tx) => {
        const t = tx.table('files')
        await t.toCollection().modify((row: Record<string, unknown>) => {
          if (row.entryPath == null || row.entryPath === '') {
            row.entryPath = row.name
          }
          if (row.groupPlacement == null) {
            row.groupPlacement = 'manual'
          }
        })
      })
    this.version(4)
      .stores({
        files:
          '++id, name, updatedAt, currentVersionId, groupId, groupPlacement',
        versions: '++id, fileId, createdAt',
        groups: '++id, name, sortOrder',
      })
      .upgrade(async (tx) => {
        const t = tx.table('files')
        await t.toCollection().modify((row: Record<string, unknown>) => {
          delete row.entryPath
        })
      })
    this.version(5)
      .stores({
        files:
          '++id, name, updatedAt, currentVersionId, groupId, groupPlacement',
        versions: '++id, fileId, createdAt',
        groups: '++id, name, sortOrder, parentId',
      })
      .upgrade(async (tx) => {
        const t = tx.table('groups')
        await t.toCollection().modify((row: Record<string, unknown>) => {
          if (row.parentId === undefined) {
            row.parentId = null
          }
        })
      })
  }
}

export const db = new MdDatabase()

/**
 * Find an existing child group by exact name match under a given parent, or create one.
 * - Trims name; rejects empty/whitespace-only (returns null).
 * - Caps name at 255 characters after trimming.
 * - Reuses existing child if name matches (case-sensitive, post-trim) under same parentId.
 * - New groups get sortOrder = max(sibling sortOrders) + 1.
 * - Returns { id, created: boolean }.
 */
export async function findOrCreateChildGroup(
  dirName: string,
  parentId: number | null
): Promise<{ id: number; created: boolean } | null> {
  const trimmed = dirName.trim()
  if (!trimmed) {
    return null
  }
  const capped = trimmed.slice(0, 255)

  return await db.transaction('rw', [db.groups], async () => {
    const existing = await db.groups
      .filter((g) => g.name === capped && g.parentId === parentId)
      .first()
    if (existing?.id != null) {
      return { id: existing.id, created: false }
    }

    const siblings = await db.groups
      .filter((g) => g.parentId === parentId)
      .toArray()
    const maxOrder =
      siblings.length > 0
        ? Math.max(...siblings.map((g) => g.sortOrder))
        : -1

    const id = (await db.groups.add({
      name: capped,
      sortOrder: maxOrder + 1,
      parentId,
    })) as number
    return { id, created: true }
  })
}

/**
 * Find an existing root-level group by exact name match, or create one.
 * Thin wrapper delegating to `findOrCreateChildGroup` with parentId = null.
 */
export async function findOrCreateDirectoryGroup(
  dirName: string
): Promise<number | null> {
  const result = await findOrCreateChildGroup(dirName, null)
  return result?.id ?? null
}

/** Result from createFilesInGroup indicating which files were created vs updated. */
export interface CreateFilesInGroupResult {
  files: FileRecord[]
  createdCount: number
  updatedCount: number
}

/**
 * Import files into a group with version-update-on-re-drop:
 * - For each file, check if a file record with the same name (case-sensitive)
 *   already exists in the target group.
 * - If a same-name file exists: add a new version to that file record with
 *   source = 'drop', update currentVersionId and updatedAt.
 * - If no same-name file exists: create a new file record with initial version.
 * - Returns array of all affected file records (created or updated) plus counts.
 */
export async function createFilesInGroup(
  groupId: number,
  files: Array<{ name: string; content: string }>
): Promise<CreateFilesInGroupResult> {
  return await db.transaction('rw', [db.files, db.versions], async () => {
    const result: CreateFilesInGroupResult = {
      files: [],
      createdCount: 0,
      updatedCount: 0,
    }

    for (const { name, content } of files) {
      const existing = await db.files
        .filter((f) => f.name === name && f.groupId === groupId)
        .first()

      if (existing?.id != null) {
        // Upsert: add new version to existing file
        const versionId = await db.versions.add({
          fileId: existing.id,
          content,
          createdAt: Date.now(),
          source: 'drop',
        })
        await db.files.update(existing.id, {
          currentVersionId: versionId as number,
          updatedAt: Date.now(),
        })
        const updated = (await db.files.get(existing.id))!
        result.files.push(updated)
        result.updatedCount++
      } else {
        // Create new file + initial version
        const fileId = await db.files.add({
          name,
          currentVersionId: 0,
          updatedAt: Date.now(),
          groupId,
          groupPlacement: 'auto',
        })

        const versionId = await db.versions.add({
          fileId: fileId as number,
          content,
          createdAt: Date.now(),
          source: 'drop',
        })

        await db.files.update(fileId, { currentVersionId: versionId as number })
        const file = (await db.files.get(fileId))!
        result.files.push(file)
        result.createdCount++
      }
    }

    return result
  })
}

async function findOrCreateGroupIdByName(name: string): Promise<number> {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new Error('Group name is empty.')
  }
  const existing = await db.groups.where('name').equals(trimmed).first()
  if (existing?.id != null) {
    return existing.id
  }
  const all = await db.groups.toArray()
  const maxOrder =
    all.length > 0 ? Math.max(...all.map((g) => g.sortOrder), -1) : -1
  return (await db.groups.add({
    name: trimmed,
    sortOrder: maxOrder + 1,
    parentId: null,
  })) as number
}

/**
 * Each browser drop creates a **new** file with a single version in {@link DEFAULT_DROP_GROUP_NAME}.
 * Versions are **not** appended on repeated drops (use library merge instead).
 */
export async function createNewFileFromBrowserDrop(
  displayName: string,
  content: string
): Promise<{ file: FileRecord; version: VersionRecord; versionOrdinal: string }> {
  return await db.transaction('rw', [db.files, db.versions, db.groups], async () => {
    const groupId = await findOrCreateGroupIdByName(DEFAULT_DROP_GROUP_NAME)
    const fileId = await db.files.add({
      name: displayName,
      currentVersionId: 0,
      updatedAt: Date.now(),
      groupId,
      groupPlacement: 'auto',
    })
    let file = (await db.files.get(fileId))!

    const versionId = await db.versions.add({
      fileId: file.id!,
      content,
      createdAt: Date.now(),
      source: 'drop',
    })
    const version = (await db.versions.get(versionId))!
    await db.files.update(file.id!, {
      currentVersionId: versionId as number,
      updatedAt: Date.now(),
    })
    file = (await db.files.get(file.id!))!
    return {
      file,
      version,
      versionOrdinal: 'v1',
    }
  })
}

/**
 * Move a library file into a group (or ungrouped). If another file with the **same name**
 * already exists there, merges all versions into that file and removes the dragged file.
 */
export async function moveFileToGroup(
  movingFileId: number,
  targetGroupId: number | null
): Promise<{ merged: boolean; survivingFileId: number }> {
  return await db.transaction('rw', [db.files, db.versions], async () => {
    const moving = await db.files.get(movingFileId)
    if (!moving) {
      throw new Error('File not found.')
    }

    const others = await db.files
      .filter(
        (f) =>
          f.id !== movingFileId &&
          f.name === moving.name &&
          (targetGroupId == null ? f.groupId == null : f.groupId === targetGroupId)
      )
      .toArray()

    const target = others.sort((a, b) => (a.id ?? 0) - (b.id ?? 0))[0]
    if (!target?.id) {
      await db.files.update(movingFileId, {
        groupId: targetGroupId,
        groupPlacement: 'manual',
        updatedAt: Date.now(),
      })
      return { merged: false, survivingFileId: movingFileId }
    }

    const sourceVersions = await db.versions
      .where('fileId')
      .equals(movingFileId)
      .toArray()
    for (const ver of sourceVersions) {
      await db.versions.update(ver.id!, { fileId: target.id })
    }

    await db.files.delete(movingFileId)

    const allTargetVers = await db.versions.where('fileId').equals(target.id).toArray()
    const newest = allTargetVers.sort((a, b) => a.createdAt - b.createdAt).at(-1)!
    await db.files.update(target.id, {
      currentVersionId: newest.id!,
      updatedAt: Date.now(),
      groupPlacement: 'manual',
    })

    return { merged: true, survivingFileId: target.id }
  })
}

/**
 * Recursively merge a source group's contents into a target group.
 * Files are merged by name (versions reassigned) or moved. Child groups with
 * same-name collisions are recursed; non-colliding children are reparented.
 * The source group is deleted after merge.
 *
 * Uses a single rw transaction — recursive logic is an inner function to
 * avoid Dexie nested-transaction issues on overlapping table sets.
 */
export async function mergeGroupInto(
  sourceGroupId: number,
  targetGroupId: number
): Promise<void> {
  await db.transaction('rw', [db.groups, db.files, db.versions], async () => {
    async function mergeRecursive(srcId: number, tgtId: number): Promise<void> {
      const srcGroup = await db.groups.get(srcId)
      const tgtGroup = await db.groups.get(tgtId)
      if (!srcGroup || !tgtGroup) {
        throw new Error(
          `Cannot merge: source group ${srcId} or target group ${tgtId} not found.`
        )
      }

      // --- Inline moveFileToGroup algorithm for each file in source ---
      const sourceFiles = await db.files
        .filter((f) => f.groupId === srcId)
        .toArray()

      for (const file of sourceFiles) {
        // Find same-name file in target group
        const sameNameTarget = await db.files
          .filter(
            (f) =>
              f.id !== file.id &&
              f.name === file.name &&
              f.groupId === tgtId
          )
          .first()

        if (sameNameTarget?.id != null) {
          // Merge: reassign all versions from source file to target file
          const sourceVersions = await db.versions
            .where('fileId')
            .equals(file.id!)
            .toArray()
          for (const ver of sourceVersions) {
            await db.versions.update(ver.id!, { fileId: sameNameTarget.id })
          }

          // Delete source file record
          await db.files.delete(file.id!)

          // Update target file's currentVersionId to newest version
          const allTargetVers = await db.versions
            .where('fileId')
            .equals(sameNameTarget.id)
            .toArray()
          const newest = allTargetVers.sort(
            (a, b) => a.createdAt - b.createdAt
          ).at(-1)!
          await db.files.update(sameNameTarget.id, {
            currentVersionId: newest.id!,
            updatedAt: Date.now(),
          })
        } else {
          // No collision: move file to target group
          await db.files.update(file.id!, {
            groupId: tgtId,
            groupPlacement: 'manual',
            updatedAt: Date.now(),
          })
        }
      }

      // --- Handle child groups ---
      const childGroups = await db.groups
        .filter((g) => g.parentId === srcId)
        .toArray()

      for (const child of childGroups) {
        // Find same-name sibling under target
        const sameNameSibling = await db.groups
          .filter(
            (g) =>
              g.parentId === tgtId &&
              g.name === child.name &&
              g.id !== child.id
          )
          .first()

        if (sameNameSibling?.id != null) {
          // Collision: recurse
          await mergeRecursive(child.id!, sameNameSibling.id)
        } else {
          // No collision: inline reparent — compute sortOrder and update parentId
          const targetChildren = await db.groups
            .filter((g) => g.parentId === tgtId)
            .toArray()
          const maxOrder =
            targetChildren.length > 0
              ? Math.max(...targetChildren.map((g) => g.sortOrder))
              : -1
          await db.groups.update(child.id!, {
            parentId: tgtId,
            sortOrder: maxOrder + 1,
          })
        }
      }

      // --- Delete empty source group ---
      await db.groups.delete(srcId)

      // --- Recompute contiguous sortOrder for target's children ---
      const finalChildren = await db.groups
        .filter((g) => g.parentId === tgtId)
        .sortBy('sortOrder')
      for (let i = 0; i < finalChildren.length; i++) {
        await db.groups.update(finalChildren[i]!.id!, { sortOrder: i })
      }
    }

    await mergeRecursive(sourceGroupId, targetGroupId)
  })
}

/**
 * Move one version out into its own file row at the target group (or ungrouped).
 */
export async function detachVersionToNewFile(
  sourceFileId: number,
  versionId: number,
  targetGroupId: number | null
): Promise<{ newFileId: number }> {
  return await db.transaction('rw', [db.files, db.versions], async () => {
    const src = await db.files.get(sourceFileId)
    const ver = await db.versions.get(versionId)
    if (!src || !ver || ver.fileId !== sourceFileId) {
      throw new Error('Version not found.')
    }

    const newFileId = (await db.files.add({
      name: src.name,
      currentVersionId: 0,
      updatedAt: Date.now(),
      groupId: targetGroupId,
      groupPlacement: 'manual',
    })) as number

    await db.versions.update(versionId, {
      fileId: newFileId,
      source: 'split',
    })

    await db.files.update(newFileId, {
      currentVersionId: versionId,
    })

    const remaining = await db.versions.where('fileId').equals(sourceFileId).toArray()
    if (remaining.length === 0) {
      await db.files.delete(sourceFileId)
    } else {
      const newest = remaining.sort((a, b) => a.createdAt - b.createdAt).at(-1)!
      const patch: Partial<FileRecord> = { updatedAt: Date.now() }
      if (src.currentVersionId === versionId) {
        patch.currentVersionId = newest.id!
      }
      await db.files.update(sourceFileId, patch)
    }

    return { newFileId }
  })
}

export async function listGroups(): Promise<GroupRecord[]> {
  return await db.groups.orderBy('sortOrder').toArray()
}

export async function listRecentFiles(limit = 50): Promise<FileRecord[]> {
  return await db.files.orderBy('updatedAt').reverse().limit(limit).toArray()
}

export async function listFilesForLibrary(limit = 200): Promise<FileRecord[]> {
  return await db.files.orderBy('updatedAt').reverse().limit(limit).toArray()
}

export async function setFileGroup(
  fileId: number,
  groupId: number | null
): Promise<void> {
  await db.files.update(fileId, {
    groupId: groupId == null ? null : groupId,
    groupPlacement: 'manual',
  })
}

export async function deleteFileAndVersions(fileId: number): Promise<void> {
  await db.transaction('rw', [db.files, db.versions], async () => {
    await db.versions.where('fileId').equals(fileId).delete()
    await db.files.delete(fileId)
  })
}

export async function getFileById(id: number): Promise<FileRecord | undefined> {
  return db.files.get(id)
}

export async function deleteVersionForFile(
  fileId: number,
  versionId: number
): Promise<{ fileRemoved: boolean }> {
  return await db.transaction('rw', [db.files, db.versions], async () => {
    const file = await db.files.get(fileId)
    if (!file) {
      throw new Error('File not found.')
    }
    const version = await db.versions.get(versionId)
    if (!version || version.fileId !== fileId) {
      throw new Error('Version not found.')
    }

    const all = await db.versions.where('fileId').equals(fileId).toArray()
    if (all.length <= 1) {
      await db.versions.where('fileId').equals(fileId).delete()
      await db.files.delete(fileId)
      return { fileRemoved: true }
    }

    await db.versions.delete(versionId)

    const remaining = await db.versions.where('fileId').equals(fileId).toArray()
    const newest = remaining.sort((a, b) => a.createdAt - b.createdAt).at(-1)!

    const patch: Partial<FileRecord> = { updatedAt: Date.now() }
    if (file.currentVersionId === versionId) {
      patch.currentVersionId = newest.id!
    }
    await db.files.update(fileId, patch)

    return { fileRemoved: false }
  })
}

export async function createGroup(name: string): Promise<number> {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new Error('Group name is empty.')
  }
  const all = await db.groups.toArray()
  const maxOrder =
    all.length > 0 ? Math.max(...all.map((g) => g.sortOrder), -1) : -1
  return (await db.groups.add({
    name: trimmed,
    sortOrder: maxOrder + 1,
    parentId: null,
  })) as number
}

/** Create a child group under a specific parent (or at root if parentId is null). */
export async function createChildGroup(
  name: string,
  parentId: number | null
): Promise<number> {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new Error(
      'Cannot create group: name is empty or contains only whitespace.'
    )
  }

  return await db.transaction('rw', [db.groups], async () => {
    // Validate depth constraint when parentId is specified
    if (parentId !== null) {
      const allGroups = await db.groups.toArray()
      const { byId } = buildGroupMaps(allGroups)
      const parent = byId.get(parentId)
      if (!parent) {
        throw new Error(
          `Cannot create child group: parent group with id ${parentId} does not exist.`
        )
      }
      const parentDepth = computeDepth(parentId, byId)
      if (parentDepth >= MAX_DEPTH - 1) {
        throw new Error(
          `Cannot create child group under group ${parentId}: parent is at depth ${parentDepth}, child would exceed maximum depth of ${MAX_DEPTH}.`
        )
      }
    }

    // Compute sortOrder among siblings (groups sharing same parentId)
    const siblings = await db.groups
      .filter((g) => g.parentId === parentId)
      .toArray()
    const maxOrder =
      siblings.length > 0
        ? Math.max(...siblings.map((g) => g.sortOrder), -1)
        : -1

    return (await db.groups.add({
      name: trimmed,
      sortOrder: maxOrder + 1,
      parentId,
    })) as number
  })
}

/** Reparent a group to a new parent (or root). Atomic transaction. */
export async function reparentGroup(
  groupId: number,
  newParentId: number | null
): Promise<void> {
  await db.transaction('rw', [db.groups], async () => {
    const allGroups = await db.groups.toArray()
    const { byId, childrenByParent } = buildGroupMaps(allGroups)

    const error = validateReparent(groupId, newParentId, byId, childrenByParent)
    if (error) {
      throw new Error(error)
    }

    const group = byId.get(groupId)!
    const oldParentId = group.parentId

    // Compute sortOrder at end of new siblings
    const newSiblings = (childrenByParent.get(newParentId) ?? []).filter(
      (g) => g.id !== groupId
    )
    const maxOrder =
      newSiblings.length > 0
        ? Math.max(...newSiblings.map((g) => g.sortOrder))
        : -1

    await db.groups.update(groupId, {
      parentId: newParentId,
      sortOrder: maxOrder + 1,
    })

    // Recompute contiguous sortOrder for old parent's remaining siblings
    if (oldParentId !== newParentId) {
      const oldSiblings = await db.groups
        .filter((g) => g.parentId === oldParentId && g.id !== groupId)
        .sortBy('sortOrder')

      for (let i = 0; i < oldSiblings.length; i++) {
        await db.groups.update(oldSiblings[i]!.id!, { sortOrder: i })
      }

      // Recompute contiguous sortOrder for new parent's siblings (including moved group)
      const newSiblingsAll = await db.groups
        .filter((g) => g.parentId === newParentId)
        .sortBy('sortOrder')

      for (let i = 0; i < newSiblingsAll.length; i++) {
        await db.groups.update(newSiblingsAll[i]!.id!, { sortOrder: i })
      }
    }
  })
}

export async function renameGroup(id: number, name: string): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed) {
    return
  }
  await db.groups.update(id, { name: trimmed })
}

export async function deleteGroup(id: number): Promise<void> {
  await db.transaction('rw', [db.files, db.groups], async () => {
    await db.files
      .filter((f) => f.groupId === id)
      .modify({ groupId: null })
    await db.groups.delete(id)
  })
}

export async function reorderGroups(orderedIds: number[]): Promise<void> {
  await db.transaction('rw', [db.groups], async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      const id = orderedIds[i]!
      await db.groups.update(id, { sortOrder: i })
    }
  })
}

/** Delete a group, promoting children and files to the deleted group's parent. */
export async function deleteGroupWithPromotion(
  groupId: number
): Promise<{ promotedGroupIds: number[]; promotedFileIds: number[] }> {
  return await db.transaction('rw', [db.groups, db.files], async () => {
    const group = await db.groups.get(groupId)
    if (!group) {
      throw new Error(
        `Cannot delete group: group with id ${groupId} does not exist.`
      )
    }

    const parentId = group.parentId // promotion target (may be null)

    // Promote direct child groups to deleted group's parent
    const directChildren = await db.groups
      .filter((g) => g.parentId === groupId)
      .toArray()
    const promotedGroupIds = directChildren.map((g) => g.id!)

    for (const child of directChildren) {
      await db.groups.update(child.id!, { parentId })
    }

    // Move files to parent group (or ungrouped if parentId is null)
    const affectedFiles = await db.files
      .filter((f) => f.groupId === groupId)
      .toArray()
    const promotedFileIds = affectedFiles.map((f) => f.id!)

    if (affectedFiles.length > 0) {
      await db.files
        .filter((f) => f.groupId === groupId)
        .modify({ groupId: parentId ?? null })
    }

    // Delete the group
    await db.groups.delete(groupId)

    // Recompute contiguous sortOrder for all siblings of the promotion target
    const siblings = await db.groups
      .filter((g) => g.parentId === parentId)
      .sortBy('sortOrder')

    for (let i = 0; i < siblings.length; i++) {
      await db.groups.update(siblings[i]!.id!, { sortOrder: i })
    }

    return { promotedGroupIds, promotedFileIds }
  })
}

/** Reorder siblings sharing the same parentId. Atomic transaction. No-op if order unchanged. */
export async function reorderSiblings(
  parentId: number | null,
  orderedIds: number[]
): Promise<void> {
  await db.transaction('rw', [db.groups], async () => {
    const currentSiblings = await db.groups
      .filter((g) => g.parentId === parentId)
      .sortBy('sortOrder')

    const currentOrder = currentSiblings.map((g) => g.id!)
    const orderUnchanged =
      currentOrder.length === orderedIds.length &&
      currentOrder.every((id, i) => id === orderedIds[i])

    if (orderUnchanged) {
      return
    }

    for (let i = 0; i < orderedIds.length; i++) {
      await db.groups.update(orderedIds[i]!, { sortOrder: i })
    }
  })
}

export async function listVersionsForFile(fileId: number): Promise<VersionRecord[]> {
  const v = await db.versions.where('fileId').equals(fileId).sortBy('createdAt')
  return v.slice().reverse()
}

export async function getVersion(
  fileId: number,
  versionId: number
): Promise<VersionRecord | undefined> {
  const v = await db.versions.get(versionId)
  if (v && v.fileId === fileId) {
    return v
  }
  return undefined
}

export async function loadFileCurrent(
  file: FileRecord
): Promise<VersionRecord | undefined> {
  const v = await db.versions.get(file.currentVersionId)
  if (v) {
    return v
  }
  const all = await db.versions.where('fileId').equals(file.id!).toArray()
  if (all.length === 0) {
    return undefined
  }
  return all.sort((a, b) => a.createdAt - b.createdAt).at(-1)
}

export function versionOrdinalLabel(
  versionId: number,
  orderedNewestFirst: VersionRecord[]
): string | null {
  const chronological = orderedNewestFirst.slice().reverse()
  const idx = chronological.findIndex((v) => v.id === versionId)
  if (idx < 0) {
    return null
  }
  return `v${idx + 1}`
}

/**
 * Save edited markdown content as a new version for an existing file.
 */
export async function saveEditedVersion(
  fileId: number,
  content: string
): Promise<{ file: FileRecord; version: VersionRecord; versionOrdinal: string }> {
  return await db.transaction('rw', [db.files, db.versions], async () => {
    const existing = await db.files.get(fileId)
    if (!existing) {
      throw new Error('File not found.')
    }

    const now = Date.now()
    const versionId = (await db.versions.add({
      fileId,
      content,
      createdAt: now,
      source: 'edit',
    })) as number

    await db.files.update(fileId, {
      currentVersionId: versionId,
      updatedAt: now,
    })

    const file = (await db.files.get(fileId))!
    const version = (await db.versions.get(versionId))!
    const allVersions = await db.versions
      .where('fileId')
      .equals(fileId)
      .sortBy('createdAt')
    const orderedNewestFirst = allVersions.slice().reverse()
    const versionOrdinal = versionOrdinalLabel(versionId, orderedNewestFirst) ?? 'v1'

    return { file, version, versionOrdinal }
  })
}
