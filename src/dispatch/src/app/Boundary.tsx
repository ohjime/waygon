import {Component,type ReactNode} from 'react'

export class Boundary extends Component<{children:ReactNode},{failed:boolean}> {
 state={failed:false}
 static getDerivedStateFromError(){return {failed:true}}
 render(){
  if(!this.state.failed)return this.props.children
  return <main className="desk-body" role="alert">
   <h1>Dispatch couldn’t display this page</h1>
   <p>Reload and check recent work before submitting any changes again.</p>
   <button className="desk-primary" onClick={()=>location.assign('/')}>Reload Dispatch</button>
  </main>
 }
}
