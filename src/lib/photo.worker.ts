// The photo worker: fits outlines and roads and finds pools and trees away from the page, so the map never freezes meanwhile.
import { unpackMosaic, type Mosaic, type PhotoData } from './imagery'
import { runRefineJob } from './photoFit'
import type { PhotoAnswer, PhotoJob } from './photoWorker'
import { findTrees } from './trees'

const post = (a: PhotoAnswer) => self.postMessage(a)
let photo: Mosaic | null = null // the last photo sent

self.onmessage = (e: MessageEvent<{ id: number; job: PhotoJob; photo?: PhotoData; last: boolean }>) => {
  const { id, job, last } = e.data
  try {
    if (e.data.photo) photo = unpackMosaic(e.data.photo)
    if (!photo) throw new Error('no photo')
    post({ id, result: job.kind === 'refine' ? runRefineJob(photo, job.input) : findTrees(photo, job.input) })
  } catch (err) {
    post({ id, error: (err as Error).message })
  }
  if (last) photo = null // 20 MB and the edge maps made from it
}
post({ ready: true })
