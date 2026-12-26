type Cell = string | number | boolean | null | undefined

export function csv(rows: Cell[][]) {
  return (
    rows
      .map((row) =>
        row
          .map((value) => {
            const text = String(value ?? '')
            // Spreadsheet formula characters are untrusted data, even after whitespace.
            const escaped =
              typeof value === 'string' && /^[\s\u0000-\u001f\ufeff]*[=+@-]/u.test(text) ? "'" + text : text
            return '"' + escaped.replaceAll('"', '""') + '"'
          })
          .join(','),
      )
      .join('\r\n') + '\r\n'
  )
}

// Parse quoted commas, CRLF, escaped double quotes and embedded line breaks.
// Treat unmatched quotes or ragged rows as an error, never a shifted booking.
export function parseCSV(source: string) {
  const rows: string[][] = []
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false
  const text = source.replace(/^\ufeff/, '')
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === undefined) throw new Error('Closing quote missing.')
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
          closed = true
        }
      } else cell += ch
    } else if (ch === ',' || ch === '\n' || ch === '\r' || ch === undefined) {
      row.push(cell.trim())
      cell = ''
      closed = false
      if (ch !== ',') {
        if (row.some(Boolean)) {
          if (rows.length && row.length !== rows[0].length)
            throw new Error('Check the column count on row ' + (rows.length + 1) + '.')
          rows.push(row)
        }
        row = []
        if (ch === '\r' && text[i + 1] === '\n') i++
      }
    } else if (ch === '"' && cell === '' && !closed) quoted = true
    else if (ch === '"' || closed)
      throw new Error('Unexpected quote or trailing characters on row ' + (rows.length + 1) + '.')
    else cell += ch
  }
  return rows
}
