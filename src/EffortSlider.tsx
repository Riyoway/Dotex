import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { mountField } from './effort-field'
import './effort-slider.css'

// Geometry and spring constants based on yogupro/open-motion (MIT).
const edge=13
const clamp=(n:number)=>Math.min(1,Math.max(0,n))
const burstOffsets=[[-3,-34],[15,-29],[30,-19],[34,-2],[26,20],[12,31],[-6,34],[-22,26],[-32,9],[-32,-10],[-21,-26],[7,-24],[24,-9],[20,10],[-9,21],[-25,-5]]
const random=(i:number,k:number)=>{const a=Math.sin((i+1)*12.9898+k*78.233)*43758.5453;return a-Math.floor(a)}

export function EffortSlider({options,value,fast,onChange}:{options:string[];value:number;fast:boolean;onChange:(index:number)=>void}){
  const track=useRef<HTMLDivElement>(null), thumb=useRef<HTMLElement>(null), input=useRef<HTMLInputElement>(null)
  const canvas=useRef<HTMLCanvasElement>(null)
  const drag=useRef<{id:number;offset:number}|null>(null)
  const [holding,setHolding]=useState(false)
  const [burst,setBurst]=useState(0)
  const [reveal,setReveal]=useState(false)
  const current=useRef(value)
  const max=options.length-1
  const premium=options[value]==='Ultra'||options[value]==='Persistent'
  const useStars=premium||fast
  const spring=useRef({scale:1,speed:0,target:1,frame:0,last:0})
  function grow(active:boolean) {
    const s=spring.current
    s.target=active?32/28:1
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cancelAnimationFrame(s.frame);s.frame=0;s.scale=s.target;s.speed=0
      thumb.current?.style.setProperty('--thumb-scale',String(s.scale));return
    }
    if(s.frame)return
    s.last=performance.now()
    function step(now:number){
      const dt=Math.min((now-s.last)/1000,.05)/8
      s.last=now
      const [stiffness,damping]=s.target>1?[420,38]:[220,26]
      for(let i=0;i<8;i++){s.speed+=(stiffness*(s.target-s.scale)-damping*s.speed)*dt;s.scale+=s.speed*dt}
      const done=Math.abs(s.target-s.scale)<.0001&&Math.abs(s.speed)<.001
      if(done){s.scale=s.target;s.speed=0}
      thumb.current?.style.setProperty('--thumb-scale',String(s.scale))
      s.frame=done?0:requestAnimationFrame(step)
    }
    s.frame=requestAnimationFrame(step)
  }
  useEffect(()=>()=>cancelAnimationFrame(spring.current.frame),[])
  useEffect(()=>{ if(premium&&canvas.current) return mountField(canvas.current) },[premium])
  useEffect(()=>{
    if(!burst)return
    const t=setTimeout(()=>setBurst(0),700)
    return ()=>clearTimeout(t)
  },[burst])
  function paint(p:number){
    track.current?.style.setProperty('--slider-pos',`calc(${p*100}% + ${edge-p*2*edge}px)`)
  }
  useLayoutEffect(()=>{current.current=value;if(!drag.current)paint(value/max)},[value,max])
  function select(index:number){
    if(index===current.current)return
    const premiumEntry=options[index]==='Ultra'||options[index]==='Persistent'
    if(premiumEntry&&!matchMedia('(prefers-reduced-motion: reduce)').matches){setBurst(b=>b+1);setReveal(true)}
    else {setBurst(0);setReveal(false)}
    current.current=index
    onChange(index)
  }
  function point(e:PointerEvent<HTMLDivElement>){
    const bounds=e.currentTarget.getBoundingClientRect()
    const p=clamp((e.clientX-(drag.current?.offset??0)-bounds.left-edge)/Math.max(1,bounds.width-edge*2))
    paint(p)
    select(Math.round(p*max))
  }
  return <div ref={track} className="effort-control" data-premium={premium} data-held={holding} data-reveal={reveal} data-fast={fast}
    onPointerDown={e=>{
      if(e.button!==0||drag.current)return
      e.preventDefault()
      input.current?.focus({preventScroll:true})
      const b=thumb.current?.getBoundingClientRect()
      drag.current={id:e.pointerId,offset:b&&e.target===thumb.current?e.clientX-b.left-b.width/2:0}
      e.currentTarget.setPointerCapture(e.pointerId);setHolding(true);grow(true);point(e)
    }}
    onPointerMove={e=>{if(drag.current?.id===e.pointerId)point(e)}}
    onLostPointerCapture={e=>{
      if(drag.current?.id!==e.pointerId)return
      drag.current=null;setHolding(false);paint(current.current/max)
      grow(e.pointerType!=='touch'&&document.elementFromPoint(e.clientX,e.clientY)===thumb.current)
    }}>
    <div className="effort-track" aria-hidden="true">
      <div className="effort-fill">
        {premium&&<div className="effort-aurora"><canvas ref={canvas}/></div>}
        {useStars&&<div className="effort-stars">{Array.from({length:14},(_,i)=><i key={i} style={{left:fast?0:`${4+92*random(i,14)}%`,opacity:.4+.6*random(i,11),
            '--star-scale':.5+.45*random(i,12),'--star-y':`${5+14*random(i,3)}px`,'--star-time':`${fast?1.9/(.8+.4*random(i,21)):1.28+1.92*random(i,7)}s`,animationDelay:`${fast?i*1.9/14-1.9:-3*random(i,8)}s`} as CSSProperties}/>)}</div>}
      </div>
      <div className="effort-ticks">{options.map((label,i)=><i key={label} data-selected={i<=value} style={{left:`${100*i/max}%`}}/>)}</div>
    </div>
    <div className="effort-handle" aria-hidden="true">
      <i ref={thumb} onPointerEnter={e=>{if(e.pointerType!=='touch')grow(true)}} onPointerLeave={()=>{if(!drag.current)grow(false)}}/>
      {!!burst&&<div key={burst} className="effort-burst">{burstOffsets.map(([x,y],i)=><i key={i} style={{'--burst-x':`${x}px`,'--burst-y':`${y}px`,animationDelay:`${[0,8,0,12,0,10,0,14][i%8]}ms`} as CSSProperties}/>)}</div>}
    </div>
    <input ref={input} type="range" aria-label="Reasoning effort" aria-valuetext={options[value]} step={1} min={0} max={max} value={value}
      onChange={e=>{const n=Number(e.target.value);paint(n/max);select(n)}}/>
  </div>
}
