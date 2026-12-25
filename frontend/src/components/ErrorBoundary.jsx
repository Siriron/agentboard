import { Component } from 'react'

// A failed lazy import (most often a new deployment replaced the old files while the tab was open) or a render error
// must never leave a blank page. Without a boundary React unmounts the whole app.
const STALE = /dynamically imported module|Importing a module script failed|error loading dynamically|Unable to preload|Loading chunk/i
const KEY = 'ab:reloaded-at'

/** Reload once to pick up the new files. The time guard stops a reload loop when the network is simply down. */
function reloadOnce() {
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) || 0) < 60_000) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch { return false }
  window.location.reload()
  return true
}

export default class ErrorBoundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error) {
    console.error(error)
    if (!this.props.fallback && STALE.test(String(error?.message))) reloadOnce()
  }
  componentDidUpdate(prev) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }) }
  render() {
    if (!this.state.error) return this.props.children
    if (this.props.fallback) return this.props.fallback
    return (
      <div className="page" role="alert" style={{ padding: '48px var(--gutter)' }}>
        <h1>This page did not load</h1>
        <p>Check your connection, then reload. If you just sent a transaction, check your wallet before sending it again.</p>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
      </div>
    )
  }
}
