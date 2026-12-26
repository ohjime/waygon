import type { Send } from '../core/clients/http'
import { createExamplesProvider } from '../core/providers/examples'
import { createExamplesRepository } from '../core/repositories/examples'
export { Examples } from '../examples/Examples'
export { createMockClient } from '../core/clients/mock'

export const examples = (send: Send) => createExamplesRepository(createExamplesProvider(send))
