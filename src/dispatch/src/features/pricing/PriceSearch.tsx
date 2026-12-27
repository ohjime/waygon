export function PriceSearch({
  label,
  value,
  change,
}: {
  label: string
  value: string
  change: (value: string) => void
}) {
  return (
    <label className="price-search">
      <input
        type="search"
        aria-label={label}
        placeholder={label + '...'}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <span>
        <svg
          width="15"
          height="15"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          aria-hidden="true"
        >
          <circle cx="8" cy="8" r="6" />
          <path d="M13 13l6 6" />
        </svg>
      </span>
    </label>
  )
}

export function Plus() {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="8" cy="8" r="8" />
      <path stroke="#419949" strokeWidth="2" d="M8 3v10M3 8h10" />
    </svg>
  )
}
