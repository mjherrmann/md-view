import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MarkdownEditor } from '../MarkdownEditor'

describe('MarkdownEditor', () => {
  it('renders textarea with value and calls onChange on input', () => {
    const onChange = vi.fn()
    render(
      <MarkdownEditor
        value="# Hello"
        onChange={onChange}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        useDarkShiki={false}
        showPreview={false}
      />
    )

    const textarea = screen.getByLabelText('Markdown editor')
    expect((textarea as HTMLTextAreaElement).value).toBe('# Hello')

    fireEvent.change(textarea, { target: { value: '# Hello world' } })
    expect(onChange).toHaveBeenCalledWith('# Hello world')
  })

  it('triggers onSave on Ctrl+S when hasChanges is true', () => {
    const onSave = vi.fn()
    render(
      <MarkdownEditor
        value="# Edited"
        onChange={vi.fn()}
        onSave={onSave}
        onCancel={vi.fn()}
        useDarkShiki={false}
        showPreview={false}
        hasChanges
      />
    )

    const textarea = screen.getByLabelText('Markdown editor')
    fireEvent.keyDown(textarea, { key: 's', ctrlKey: true })
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('triggers onCancel on Escape', () => {
    const onCancel = vi.fn()
    render(
      <MarkdownEditor
        value="# Edited"
        onChange={vi.fn()}
        onSave={vi.fn()}
        onCancel={onCancel}
        useDarkShiki={false}
        showPreview={false}
      />
    )

    const textarea = screen.getByLabelText('Markdown editor')
    fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('renders live preview pane when showPreview is true', () => {
    render(
      <MarkdownEditor
        value={'---\ntitle: Test\n---\n# Preview heading'}
        onChange={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        useDarkShiki={false}
        showPreview
      />
    )

    const preview = screen.getByLabelText('Live markdown preview')
    expect(preview.textContent).toContain('Preview heading')
    expect(preview.textContent).not.toContain('title: Test')
  })
})
