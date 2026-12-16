import { render, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MarkdownEditor } from '../MarkdownEditor'

describe('MarkdownEditor', () => {
  it('renders initial value and disables Save until content changes', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()

    const { getByLabelText, getByRole } = render(
      <MarkdownEditor
        initialValue="# Hello"
        useDarkShiki={false}
        onSave={onSave}
        onCancel={onCancel}
      />,
    )

    const textarea = getByLabelText('Markdown editor') as HTMLTextAreaElement
    const saveBtn = getByRole('button', { name: 'Save' }) as HTMLButtonElement

    expect(textarea.value).toBe('# Hello')
    expect(saveBtn.disabled).toBe(true)

    fireEvent.change(textarea, { target: { value: '# Hello World' } })
    expect(saveBtn.disabled).toBe(false)

    fireEvent.click(saveBtn)
    expect(onSave).toHaveBeenCalledWith('# Hello World')
  })

  it('calls onCancel when Cancel is clicked', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()

    const { getByRole } = render(
      <MarkdownEditor
        initialValue="# Hello"
        useDarkShiki={false}
        onSave={onSave}
        onCancel={onCancel}
      />,
    )

    fireEvent.click(getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('saves on Ctrl+S when content has changed', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()

    const { getByLabelText } = render(
      <MarkdownEditor
        initialValue="initial"
        useDarkShiki={false}
        onSave={onSave}
        onCancel={onCancel}
      />,
    )

    const textarea = getByLabelText('Markdown editor')
    fireEvent.keyDown(textarea, { key: 's', ctrlKey: true })
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.change(textarea, { target: { value: 'updated' } })
    fireEvent.keyDown(textarea, { key: 's', ctrlKey: true })
    expect(onSave).toHaveBeenCalledWith('updated')
  })

  it('toggles split preview pane', () => {
    const { getByRole, queryByLabelText } = render(
      <MarkdownEditor
        initialValue="# Preview Heading"
        useDarkShiki={false}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    expect(queryByLabelText('Markdown preview')).toBeNull()

    const toggleBtn = getByRole('button', { name: 'Split preview' })
    fireEvent.click(toggleBtn)

    const preview = queryByLabelText('Markdown preview')
    expect(preview).not.toBeNull()
    expect(preview?.textContent).toContain('Preview Heading')
  })
})
