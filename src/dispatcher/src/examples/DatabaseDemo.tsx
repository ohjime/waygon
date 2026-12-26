import { useState, type ReactNode } from 'react'
import { useRepositories } from '../core/context.ts'

type Props<T> = {
  title: string
  description: string
  endpoint: string
  action: string
  run: () => Promise<T>
  children: (result: T) => ReactNode
}

function DatabaseDemo<T>({ title, description, endpoint, action, run, children }: Props<T>) {
  const [result, setResult] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function execute() {
    setPending(true)
    setResult(null)
    setError('')
    try {
      setResult(await run())
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The request failed.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="database">
      <code>{endpoint}</code>
      <h2>{title}</h2>
      <p>{description}</p>
      <div className="controls">
        <button onClick={execute} disabled={pending}>{pending ? 'Running…' : action}</button>
        <small>Local simulation · Sample data only</small>
      </div>
      {error && <p role="alert">{error} Try again.</p>}
      <div role="status" aria-busy={pending}>
        {result !== null && children(result)}
      </div>
    </div>
  )
}

export function NearbyDemo() {
  const { examples } = useRepositories()
  return (
    <DatabaseDemo
      title="Which drivers are within 5 km?"
      description="PostGIS checks three sample drivers against a pickup point, then returns the closest matches first."
      endpoint={'GET ' + examples.nearbyPath}
      action="Find nearby drivers"
      run={examples.nearby}
    >
      {drivers => (
        <>
          <h3>{drivers.length} drivers within 5 km</h3>
          <ul aria-label="Nearby drivers">
            {drivers.map(({ id, meters }) => (
              <li key={id}>
                <strong>{id}</strong>
                <meter aria-label={id + ' distance in metres'} min={0} max={5000} value={meters} />
                <span>{meters.toLocaleString('en-CA')} m</span>
              </li>
            ))}
          </ul>
          <small>Each bar spans 5 km. D3 is beyond that distance.</small>
        </>
      )}
    </DatabaseDemo>
  )
}

export function ClaimDemo() {
  const { examples } = useRepositories()
  return (
    <DatabaseDemo
      title="Who gets the ride?"
      description="D1 and D2 try to claim the same ride at the same time. Each run starts a fresh round. Only one claim can succeed."
      endpoint={'POST ' + examples.claimPath + '  {}'}
      action="Run claim race"
      run={examples.claim}
    >
      {({ winner, attempts }) => (
        <>
          <h3>{winner} won the claim</h3>
          <ul aria-label="Claim attempts">
            {attempts.map(({ driver, claimed }) => (
              <li key={driver}>
                <strong>{driver}</strong>
                <span className={claimed ? 'claimed' : ''}>{claimed ? 'Claimed' : 'Already taken'}</span>
              </li>
            ))}
          </ul>
          <small>Run the race again. The same driver can win twice.</small>
        </>
      )}
    </DatabaseDemo>
  )
}
