/**
 * jobs.svelte.js - the session job store (redesign plan U3, ia.md G4, design-system §4.18).
 *
 * A job wraps one long simulation (optimiser, duel, Drop Check, batch, Oblivion scan). It lives in
 * module state, not in a page, so it survives navigation; a reload ends running jobs. Not persisted,
 * except an opt-in IndexedDB copy of cancelled jobs' checkpoints so a reload can offer Resume.
 *
 * Status: queued -> running -> finished | failed | cancelled (| skipped, set by the caller for a
 * job that was not run, with a reason). At most MAX_RUNNING jobs run; the rest wait queued.
 *
 * Cancel is soft (plan A.10): the task posts its checkpoint, then resolves `aborted: true`; the job
 * becomes `cancelled`, keeps the checkpoint and the best-so-far result, and can be resumed: the same
 * request is re-run with `request.resumeFrom = checkpoint`, which the task guarantees equals an
 * uninterrupted run. A Cancel that arrives after the task completed (result not `aborted`) settles as
 * `finished` with the full result. Retry (failed) re-runs from scratch.
 *
 * Staleness: `signature` = characterKey + preset + inputs, taken when the job starts. The caller
 * may pass `currentSignature()` (reading reactive state); `isStale(job)` is true once it differs,
 * so a result computed for an edited preset is marked, never silently shown as current.
 */
import { runOptimizerTask, jobWorkers } from './optimizerClient.js';
import { go } from './router.svelte.js';
import { notify, dismissKey } from './notify.svelte.js';
import { createCheckpointDb, readFlag, writeFlag } from './jobCheckpoints.js';

export const MAX_RUNNING = 2;

/** Staleness signature: one string out of the three parts the plan names. */
export function jobSignature({ characterKey = '', presetId = '', inputs = '' } = {}) {
  return JSON.stringify([characterKey, presetId, inputs]);
}

// Unique across sessions: a saved checkpoint is keyed by its job's id, so a counter restarting at 1 would collide.
const newId = () => `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
// tool -> hook for every finished job of that tool, restored ones included (those have no `onFinish`). Registered at
// module load by the page that owns the tool, so __resetJobs keeps it.
const toolFinishHooks = new Map();
let jobs = $state([]);
let persistCheckpoints = $state(readFlag());
let runner = runOptimizerTask;
// (job) => current signature | null, for jobs restored after a reload. Registered by the shell (the job
// store may not import pages or the roster store); null means the job's inputs no longer exist.
let restoredResolver = null;
let db = createCheckpointDb();
const handles = new Map(); // id -> {cancel}
// id -> an Optimiser run's full debug log (simulation.md §Debug log). Kept out of the reactive job, whose
// result keeps only the log's summary: up to millions of rows must not be proxied or persisted.
const debugLogs = new Map();

const find = (id) => jobs.find((j) => j.id === id);
const plain = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

function pump() {
  let running = jobs.filter((j) => j.status === 'running').length;
  for (const job of jobs) {
    if (running >= MAX_RUNNING) break;
    if (job.status === 'queued') {
      launch(job.id);
      running++;
    }
  }
}

function launch(id) {
  const job = find(id);
  job.status = 'running';
  job.startedAt = Date.now();
  job.endedAt = null;
  job.error = null;
  job.progress = null;
  job.progressAt = null;
  job.cancelRequested = false;
  job.finishRequested = false;
  // The pool size is fixed when the job starts (a changed CPU profile applies to the next job) and shown in the tray.
  job.workers = Number.isInteger(job.request.workers) && job.request.workers >= 1 ? job.request.workers : jobWorkers();
  const request = { ...job.request, workers: job.workers, ...(job.resumeFrom ? { resumeFrom: job.resumeFrom } : {}) };
  let handle;
  try {
    handle = runner(request, {
      onProgress: (p) => {
        const j = find(id);
        if (!j) return;
        j.progress = p;
        // when the last report arrived: the run's sign of life on screen (ui/RunPulse.svelte)
        j.progressAt = Date.now();
      },
      onCheckpoint: (cp) => {
        const j = find(id);
        if (j) j.checkpoint = plain(cp);
      },
    });
  } catch (err) {
    settle(id, 'failed', { error: err });
    return;
  }
  handles.set(id, handle);
  handle.promise.then(
    // Only the task's own `aborted` makes a job cancelled: a Cancel that lands after the work was done
    // still returns the full result, and that is kept as a normal finish (decision C6).
    (result) => settle(id, result?.aborted ? 'cancelled' : 'finished', { result }),
    (error) => settle(id, 'failed', { error }),
  );
}

function settle(id, status, { result, error } = {}) {
  handles.delete(id);
  const job = find(id);
  if (!job || job.status !== 'running') return;
  dismissKey(id);
  job.status = status;
  job.endedAt = Date.now();
  if (result?.debug) {
    const { builds, fights, ...light } = result.debug;
    debugLogs.set(id, result.debug);
    result = { ...result, debug: light };
  }
  if (result !== undefined) job.result = result;
  if (error) job.error = error instanceof Error ? error.message : String(error);
  if (status === 'finished') {
    job.checkpoint = null;
    job.resumeFrom = null;
    for (const hook of [job.onFinish, toolFinishHooks.get(job.tool)]) {
      try {
        hook?.(job);
      } catch {
        // a failing hook must not unsettle the job
      }
    }
  }
  if (status === 'cancelled' && persistCheckpoints && job.checkpoint) saveCheckpoint(job);
  else void db.remove(id);
  pump();
}

function saveCheckpoint(job) {
  void db.put({
    id: job.id,
    tool: job.tool,
    title: job.title,
    context: job.context,
    request: job.request,
    meta: job.meta,
    signature: job.signature,
    openRoute: job.openRoute,
    checkpoint: job.checkpoint,
    at: job.endedAt,
  });
}

/**
 * @param {{ tool: string, title: string, context?: string, request: object, meta?: object, signature?: string,
 *   currentSignature?: () => string, openRoute?: string, notice?: string,
 *   summarize?: (result) => Array<{tone?: string, text: string}>, onFinish?: (job) => void }} spec
 * `onFinish` runs once when the job finishes (not when it is cancelled or fails). `meta` is plain data the
 * saved checkpoint keeps so a restored job's signature can be recomputed (setRestoredSignatureResolver).
 * @returns {string} the job id
 */
export function startJob(spec) {
  const job = {
    id: newId(),
    tool: spec.tool,
    title: spec.title,
    context: spec.context ?? '',
    request: plain(spec.request),
    signature: spec.signature ?? null,
    currentSignature: spec.currentSignature ?? null,
    meta: plain(spec.meta),
    openRoute: spec.openRoute ?? null,
    summarize: spec.summarize ?? null,
    onFinish: spec.onFinish ?? null,
    workers: null,
    status: 'queued',
    progress: null,
    progressAt: null,
    result: null,
    error: null,
    checkpoint: null,
    resumeFrom: null,
    cancelRequested: false,
    finishRequested: false,
    interrupted: false,
    queuedAt: Date.now(),
    startedAt: null,
    endedAt: null,
  };
  jobs.push(job);
  // The "started" note belongs to the job: it goes when the job settles.
  if (spec.notice) notify(spec.notice, { kind: 'info', key: job.id });
  pump();
  return job.id;
}

/** Run `fn(job)` each time a job of `tool` finishes, wherever the user is; a restored job too. */
export function setToolFinishHook(tool, fn) {
  toolFinishHooks.set(tool, fn);
}

/** Soft cancel. A queued job is cancelled at once (nothing to checkpoint). */
export function cancelJob(id) {
  const job = find(id);
  if (!job) return;
  if (job.status === 'queued') {
    job.status = 'cancelled';
    job.endedAt = Date.now();
  } else if (job.status === 'running' && !job.cancelRequested) {
    job.cancelRequested = true;
    handles.get(id)?.cancel();
  }
}

/**
 * Stop early: a running optimiser job ends its search at the next check and finishes normally
 * (Minimise and confirm still run). Other tasks ignore it.
 */
export function finishJob(id) {
  const job = find(id);
  if (!job || job.status !== 'running' || job.cancelRequested || job.finishRequested) return;
  job.finishRequested = true;
  handles.get(id)?.finish?.();
}

/** Resume a cancelled job from its checkpoint (or from scratch when it has none). */
export function resumeJob(id) {
  const job = find(id);
  if (!job || job.status !== 'cancelled') return;
  job.resumeFrom = job.checkpoint ? plain(job.checkpoint) : null;
  job.interrupted = false;
  // the cancelled result ("Cancelled. Resume to...") must not stay on screen while the run continues
  job.result = null;
  job.status = 'queued';
  pump();
}

/** Re-run a failed job from scratch. */
export function retryJob(id) {
  const job = find(id);
  if (!job || job.status !== 'failed') return;
  job.resumeFrom = null;
  job.checkpoint = null;
  job.status = 'queued';
  pump();
}

export function dismissJob(id) {
  const job = find(id);
  if (!job || job.status === 'running') return;
  jobs = jobs.filter((j) => j.id !== id);
  debugLogs.delete(id);
  void db.remove(id);
}

/** A job's full debug log (header, summary, build and fight rows), or null when its run kept none. */
export const jobDebugLog = (id) => debugLogs.get(id) ?? null;

export function clearFinished() {
  for (const j of jobs.filter((x) => x.status !== 'running' && x.status !== 'queued')) {
    void db.remove(j.id);
    debugLogs.delete(j.id);
  }
  jobs = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
}

/** Navigate to the page that shows the job's result. */
export function openResult(id) {
  const job = find(id);
  if (job?.openRoute) go(job.openRoute);
}

export function isStale(job) {
  if (!job.currentSignature || job.signature == null) return false;
  return job.currentSignature() !== job.signature;
}

/** Phase counts of the latest progress report (A.10 `phases`), or null before the first one. */
export function progressOf(job) {
  const phases = job.progress?.phases;
  if (!Array.isArray(phases) || phases.length === 0) return null;
  return { phases, done: phases.filter((p) => p.state === 'done').length, total: phases.length };
}

export function summaryOf(job) {
  if (job.status !== 'finished' || !job.summarize) return [];
  try {
    return job.summarize(job.result) ?? [];
  } catch {
    return [];
  }
}

export function setPersistCheckpoints(on) {
  persistCheckpoints = !!on;
  writeFlag(persistCheckpoints);
  if (persistCheckpoints) {
    for (const j of jobs) if (j.status === 'cancelled' && j.checkpoint) saveCheckpoint(j);
  }
}

const restoredJob = (recordId) => jobs.find((j) => j.restoredFrom === recordId);

/**
 * Register how a restored job's current signature is computed: `fn(job)` reads job.tool, job.request,
 * job.meta and job.signature and returns the signature the same run would get now, or null when its
 * character or preset no longer exists (that counts as stale).
 */
export function setRestoredSignatureResolver(fn) {
  restoredResolver = typeof fn === 'function' ? fn : null;
}

/** Offer Resume for checkpoints saved before a reload (call once at start-up when enabled). */
export async function restoreInterrupted() {
  if (!persistCheckpoints) return 0;
  const records = await db.all();
  let n = 0;
  for (const r of records ?? []) {
    if (!r?.request || jobs.some((j) => j.id === r.id)) continue;
    jobs.push({
      id: r.id, // the record's own key, so dismissing or finishing the job removes that record
      restoredFrom: r.id,
      tool: r.tool,
      title: r.title,
      context: r.context ?? '',
      request: r.request,
      meta: r.meta ?? null,
      signature: r.signature ?? null,
      // Lazy, so a resolver registered after the restore still applies. Without one the job cannot be
      // judged and counts as current.
      currentSignature: () => (restoredResolver ? restoredResolver(restoredJob(r.id)) : r.signature ?? null),
      openRoute: r.openRoute ?? null,
      summarize: null,
      onFinish: null,
      workers: null,
      status: 'cancelled',
      progress: null,
      progressAt: null,
      result: null,
      error: null,
      checkpoint: r.checkpoint ?? null,
      resumeFrom: null,
      cancelRequested: false,
      finishRequested: false,
      interrupted: true,
      queuedAt: r.at ?? Date.now(),
      startedAt: null,
      endedAt: r.at ?? Date.now(),
    });
    n++;
  }
  return n;
}

export const jobsStore = {
  get list() {
    return jobs;
  },
  // A job whose Cancel was pressed no longer counts: it only winds down (posts its checkpoint) until the
  // worker answers, and the Jobs pill must drop at once.
  get running() {
    return jobs.filter((j) => j.status === 'running' && !j.cancelRequested).length;
  },
  get active() {
    return jobs.filter((j) => (j.status === 'running' && !j.cancelRequested) || j.status === 'queued').length;
  },
  get persistCheckpoints() {
    return persistCheckpoints;
  },
};

/** Test seam: swap the runner / checkpoint db and clear all state. */
export function __resetJobs({ run = runOptimizerTask, checkpointDb = createCheckpointDb(), persist = false } = {}) {
  for (const h of handles.values()) h.cancel?.();
  handles.clear();
  debugLogs.clear();
  jobs = [];
  runner = run;
  restoredResolver = null;
  db = checkpointDb;
  persistCheckpoints = persist;
}
