import { runJob, type Job } from './jobs'

self.onmessage = (e: MessageEvent<Job>) => { self.postMessage(runJob(e.data)) }
