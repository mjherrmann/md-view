import { useCallback, useState, type KeyboardEvent } from 'react'
import { MarkdownPane } from './MarkdownPane'

export interface MarkdownEditorProps {
  initialValue: string
  useDarkShiki: boolean
  onSave: (content: string) => void | Promise<void>
  onCancel: () => void
  isSaving?: boolean
}

function stripFrontMatter(raw: string): string {
  const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return raw
  const body = match[1] ?? ''
  return body.trim() ? body : raw
}

export function MarkdownEditor({
  initialValue,
  useDarkShiki,
  onSave,
  onCancel,
  isSaving = false,
}: MarkdownEditorProps) {
  const [draft, setDraft] = useState(initialValue)
  const [showPreview, setShowPreview] = useState(false)

  const isDirty = draft !== initialValue

  const handleSave = useCallback(() => {
    if (!isDirty || isSaving) return
    void onSave(draft)
  }, [draft, isDirty, isSaving, onSave])

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSave()
      }
    },
    [handleSave]
  )

  return (
    <div className="md-editor">
      <div className="md-editor__toolbar">
        <span className="md-editor__status">
          {isDirty ? 'Unsaved changes' : 'No changes'}
        </span>
        <div className="md-editor__actions">
          <button
            type="button"
            className={`md-editor__btn${showPreview ? ' md-editor__btn--active' : ''}`}
            aria-pressed={showPreview}
            onClick={() => setShowPreview((prev) => !prev)}
          >
            Split preview
          </button>
          <button
            type="button"
            className="md-editor__btn"
            onClick={onCancel}
            disabled={isSaving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="md-editor__btn md-editor__btn--primary"
            onClick={handleSave}
            disabled={!isDirty || isSaving}
          >
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      <div
        className={`md-editor__panes${showPreview ? ' md-editor__panes--split' : ''}`}
      >
        <textarea
          className="md-editor__textarea"
          aria-label="Markdown editor"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoFocus
        />
        {showPreview && (
          <div className="md-editor__preview" aria-label="Markdown preview">
            <MarkdownPane
              markdown={stripFrontMatter(draft)}
              useDarkShiki={useDarkShiki}
            />
          </div>
        )}
      </div>
    </div>
  )
}
