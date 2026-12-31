/**
 * The advisor row appended to the composer's model menu.
 *
 * It is a native `button[role="menuitem"]` so the model menu's keyboard
 * navigation (`button[role="menuitem"|"menuitemradio"|"switch"]:not(:disabled)`)
 * includes it. Clicking dismisses the menu and opens the shared popupSelect
 * shell for `/advisor`.
 */

const ROW_CSS = `
.advisor-seat-row-wrap{width:100%}
.advisor-seat-row{display:flex;align-items:center;gap:8px;width:100%;padding:6px 12px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;-webkit-tap-highlight-color:transparent}
.advisor-seat-row:hover{background:var(--dsw-alias-bg-hover,rgba(127,127,127,.12))}
.advisor-seat-row:focus-visible{outline:2px solid var(--dsw-alias-border-focus,#247bbf);outline-offset:-2px}
.advisor-seat-row:disabled{opacity:.5;cursor:default}
.advisor-seat-row-label{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-text-secondary,inherit);font-size:12px}
.advisor-seat-dot{flex:0 0 auto;width:7px;height:7px;border-radius:999px;background:var(--dsw-alias-text-tertiary,rgba(120,120,120,.45))}
.advisor-seat-dot-on{background:var(--dsw-alias-state-business-primary,#247bbf)}
`

/**
 * Model-menu advisor row.
 * @param {object} props - model-options slot runtime props plus the injected opener and translator.
 */
export function AdvisorMenuRow(props) {
  const { sessionId, locked, dismiss, openPicker, t } = props
  const useProjection = typeof props.useProjection === 'function' ? props.useProjection : () => undefined
  const useSession = typeof props.useSession === 'function' ? props.useSession : () => false
  const state = useProjection('advisorSeat')
  const addressedChild = useSession(snapshot => snapshot?.subagent !== null && snapshot?.subagent !== undefined)
  if (addressedChild === true) return null
  const enabled = state?.enabled === true
  const selection = enabled && typeof state.provider === 'string' && typeof state.model === 'string'
    ? `${state.provider}/${state.model}${typeof state.effort === 'string' && state.effort.length > 0 ? ` @ ${state.effort}` : ''}`
    : null
  const label = selection === null ? t('row.unset') : t('row.enabled', { selection })
  const open = () => {
    if (locked === true) return
    dismiss()
    openPicker(sessionId)
  }
  return (
    <div className="advisor-seat-row-wrap">
      <style data-plugin="dsh-advisor-seat" data-plugin-css="dsh-advisor-seat/row.css">{ROW_CSS}</style>
      <button
        type="button"
        role="menuitem"
        className="advisor-seat-row"
        disabled={locked === true}
        title={t('row.tooltip')}
        aria-haspopup="dialog"
        onClick={open}
      >
        <span className="advisor-seat-row-label">{label}</span>
        <span className={enabled ? 'advisor-seat-dot advisor-seat-dot-on' : 'advisor-seat-dot'} aria-hidden="true" />
      </button>
    </div>
  )
}
