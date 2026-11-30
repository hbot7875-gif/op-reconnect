import { buildModel, renderScene } from './scene.js'
import { districtPercent } from './district-progress.js'
import { coreBlock } from './screen-world.js'
import { ARMY_BOMB_SHARE_CALLOUT, armyBombShareStatus } from './share-scene-copy.js'
import { redZonePercent } from './red-zone-ui.js'
import { loadCardFonts, previewPngBase64, font, drawText, drawBar, drawStat, drawCta, wrapLines, INK, INK_2, MUTED, QUIET, VIOLET, RED, RED_SOFT } from './share-card-kit.js'

const bombFrames=new Map(),districtFrames=new Map()
const BOMB_SCALE=4
function remember(map,key,work){map.set(key,work);while(map.size>4)map.delete(map.keys().next().value);return work}

function districtFrame(v,percent) {
  const live=document.querySelector('.district-canvas')
  const w=parseFloat(live?.style.width)||341,h=parseFloat(live?.style.height)||Math.round(Math.min(220,Math.max(150,w*.52)))
  const key=JSON.stringify({v,percent,w,h})
  if(districtFrames.has(key))return districtFrames.get(key)
  const canvas=document.createElement('canvas');canvas.width=780;canvas.height=Math.round(h*780/w)
  const ctx=canvas.getContext('2d');ctx.scale(780/w,780/w)
  renderScene(ctx,buildModel(v.id,w,h,v.name,{wardId:v.wardId,centerpiece:v.centerpiece}),percent/100,4800,false,v.charge||0,[])
  return remember(districtFrames,key,canvas)
}

let idleJob=null
export function warmShareArtwork(state,district=null) {
  if(idleJob!==null){if(window.cancelIdleCallback)cancelIdleCallback(idleJob);else clearTimeout(idleJob)}
  const work=()=>{
    idleJob=null
    if(document.hidden)return
    if(district){try{const percent=district.status==='active'?districtPercent(state.activeDistrict):100;districtFrame({id:district.id,name:district.name,wardId:district.wardId,centerpiece:district.status==='centerpiece_lit',charge:Math.max(0,Math.min(1,Number(state.bomb?.charge)||0))},percent)}catch{/* Idle preparation must never interrupt gameplay. */}}
    else {
      const d=state.bomb?.defuse
      const snapshot=d?{kind:'red_zone_active',data:{progress:d.progress,target:d.target,endsAt:d.activeUntil||d.endsAt}}:{kind:'city_bomb',data:{hoursRemaining:state.agentCharge?.hoursRemaining||0,isDark:!!state.agentCharge?.isDark}}
      bombImage(snapshot).catch(()=>{})
    }
  }
  idleJob=window.requestIdleCallback?requestIdleCallback(work,{timeout:2000}):setTimeout(work,500)
}

// Rasterize only our own Bomb DOM, never the surrounding player page/chat.
async function bombImage(snapshot) {
  const key=JSON.stringify({kind:snapshot.kind,progress:snapshot.data.progress,target:snapshot.data.target,hours:Math.round(snapshot.data.hoursRemaining||0),dark:!!snapshot.data.isDark})
  if(bombFrames.has(key))return bombFrames.get(key)
  const pending=captureBomb(snapshot);remember(bombFrames,key,pending);pending.catch(()=>bombFrames.delete(key));return pending
}

async function captureBomb(snapshot) {
  const d=snapshot.data, attack=snapshot.kind==='red_zone_active'
  const host=document.createElement('div')
  host.style.cssText='position:fixed;left:-10000px;top:0;width:375px;pointer-events:none;contain:layout style;'
  host.setAttribute('aria-hidden','true')
  const state={agentCharge:{hoursRemaining:snapshot.kind==='red_zone_success'?48:Math.round(d.hoursRemaining||0),isDark:!!d.isDark},bomb:{defuse:attack?{progress:d.progress,target:d.target,endsAt:d.endsAt,targetTrack:d.targetLabel}:null}}
  host.append(coreBlock(state,true));document.body.append(host)
  try {
    const original=host.querySelector('.army-core'), copy=original.cloneNode(true)
    const originals=[original,...original.querySelectorAll('*')],copies=[copy,...copy.querySelectorAll('*')]
    const inline=(style)=>{let css='';for(const key of style){const value=style.getPropertyValue(key);if(!value.includes('url('))css+=`${key}:${value};`}return css+'animation:none!important;transition:none!important;'}
    for(let i=0;i<originals.length;i++){
      copies[i].setAttribute('style',inline(getComputedStyle(originals[i])))
      copies[i].removeAttribute('id');copies[i].removeAttribute('aria-label')
      // The glass shine, the liquid's surface and the handle LED are CSS
      // ::before/::after layers, which copied styles leave behind. Make each
      // one a real element with its exact computed style.
      for(const pseudo of ['::before','::after']){
        const ps=getComputedStyle(originals[i],pseudo)
        if(!ps.content||ps.content==='none'||ps.content==='normal')continue
        const layer=document.createElement('span')
        layer.setAttribute('style',inline(ps))
        const quoted=/^"(.*)"$/.exec(ps.content);if(quoted)layer.textContent=quoted[1]
        // The attack LED blinks in the app; freeze it on its lit frame (rcLed 50%).
        if(attack&&pseudo==='::before'&&originals[i].classList?.contains('rc-handle')){
          const red=getComputedStyle(document.documentElement).getPropertyValue('--crimson').trim()||'#e5384f'
          layer.style.background=red;layer.style.borderColor=red;layer.style.boxShadow=`0 0 9px ${red}`
        }
        if(pseudo==='::before')copies[i].prepend(layer);else copies[i].append(layer)
      }
    }
    // Freeze the actual CSS liquid and glass, including inline progress variables.
    const r=original.getBoundingClientRect(),padding=48,w=r.width+padding*2,h=r.height+padding*2
    copy.style.margin='0';copy.style.position='relative';copy.style.left='0';copy.style.top='0';copy.style.transform='none';copy.style.opacity='1'
    const markup=new XMLSerializer().serializeToString(copy)
    // Drawn at BOMB_SCALE x so the card's large Bomb is sharp, not a stretched 95 px one.
    const S=BOMB_SCALE
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${w*S}" height="${h*S}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${h}px;transform:scale(${S});transform-origin:0 0"><div style="padding:${padding}px;width:${w}px;height:${h}px;box-sizing:border-box">${markup}</div></div></foreignObject></svg>`
    const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);await image.decode();return image
  } finally {host.remove()}
}

const images=new Map()
function text(ctx,value,x,y,maxWidth,size,color='#eee8f6',weight=600){
  ctx.fillStyle=color;ctx.font=`${weight} ${size}px Arial,sans-serif`
  const words=String(value||'').split(/\s+/);let line=''
  for(const word of words){const next=line?line+' '+word:word;if(line&&ctx.measureText(next).width>maxWidth){ctx.fillText(line,x,y);y+=size*1.2;line=word}else line=next}
  if(line)ctx.fillText(line,x,y)
  return y+size*1.2
}

/** City Under Attack / City safe / My ARMY Bomb: the in-app Bomb on the
 *  left, the numbers on the right, in the shared card style (share-card-kit). */
async function bombCard(ctx,snapshot,image) {
  try{await loadCardFonts()}catch{/* system fonts still read fine */}
  const d=snapshot.data,live=snapshot.kind==='red_zone_active',win=snapshot.kind==='red_zone_success'
  const glow=ctx.createRadialGradient(300,320,0,300,320,520)
  glow.addColorStop(0,live?'rgba(200,40,66,.24)':win?'rgba(228,194,122,.18)':'rgba(167,139,250,.2)');glow.addColorStop(1,'rgba(13,11,22,0)')
  ctx.fillStyle='#0b0910';ctx.fillRect(0,0,1200,630);ctx.fillStyle=glow;ctx.fillRect(0,0,1200,630)
  // The Bomb, as large as the left half allows.
  const scale=Math.min(640/image.width,800/image.height)
  ctx.drawImage(image,300-image.width*scale/2,322-image.height*scale/2,image.width*scale,image.height*scale)
  const x=620,right=1140,width=right-x
  const eyebrow=live?'CITY UNDER ATTACK':win?'CITY SAFE':'MY ARMY BOMB'
  const tone=live?RED_SOFT:win?'#e4c27a':VIOLET
  ctx.beginPath();ctx.arc(x+6,80,6,0,Math.PI*2);ctx.fillStyle=live?RED:tone;ctx.fill()
  drawText(ctx,eyebrow,x+24,88,font.mono(24),tone,{spacing:3})
  if(live){
    const pct=redZonePercent(d.progress,d.target)
    const w=drawText(ctx,`${pct}%`,x,212,font.disp(104),INK)
    drawText(ctx,'defused',x+w+16,212,font.body(32,500),INK_2)
    drawBar(ctx,x,246,width,pct/100,{h:12,track:'rgba(255,77,103,.24)',fill:INK})
    drawText(ctx,`${d.progress.toLocaleString()} / ${d.target.toLocaleString()} ${d.unit||'streams'}`,x,296,font.mono(26),MUTED)
    const s=Math.max(0,Number(d.remainingSeconds)||0)
    const timer=[Math.floor(s/3600),Math.floor(s%3600/60),s%60].map(n=>String(n).padStart(2,'0')).join(':')
    const half=(width-14)/2
    drawStat(ctx,x,330,half,100,'TIME LEFT',timer,{valueFont:font.mono(38),valueColor:RED_SOFT})
    drawStat(ctx,x+half+14,330,half,100,'STREAM',d.targetLabel||'',{valueFont:font.body(34,700)})
    drawCta(ctx,x,520,'Everybody move →',{bg:RED,fg:'#fff',size:26})
  } else {
    const head=win?'DEFUSED':armyBombShareStatus(d)
    let y=190
    for(const line of wrapLines(ctx,head,font.disp(56),width,2)){drawText(ctx,line,x,y,font.disp(56),INK);y+=64}
    if(win){drawText(ctx,`${d.progress.toLocaleString()} / ${d.target.toLocaleString()} streams`,x,y+20,font.mono(26),MUTED);y+=60}
    for(const line of wrapLines(ctx,win?d.line:ARMY_BOMB_SHARE_CALLOUT,font.body(30,500),width,3)){drawText(ctx,line,x,y+30,font.body(30,500),INK_2);y+=40}
    drawCta(ctx,x,520,win?'See the city →':'Charge yours →',{bg:win?'#e4c27a':VIOLET,fg:'#15111f',size:26})
  }
  drawText(ctx,'hopetrackers.org',right,556,font.mono(22),QUIET,{align:'right',spacing:1})
}

export async function renderShareSceneImage(snapshot) {
  const key=JSON.stringify({kind:snapshot.kind,data:snapshot.data,visual:snapshot.visual})
  if(images.has(key))return images.get(key)
  const work=(async()=>{
    const c=document.createElement('canvas');c.width=1200;c.height=630
    const ctx=c.getContext('2d'),d=snapshot.data
    ctx.fillStyle='#090810';ctx.fillRect(0,0,1200,630)
    if(snapshot.kind==='district') {
      const v=snapshot.visual
      const frame=districtFrame(v,d.percent);ctx.drawImage(frame,0,(630-frame.height)/2)
      const fade=ctx.createLinearGradient(738,0,810,0);fade.addColorStop(0,'rgba(9,8,16,0)');fade.addColorStop(1,'#090810');ctx.fillStyle=fade;ctx.fillRect(738,0,462,630)
      text(ctx,'MY DISTRICT',812,65,340,19,'#ab90df')
      let y=text(ctx,d.displayName.toUpperCase(),812,125,350,37)
      y=text(ctx,`${d.percent}% RESTORED`,812,y+24,350,31,d.complete?'#e4b968':'#b99bec')+30
      for(const goal of (d.goals||[]).slice(0,2)){
        const name=goal.label.length>18?goal.label.slice(0,17)+'…':goal.label
        text(ctx,name,812,y,350,34);y+=38;text(ctx,`${goal.progress} / ${goal.target}`,812,y,350,34,'#c9badd');y+=43
      }
      text(ctx,d.complete?'go light up ur city ↗':'come light up ur city ↗',812,Math.max(y+4,497),350,29,'#cbbadd')
      if(d.roadTo1B&&y<480)text(ctx,'road to 1B ↗',812,535,350,22,'#a99bb9')
    } else {
      await bombCard(ctx,snapshot,await bombImage(snapshot))
      return previewPngBase64(c)
    }
    text(ctx,'RECONNECT · HOPETRACKER',snapshot.kind==='district'?812:790,567,365,17,'#a493b7')
    text(ctx,'hopetrackers.org',snapshot.kind==='district'?812:790,605,365,24,'#c3b4d5')
    return c.toDataURL('image/png').split(',')[1]
  })()
  images.set(key,work);while(images.size>4)images.delete(images.keys().next().value)
  work.catch(()=>images.delete(key));return work
}
