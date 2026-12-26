import postcss from 'postcss'
import { parseSync, Visitor } from 'rolldown/utils'
import { createBoundaryChecks } from '../../bin/boundaries.mjs'

export const { lintSource, lintTree, run } = createBoundaryChecks(import.meta.dirname, { parseSync, Visitor, postcss })
if (process.argv[1] === import.meta.filename) run()
