// Runs the heavy shade work off the page's main thread, one job at a time and the most urgent first.
import { runJob, type Job, type Result, type Results } from './jobs'

const RANK = { plan: 0, best: 1, spot: 2 }
type Task = { job: Job; done: (r: Result) => void; off?: boolean }
const waiting: Task[] = []
let running: Task | null = null
let worker: Worker | null | undefined // null = workers do not work here

/** Queue a job; the returned function drops it (its answer is no longer wanted). */
export function background<K extends Job['kind']>(job: Extract<Job, { kind: K }>, done: (r: Results[K]) => void): () => void {
  const task: Task = { job, done: done as Task['done'] }
  waiting.push(task)
  waiting.sort((a, b) => RANK[a.job.kind] - RANK[b.job.kind]) // stable: equal jobs keep their order
  next()
  return () => { task.off = true; const i = waiting.indexOf(task); if (i >= 0) waiting.splice(i, 1) }
}

function next() {
  if (running || !waiting.length) return
  running = waiting.shift()!
  if (worker === undefined) {
    try {
      worker = new Worker(new URL('./background.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e: MessageEvent<Result>) => finish(e.data)
      worker.onerror = () => { worker?.terminate(); worker = null; if (running) setTimeout(here) } // could not start: do the work on the page instead
    } catch { worker = null }
  }
  if (worker) worker.postMessage(running.job)
  else setTimeout(here)
}
function here() {
  if (!running) return
  let r: Result
  try { r = runJob(running.job) } catch (err) { running = null; setTimeout(next); throw err }
  finish(r)
}
function finish(r: Result) {
  const t = running
  running = null
  next()
  if (t && !t.off) t.done(r)
}
