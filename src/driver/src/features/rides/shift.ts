import { describe } from '../../core/models/failure'
import type { Adjustment, ChangeTrip, Permissions } from '../../core/models/driver'
import {
  currentPlaces,
  nextStage,
  placeLifetime,
  RideFailure,
  type Fix,
  type Job,
  type Notice,
  type Presence,
  type Progress,
  type Ride,
} from '../../core/models/rides'
import type { Blocked, RideRepository } from '../../core/repositories/rides'

export type ShiftState = {
  active: boolean
  connected: boolean
  busy: boolean
  recording: boolean
  ending: boolean
  expired: boolean
  error: string
  corrupt: boolean
  needsRefresh: string[]
  mine: Ride[]
  available: Job[]
  notices: Notice[]
  queue: Progress[]
  blocked: Blocked[]
  driverId?: string
  permissions?: Permissions
  saving?: string
  updatedAt?: number
}

function idle(): ShiftState {
  return {
    active: false,
    connected: false,
    busy: false,
    recording: false,
    ending: false,
    expired: false,
    error: '',
    corrupt: false,
    needsRefresh: [],
    mine: [],
    available: [],
    notices: [],
    queue: [],
    blocked: [],
  }
}

// A refresh may have started before a local tap. Overlay only steps that
// follow the same confirmed ride revision, never a cancellation or reassignment.
function applySteps(rides: Ride[], queue: Progress[], blocked: Blocked[], markEnRoute = true) {
  return rides.map((ride) => {
    if (blocked.some((b) => b.id === ride.id && b.reason !== 'retry')) return ride
    for (const item of queue) {
      if (
        item.id === ride.id &&
        item.version === ride.version &&
        item.progress === nextStage(ride.progress, markEnRoute)
      ) {
        ride = {
          ...ride,
          version: item.version + 1,
          progress: item.progress,
          ...(item.progress === 'completed' ? { googlePlacePoints: undefined } : {}),
        }
      }
    }
    return ride
  })
}

// Only a server receipt may advance the confirmed revision. A refresh
// failure must not undo a confirmed stop, edit, release or close.
function afterChange(ride: Ride, change?: ChangeTrip): Ride[] {
  const version = ride.version + 1
  if (change?.action === 'stop') return [{ ...ride, version, stopsDone: ride.stopsDone + 1 }]
  if (change?.action !== 'update') return []
  const destination = change.destination.trim()
  const moved = ride.destination !== destination
  const itineraryChanged = moved || JSON.stringify(ride.stops ?? []) !== JSON.stringify(change.stops)
  return [
    {
      ...ride,
      version,
      destination,
      driverNotes: change.notes,
      stops: change.stops,
      reviewFare: ride.reviewFare || itineraryChanged,
      // A confirmed edit can outlive its follow-up read on a weak connection.
      // Do not display the previous itinerary's estimates during that gap.
      ...(itineraryChanged ? { distanceMeters: 0, durationMinutes: 0 } : {}),
      ...(moved ? { destinationPoint: undefined, destinationPlaceId: undefined, importedDestinationHint: undefined } : {}),
    },
  ]
}

export function createShift(repository: RideRepository) {
  let state = idle()
  const listeners = new Set<() => void>()
  let session: Presence | null = null
  let confirmed: Ride[] = []
  let expiry: ReturnType<typeof setTimeout> | undefined
  let lastPresence: Presence | null = null
  let owner = ''
  let position: Fix | undefined
  let received: string[] = []
  let running: Promise<void> | undefined
  let recording: Promise<void> | undefined
  let stopping: Promise<void> | undefined
  let followUp = false
  let generation = 0

  function publish(patch: Partial<ShiftState>) {
    state = { ...state, ...patch }
    listeners.forEach((listener) => listener())
  }

  // A phone can be offline with the ride open for longer than a cache entry
  // lives. Schedule one deadline for the board, independent of network reads.
  function checkPlaces() {
    clearTimeout(expiry)
    const now = Date.now()
    let next = Infinity
    let changed = false
    confirmed = confirmed.map((ride) => {
      const kept = currentPlaces(ride, now)
      if (kept !== ride) changed = true
      for (const pin of kept.googlePlacePoints ?? []) {
        next = Math.min(next, Date.parse(pin.fetchedAt) + placeLifetime)
      }
      return kept
    })
    // The full 28 days exceed the maximum signed 32-bit timer delay.
    if (Number.isFinite(next)) expiry = setTimeout(expirePlaces, Math.min(next - now, 2_147_483_647))
    return changed
  }

  function expirePlaces() {
    if (checkPlaces()) {
      publish({ mine: applySteps(confirmed, state.queue, state.blocked, state.permissions?.markEnRoute) })
    }
  }

  function reset(expired = false) {
    generation++
    clearTimeout(expiry)
    session = lastPresence = null
    confirmed = []
    owner = ''
    received = []
    position = undefined
    followUp = false
    running = recording = stopping = undefined
    state = idle()
    publish({ expired })
  }

  async function sync(token: number, explicitStart = false) {
    const active = () => token === generation && !state.ending
    if (position && Date.now() - Date.parse(position.sampledAt) > 120_000) position = undefined
    const presence = await repository.presence(session, true, received, position, owner, explicitStart)
    if (token !== generation) return
    owner = presence.driverId
    session = lastPresence = presence
    received = []
    if (!active()) return
    const blocked = await repository.flush(owner, active, (queue, problems, receipt) => {
      if (receipt) confirmed = applySteps(confirmed, [receipt], [], state.permissions?.markEnRoute)
      publish({
        queue,
        blocked: problems,
        mine: applySteps(confirmed, queue, problems, state.permissions?.markEnRoute),
      })
    })
    if (!active()) return
    const work = await repository.work(owner)
    if (!active()) return
    const queue = await repository.loadQueue(owner)
    if (!active()) return
    confirmed = work.mine
    checkPlaces()
    session = lastPresence = { driverId: owner, presenceVersion: work.presenceVersion }
    received = work.notices.map((n) => n.id)
    const notices = new Map(state.notices.map((n) => [n.rideId, n]))
    for (const notice of work.notices) notices.set(notice.rideId, notice)
    publish({
      active: true,
      connected: true,
      corrupt: false,
      needsRefresh: [],
      error: '',
      queue,
      blocked,
      driverId: owner,
      permissions: work.permissions,
      mine: applySteps(confirmed, queue, blocked, work.permissions.markEnRoute),
      available: work.available,
      notices: [...notices.values()],
      updatedAt: Date.now(),
    })
  }

  // At most one network operation at a time. New location changes or durable
  // taps during that request trigger a single follow-up, including a GPS clear.
  function run(task: (token: number) => Promise<void>) {
    if (running || state.ending || state.expired) return Promise.resolve()
    const token = generation
    publish({ busy: true })
    running = task(token)
      .catch(async (error) => {
        if (token !== generation) return
        if (error instanceof RideFailure && error.reason === 'conflict' && !state.ending) {
          try {
            await sync(token)
            if (token === generation) publish({ error: describe(error) })
            return
          } catch (failure) {
            if (token !== generation) return
            error = failure
          }
        }
        if (error instanceof RideFailure && error.reason === 'shift' && owner && !state.ending) {
          try {
            await repository.checkSession(owner)
          } catch (failure) {
            error = failure
          }
          if (token !== generation) return
        }
        if (error instanceof RideFailure && error.reason === 'expired') {
          reset(true)
          return
        }
        if (error instanceof RideFailure && error.reason === 'forced') {
          reset()
          publish({ error: describe(error) })
          return
        }
        // A heartbeat may have committed. Re-read its version on retry or stop.
        session = null
        publish({
          active: !!owner,
          driverId: owner || undefined,
          connected: false,
          error: describe(error),
          corrupt: error instanceof RideFailure && error.reason === 'corrupt',
        })
      })
      .finally(() => {
        if (token !== generation) return
        running = undefined
        if (state.ending) return
        if (followUp && state.active) {
          followUp = false
          return run(sync)
        }
        publish({ busy: false })
      })
    return running
  }

  function stop() {
    if (stopping) return stopping
    const token = generation
    publish({ ending: true, busy: true })
    stopping = Promise.all([running, recording])
      .then(async () => {
        if (owner && token === generation) {
          try {
            // Use the last confirmed session on signal loss. A stale version
            // cannot close a newer session and no second read is necessary.
            await repository.presence(lastPresence, false, received, undefined, owner)
          } catch {
            /* Without further heartbeats the shift expires after 45s. */
          }
        }
      })
      .finally(() => {
        if (token === generation) reset()
      })
    return stopping
  }

  function advance(ride: Ride) {
    const current = state.mine.find((item) => item.id === ride.id)
    if (
      state.ending ||
      state.saving === ride.id ||
      state.needsRefresh.includes(ride.id) ||
      state.corrupt ||
      recording ||
      !owner ||
      !current ||
      current.version !== ride.version ||
      !nextStage(current.progress) ||
      state.blocked.some((b) => b.id === ride.id && b.reason !== 'retry')
    ) {
      return Promise.resolve()
    }
    const token = generation
    publish({ recording: true })
    recording = repository
      .stage(owner, current, state.permissions?.markEnRoute)
      .then((queue) => {
        if (token === generation)
          publish({ queue, mine: applySteps(state.mine, queue, state.blocked, state.permissions?.markEnRoute) })
      })
      .catch((error) => {
        if (token === generation)
          publish({
            error: describe(error),
            connected: false,
            corrupt: error instanceof RideFailure && error.reason === 'corrupt',
          })
      })
      .finally(() => {
        if (token !== generation) return
        recording = undefined
        publish({ recording: false })
      })
    return recording.then(() => {
      if (token !== generation || state.ending) return
      if (running) followUp = true
      else if (state.connected) return run(sync)
    })
  }

  function validate(item: Job, mine: boolean) {
    if (!state.connected || !session) throw new RideFailure('offline')
    if (
      state.ending ||
      state.expired ||
      recording ||
      state.corrupt ||
      state.needsRefresh.includes(item.id) ||
      state.queue.some((p) => p.id === item.id)
    )
      throw new RideFailure('busy')
    if (!(mine ? state.mine : state.available).some((r) => r.id === item.id && r.version === item.version))
      throw new RideFailure('conflict')
  }

  // Claims, edits and closing require a fresh connection. Failed writes do
  // not enter the offline queue. The UI can retry with the very same key.
  async function onlineAction(
    item: Job,
    mine: boolean,
    send: (driver: string) => Promise<void>,
    change?: ChangeTrip,
  ) {
    const current = generation
    if (state.saving || state.ending) return false
    if (running) await running
    if (current !== generation || state.ending) return false
    try {
      if (running || state.saving) throw new RideFailure('busy')
      validate(item, mine)
    } catch (error) {
      if (state.active) publish({ error: describe(error) })
      return false
    }
    let saved = false
    let problem = ''
    publish({ saving: item.id })
    await run(async (token) => {
      try {
        await send(owner)
        saved = true
        if (token !== generation) return
        if (mine) {
          confirmed = confirmed.flatMap((r) => (r.id === item.id ? afterChange(r, change) : [r]))
          checkPlaces()
          publish({ mine: applySteps(confirmed, state.queue, state.blocked, state.permissions?.markEnRoute) })
        } else publish({ available: state.available.filter((r) => r.id !== item.id) })
      } catch (error) {
        if (token !== generation) return
        problem = describe(error)
        if (error instanceof RideFailure && error.reason === 'rejected') return
        if (mine) publish({ needsRefresh: [...state.needsRefresh, item.id] })
        throw error
      }
      if (generation === token && !state.ending) await sync(token)
    })
    if (current !== generation) return false
    publish({ saving: undefined, ...(problem ? { error: problem } : {}) })
    return saved
  }

  return {
    subscribe(callback: () => void) {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },
    snapshot: () => state,
    expirePlaces,
    start: () => (state.active ? Promise.resolve() : run((token) => sync(token, true))),
    refresh: () => (state.active ? run(sync) : Promise.resolve()),
    quarantine: () =>
      run(async (token) => {
        if (!state.corrupt || state.active) return
        await repository.quarantine()
        if (token === generation)
          publish({
            corrupt: false,
            error: 'Unreadable steps were saved separately on this phone. Go online to reload your rides.',
          })
      }),
    advance,
    stop,
    reset,
    claim: (job: Job, requestId?: string) =>
      onlineAction(job, false, (id) => repository.claim(job, id, requestId)),
    close: (ride: Ride, adjustments?: Adjustment, requestId?: string) =>
      onlineAction(ride, true, (id) => repository.close(ride, id, adjustments, requestId)),
    change: (ride: Ride, change: ChangeTrip, requestId: string) =>
      onlineAction(ride, true, (id) => repository.change(ride, id, change, requestId), change),
    requestId: repository.requestId,
    async preview(ride: Ride, adjustments: Adjustment) {
      validate(ride, true)
      const current = generation
      try {
        const result = await repository.preview(ride, owner, adjustments)
        if (current !== generation) throw new RideFailure('shift')
        validate(ride, true)
        return result
      } catch (error) {
        if (current === generation && error instanceof RideFailure && error.reason === 'expired') reset(true)
        throw error
      }
    },
    async discard(id: string) {
      const current = generation
      if (running) await running
      if (current !== generation || state.ending) return
      return run(async (token) => {
        if (!state.blocked.some((b) => b.id === id && b.reason !== 'retry') || !owner) return
        const queue = await repository.discard(owner, id)
        if (generation !== token) return
        const blocked = state.blocked.filter((b) => b.id !== id)
        publish({
          queue,
          blocked,
          mine: applySteps(confirmed, queue, blocked, state.permissions?.markEnRoute),
          needsRefresh: [...state.needsRefresh, id],
        })
        if (!state.ending) await sync(token)
      })
    },
    dismiss: () => publish({ notices: [] }),
    watch: repository.watch,
    allowLocation: repository.allowLocation,
    locate(fix?: Fix) {
      if (state.ending || !state.active) return Promise.resolve()
      position = fix
      if (running) {
        followUp = true
        return running
      }
      return run(sync)
    },
  }
}

export type Shift = ReturnType<typeof createShift>
