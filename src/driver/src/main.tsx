import { registerRootComponent } from 'expo'
import { App } from './app/App'
import { createRepositories } from './app/bootstrap'

const repositories = createRepositories()

function Root() {
  return <App repositories={repositories} />
}

registerRootComponent(Root)
