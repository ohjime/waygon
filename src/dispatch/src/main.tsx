import { createRoot } from 'react-dom/client'
import { App } from './app/App.tsx'
import { createRepositories } from './app/bootstrap.ts'

const repositories = createRepositories()
createRoot(document.getElementById('root')!).render(<App repositories={repositories} />)
