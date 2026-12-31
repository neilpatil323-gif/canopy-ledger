// The page's side of the photo worker (photo.worker.ts).
import { packMosaic, type Mosaic, type PhotoData } from './imagery'
import type { RefineAnswer, RefineJob } from './photoFit'
import type { DetectedTree, TreeJob } from './trees'

export type PhotoJob = { kind: 'refine'; input: RefineJob } | { kind: 'trees'; input: TreeJob }
export type PhotoAnswer = { ready: true } | { id: number; result: RefineAnswer | DetectedTree[] } | { id: number; error: string }

const START_MS = 5000 // the worker's own script may stall or fail to load too
let started: Promise<Worker | null> | undefined
let held: Mosaic | null = null // the photo the worker has now
let nextId = 0
const waiting = new Map<number, { resolve: (r: never) => void; reject: (e: Error) => void }>()

/** Start the worker (once). Resolves to null where there is none, or when it did not start. */
export function startPhotoWorker(): Promise<Worker | null> {
  return started ??= new Promise(resolve => {
    if (typeof Worker === 'undefined') { resolve(null); return }
    let w: Worker
    try { w = new Worker(new URL('./photo.worker.ts', import.meta.url), { type: 'module' }) } catch { resolve(null); return }
    const lost = () => { // never came up, or crashed: the page does this work itself, now and from here on
      clearTimeout(timer); w.terminate(); held = null
      started = Promise.resolve(null); resolve(null)
      for (const j of waiting.values()) j.reject(new Error('The photo worker stopped.'))
      waiting.clear()
    }
    const timer = setTimeout(lost, START_MS)
    w.onerror = lost
    w.onmessage = (e: MessageEvent<PhotoAnswer>) => {
      const a = e.data
      if ('ready' in a) { clearTimeout(timer); resolve(w); return }
      const j = waiting.get(a.id)
      waiting.delete(a.id)
      if ('error' in a) j?.reject(new Error(a.error)); else j?.resolve(a.result as never)
    }
  })
}

/** Run a job in the worker; rejects when that is not possible. `last`: the worker may forget the photo afterwards. */
export async function runInWorker<K extends PhotoJob['kind']>(m: Mosaic, job: Extract<PhotoJob, { kind: K }>, last = false): Promise<K extends 'refine' ? RefineAnswer : DetectedTree[]> {
  const w = await startPhotoWorker()
  if (!w) throw new Error('no photo worker')
  const id = nextId++, photo: PhotoData | undefined = held === m ? undefined : packMosaic(m)
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    w.postMessage({ id, job, photo, last }, photo ? [photo.img.data.buffer] : [])
    held = last ? null : m
  })
}
