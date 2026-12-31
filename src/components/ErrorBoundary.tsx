import { Component, type ReactNode } from 'react'

/** Reload without the changed assumptions (`a=`); the address and the trees stay in the link. */
function reloadWithDefaults() {
  const url = new URL(window.location.href)
  url.searchParams.delete('a')
  window.history.replaceState(null, '', url)
  window.location.reload()
}

/** A message instead of a white page when something in the app fails while drawing. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main role="alert" className="flex min-h-svh items-center justify-center bg-stone-50 p-5">
        <div className="max-w-md rounded-2xl border border-stone-200/80 bg-white p-6 shadow-card">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-stone-900">Something went wrong</h1>
          <p className="mt-2 text-sm leading-relaxed text-stone-700">The page could not be shown. One of the changed assumptions may be the cause. Reload with the normal assumptions; the address and trees in your link are kept.</p>
          <button onClick={reloadWithDefaults} className="mt-4 w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900">Reload with normal assumptions</button>
          {/* in case the trees or the address in the link are the cause */}
          <a href={window.location.pathname} className="mt-3 block text-center text-sm font-medium text-emerald-800 hover:underline">Or start again with the demo house</a>
        </div>
      </main>
    )
  }
}
