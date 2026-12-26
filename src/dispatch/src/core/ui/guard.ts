import {useLayoutEffect} from 'react'
import type {SyntheticEvent} from 'react'

// Only a marker survives a session change. Never persist a draft, a
// passenger contact, an idempotency key or a previous operator's details.
const guards=new Map<symbol,'dirty'|'busy'|'uncertain'>()
const marker='waygon.check-saved-work'
export function useDraftGuard(dirty:boolean,busy=false,uncertain=false) {
 useLayoutEffect(()=>{
   if(!dirty&&!busy&&!uncertain)return
   const id=Symbol()
   guards.set(id,busy?'busy':uncertain?'uncertain':'dirty')
   const before=(event:BeforeUnloadEvent)=>{
    event.preventDefault()
    event.returnValue=true
   }
   window.addEventListener('beforeunload',before)
   return ()=>{ guards.delete(id); window.removeEventListener('beforeunload',before) }
 },[dirty,busy,uncertain])
}
export function allowNavigation(){
 if(!guards.size)return true
 const states=[...guards.values()]
 if(states.includes('busy'))return false
 return window.confirm(states.includes('uncertain')?
  'A save is unconfirmed. Leave this page and check the saved records before submitting again?':
  'Discard unsaved changes and leave this page?')
}
export function rememberInterrupted(){
 if(![...guards.values()].some(x=>x!=='dirty'))return
 try{sessionStorage.setItem(marker,'1')}catch{/* Private storage may be disabled. */}
}
export function interrupted(){
 try{return sessionStorage.getItem(marker)==='1'}catch{return false}
}
export function clearInterrupted(){
 try{sessionStorage.removeItem(marker)}catch{/* Private storage may be disabled. */}
}

// A second Escape may emit a noncancelable native close event. React
// owns this dialog until unmount, including during an in-flight save.
export function keepOpen(event:SyntheticEvent<HTMLDialogElement>){
 const el=event.currentTarget
 if(event.target===el&&el.isConnected&&!el.open)el.showModal()
}
