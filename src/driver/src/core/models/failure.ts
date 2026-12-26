import { RideFailure } from './rides'
export function describe(error: unknown) {
  if (!(error instanceof RideFailure)) return 'Couldn’t refresh your shift. Try again.'
  switch (error.reason) {
    case 'expired':
      return 'Sign in again.'
    case 'conflict':
      return 'This ride has changed. Check the latest list.'
    case 'clock':
      return 'Check the date and time on this phone.'
    case 'corrupt':
      return 'Saved steps in phone storage are unreadable. Check with dispatch before setting them aside.'
    case 'storage':
      return 'Can’t save or read trip updates on this phone. Check storage and retry.'
    case 'shift':
      return 'Your shift changed. Refresh to reconnect.'
    case 'invalid':
      return 'The server returned an unexpected response. Refresh to check the ride.'
    case 'offline':
      return 'No connection. Refresh when you have a signal.'
    case 'unsupported':
      return 'This server doesn’t have the Driver rides update yet.'
    case 'forced':
      return 'Dispatch ended your shift. Go online again when you’re ready.'
    case 'busy':
      return 'Wait for the current update to finish.'
    case 'rejected':
      return error.detail || 'The server could not accept the request. Check with dispatch.'
    case 'server':
      return 'The service is unavailable. Please retry.'
  }
}
