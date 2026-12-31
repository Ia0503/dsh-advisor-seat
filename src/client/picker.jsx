/**
 * Advisor picker overlay rendered in the composer's `conversation.input.overlay`
 * slot.
 *
 * We intentionally do not reuse the host's popupSelect shell here: the picker
 * must open from both the model-menu row and the bare `/advisor` command, and
 * the shell's card positioning conflicts with the composer/model menu surfaces
 * in DSH 0.3. This component owns its card geometry (inline, above the composer),
 * its opaque theme surface, search, keyboard navigation and outside dismissal.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { applyOption, loadPickerRows } from './spec.js'

const PICKER_CSS = `
.advisor-seat-picker-search{margin:2px 0 3px;padding:5px 7px;border:0;border-radius:var(--dsw-radius-md,6px);background:transparent;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary,inherit);outline:none}
.advisor-seat-picker-viewport{display:flex;flex-direction:column;min-height:0;overflow-y:auto}
.advisor-seat-picker-group{padding:6px 7px 3px;font-size:11px;color:var(--dsw-alias-label-tertiary,rgba(127,127,127,.8))}
.advisor-seat-picker-row{display:flex;align-items:center;gap:6px;padding:5px 7px;border-radius:var(--dsw-radius-md,6px);cursor:pointer;font-size:12px;color:var(--dsw-alias-label-primary,inherit)}
.advisor-seat-picker-row-active{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.advisor-seat-picker-label{flex:0 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.advisor-seat-picker-detail{flex:1;min-width:0;font-size:11px;color:var(--dsw-alias-label-tertiary,rgba(127,127,127,.85));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.advisor-seat-picker-check{flex:none;margin-left:auto;width:14px;height:14px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;color:var(--dsw-alias-label-primary,inherit)}
.advisor-seat-picker-status{padding:7px 8px;font-size:12px;color:var(--dsw-alias-label-tertiary,rgba(127,127,127,.85))}
.advisor-seat-picker-error{display:flex;align-items:center;gap:6px;padding:5px 7px;font-size:11px;color:var(--dsw-alias-state-error-primary,#c33)}
.advisor-seat-picker-error-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.advisor-seat-picker-retry{flex:none;padding:2px 7px;border:0.5px solid var(--dsw-alias-border-inverted,rgba(127,127,127,.4));border-radius:var(--dsw-radius-sm,4px);background:transparent;font:inherit;font-size:11px;color:var(--dsw-alias-label-primary,inherit);cursor:pointer}
.advisor-seat-picker[aria-busy='true'] .advisor-seat-picker-row{pointer-events:none}
`

/**
 * Card geometry is inline on purpose: the card must not depend on the
 * `MenuSurface` classes whose positioning collided with the composer in 0.3,
 * and inline values beat any stylesheet override from themes or host CSS.
 */
const CARD_STYLE = {
  position: 'absolute',
  bottom: 'calc(100% + 4px)',
  left: 0,
  right: 0,
  zIndex: 100,
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  padding: 4,
  maxHeight: 'min(320px, 60vh)',
  overflow: 'hidden',
  border: '0.5px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25))',
  borderRadius: 'var(--dsw-radius-lg, 12px)',
  background: 'var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base, #ffffff))',
  color: 'var(--dsw-alias-label-primary, inherit)',
  boxShadow: 'var(--dsw-elevation-prominent, 0 12px 32px rgba(0,0,0,.18))',
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Render the picker only for the session whose open record matches.
 * @param {object} props - slot runtime props plus the injected controller/deps.
 */
export function AdvisorPickerOverlay(props) {
  const { picker } = props
  const open = useSyncExternalStore(picker.subscribe, picker.getSnapshot)
  const closeRef = useRef(props.closePicker)
  closeRef.current = props.closePicker
  useEffect(() => () => { closeRef.current(false) }, [])
  if (open === null) return null
  return <PickerCard key={open.seq} {...props} />
}

function PickerCard({ sessionId, closePicker, loadCatalog, runCommand, readCurrent, t }) {
  const [status, setStatus] = useState('loading')
  const [rows, setRows] = useState([])
  const [error, setError] = useState(null)
  const [appliedError, setAppliedError] = useState(null)
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const cardRef = useRef(null)
  const searchRef = useRef(null)
  const closeRef = useRef(closePicker)
  closeRef.current = closePicker

  const load = useCallback(async () => {
    setStatus('loading')
    setError(null)
    setAppliedError(null)
    try {
      const result = await loadPickerRows({ loadCatalog, readCurrent, sessionId, t })
      const selected = result.findIndex(row => row.active === true)
      setRows(result)
      setActive(selected >= 0 ? selected : 0)
      setStatus('ready')
    } catch (cause) {
      setError(messageOf(cause))
      setStatus('failed')
    }
  }, [loadCatalog, readCurrent, sessionId, t])

  useEffect(() => { void load() }, [load])
  useEffect(() => { searchRef.current?.focus() }, [])

  useEffect(() => {
    const onPointerDown = (event) => {
      const card = cardRef.current
      if (card !== null && event.target instanceof Node && card.contains(event.target)) return
      closeRef.current(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  const query = search.trim().toLocaleLowerCase()
  const filtered = useMemo(() => {
    if (query.length === 0) return rows
    return rows.filter((row) => {
      const haystack = [row.label, row.detail, row.group?.label, row.group?.name]
        .filter(value => typeof value === 'string')
        .join('\n')
        .toLocaleLowerCase()
      return haystack.includes(query)
    })
  }, [rows, query])

  const groups = useMemo(() => {
    const list = []
    for (let index = 0; index < filtered.length; index += 1) {
      const row = filtered[index]
      const key = row.group?.name ?? ''
      let group = list[list.length - 1]
      if (group === undefined || group.key !== key) {
        group = { key, label: row.group?.label ?? '', entries: [] }
        list.push(group)
      }
      group.entries.push({ row, index })
    }
    return list
  }, [filtered])

  const choose = useCallback(async (row) => {
    if (row === undefined || submitting) return
    setSubmitting(true)
    setAppliedError(null)
    try {
      await applyOption({ sessionId, optionId: row.id, runCommand })
      closeRef.current(true)
    } catch (cause) {
      setAppliedError(t('picker.failed', { message: messageOf(cause) }))
      setSubmitting(false)
    }
  }, [runCommand, sessionId, submitting, t])

  const onKeyDown = (event) => {
    if (event.target !== searchRef.current) return
    const count = filtered.length
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (count > 0) setActive(current => (current + 1) % count)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (count > 0) setActive(current => (current - 1 + count) % count)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      closeRef.current(true)
      return
    }
    if (event.key === 'Tab' && event.shiftKey) {
      event.preventDefault()
      closeRef.current(true)
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (status !== 'ready' || count === 0 || submitting) return
      event.preventDefault()
      void choose(filtered[Math.min(active, count - 1)])
    }
  }

  const current = filtered.length === 0 ? -1 : Math.min(active, filtered.length - 1)

  return (
    <div
      ref={cardRef}
      className="advisor-seat-picker"
      style={CARD_STYLE}
      role="dialog"
      aria-label={t('picker.aria')}
      aria-busy={submitting ? 'true' : undefined}
      onKeyDown={onKeyDown}
    >
      <style data-plugin="dsh-advisor-seat" data-plugin-css="dsh-advisor-seat/picker.css">{PICKER_CSS}</style>
      <input
        ref={searchRef}
        className="advisor-seat-picker-search"
        type="text"
        placeholder={t('search.placeholder')}
        aria-label={t('search.placeholder')}
        value={search}
        readOnly={submitting}
        onChange={(event) => {
          setSearch(event.currentTarget.value)
          setActive(0)
          setAppliedError(null)
        }}
      />
      {appliedError !== null && (
        <div className="advisor-seat-picker-error" role="alert">
          <span className="advisor-seat-picker-error-text">{appliedError}</span>
        </div>
      )}
      {status === 'loading' && <div className="advisor-seat-picker-status" role="status">{t('picker.loading')}</div>}
      {status === 'failed' && (
        <div className="advisor-seat-picker-error" role="alert">
          <span className="advisor-seat-picker-error-text">{error ?? t('picker.empty')}</span>
          <button type="button" className="advisor-seat-picker-retry" onClick={() => { void load() }}>{t('picker.retry')}</button>
        </div>
      )}
      {status === 'ready' && (
        <div className="advisor-seat-picker-viewport" role="listbox" aria-label={t('picker.listAria')}>
          {filtered.length === 0 && (
            <div className="advisor-seat-picker-status" role="status">{rows.length === 0 ? t('picker.empty') : t('search.noResults')}</div>
          )}
          {groups.map(group => (
            <div key={`group:${group.key}`}>
              {group.label.length > 0 && <div className="advisor-seat-picker-group">{group.label}</div>}
              {group.entries.map(({ row, index }) => (
                <div
                  key={row.id}
                  role="option"
                  aria-selected={index === current}
                  className={index === current ? 'advisor-seat-picker-row advisor-seat-picker-row-active' : 'advisor-seat-picker-row'}
                  onMouseDown={(event) => { event.preventDefault() }}
                  onMouseEnter={() => { setActive(index) }}
                  onClick={() => { void choose(row) }}
                >
                  <span className="advisor-seat-picker-label">{row.label}</span>
                  {typeof row.detail === 'string' && row.detail.length > 0 && (
                    <span className="advisor-seat-picker-detail">{row.detail}</span>
                  )}
                  <span className="advisor-seat-picker-check" aria-hidden="true">{row.active === true ? '✓' : ''}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
