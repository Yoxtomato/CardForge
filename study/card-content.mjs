import {showBody} from './markdown.mjs'

// All creation paths save the same card. Adapters are local application
// modules, never code supplied by a note or a plugin at runtime.
export function contentKind(card){
  if(card.image)return 'image'
  if(card.demoHtml)return 'demo'
  return 'note'
}
export function createContentRenderer({picture,demo,toggleTask}){
  const renderers=new Map([['image',picture],['demo',demo]])
  return (card,plan,previous)=>{
    const kind=contentKind(card)
    card.el.dataset.kind=kind
    renderers.get(kind)?.(card,previous)
    if(plan){
      const text=document.createElement('div')
      text.className='noteText'
      card.el.append(text)
      showBody(text,plan,at=>toggleTask(card,at))
    }
  }
}
