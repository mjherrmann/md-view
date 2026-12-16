import { useMemo, type KeyboardEvent } from 'react'
import { MarkdownPane } from './MarkdownPane'

type MarkdownEditorProps = {
  value: string
  onChange: (value: string) => void
  onSave: () => void
  onCancel: () => void
  useDarkShiki: boolean
  showPreview: boolean
  isSaving?: boolean
  hasChanges?: boolean
}

function stripFrontMatter(raw: string): string {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return raw
  const content = match[2] ?? ''
  return content.trim() ? content : raw
}

export function MarkdownEditor({
  value,
  onChange,
  onSave,
  onCancel,
  useDarkShiki,
  showPreview,
  isSaving = false,
  hasChanges = false,
}: MarkdownEditorProps) {
  const previewMarkdown = useMemo(() => stripFrontMatter(value), [value])

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (hasChanges && !isSaving) {
        onSave()
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    }
  }

  return (
    <div
      className={
        showPreview ? 'md-editor md-editor--split' : 'md-editor'
      }
    >
      <div className="md-editor__pane md-editor__pane--input">
        <textarea
          className="md-editor__textarea"
          aria-label="Markdown editor"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isSaving}
          spellCheck
        />
      </div>
      {showPreview && (
        <div
          className="md-editor__pane md-editor__pane--preview"
          aria-label="Live markdown preview"
        >
          <MarkdownPane markdown={previewMarkdown} useDarkShiki={useDarkShiki} />
        </div>
      )}
    </div>
  )
}
