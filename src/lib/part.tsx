import { useEffect, useState, type ComponentType } from 'react'

/**
 * A part of the page whose code is downloaded on its own, so the page itself is there sooner.
 * `preload` fetches it ahead of need. When the download fails, a button asks for it again.
 */
export function part<P extends object>(name: string, box: string, load: () => Promise<{ default: ComponentType<P> }>) {
  let Ready: ComponentType<P> | null = null
  const fetchIt = () => load().then(m => { Ready = m.default })
  function Part(p: P) {
    const [tries, setTries] = useState(1)
    const [settled, setSettled] = useState(0) // the last try that is over
    useEffect(() => {
      let off = false
      const over = () => { if (!off) setSettled(tries) }
      if (Ready) over() // it came between drawing "Loading" and here
      else fetchIt().then(over, over)
      return () => { off = true }
    }, [tries])
    if (Ready) return <Ready {...p} />
    if (settled < tries) return <div className={box} role="status">Loading the {name}…</div>
    return (
      <div className={box} role="alert">
        <p>The {name} could not be downloaded. Check your connection.{' '}
          <button onClick={() => setTries(tries + 1)} className="py-1.5 font-semibold text-emerald-800 underline">Try again</button>
          {/* a new version of the site may have replaced the file: only a reload finds it */}
          {tries > 1 && <> or <button onClick={() => window.location.reload()} className="py-1.5 font-semibold text-emerald-800 underline">reload the page</button> (your address and trees are kept in the link)</>}
        </p>
      </div>
    )
  }
  /** Done when the download is over, whether or not it worked: a failed one is asked for again when the part is shown. */
  return Object.assign(Part, { preload: () => fetchIt().catch(() => {}) })
}
