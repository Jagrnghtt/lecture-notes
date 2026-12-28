import {writeFileSync} from "node:fs"
let seed=293
const random=()=> (seed=seed*16807%2147483647)/2147483647
let svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 700" preserveAspectRatio="none">
<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#e6eeff"/><stop offset=".45" stop-color="#fff6e7"/></linearGradient>
<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".65" numOctaves="3" stitchTiles="stitch"/></filter></defs>
<path fill="url(#sky)" d="M0 0h900v700H0z"/>
<circle cx="665" cy="223" r="89" fill="#fffef6"/>`
const layers=[
 ['#bbcffa',[240,265,238,286,244,252,197,235,280,258,207]],
 ['#8caef3',[218,282,269,306,315,293,284,314,295,250,283]],
 ['#628de6',[289,320,300,347,375,356,319,339,314,299,269]],
 ['#3d6fda',[299,344,368,391,423,400,405,382,341,330,310]],
 ['#2454bc',[425,402,448,463,485,471,437,410,400,359,354]],
 ['#163e9e',[403,446,481,515,542,553,510,524,487,461,439]],
 ['#0b2876',[485,524,549,607,630,621,598,565,537,519,486]]
]
for(const [i,[color,ys]] of layers.entries()){
 const points=[]
 function ridge(x,y,w,end){
   if(w<2){points.push([Math.round(x),Math.round(y)]);return}
   const mid=(y+end)/2+(random()-.5)*Math.pow(w,.77)*(1.3-i*.12)
   ridge(x,y,w/2,mid);ridge(x+w/2,mid,w/2,end)
 }
 ys.slice(1).forEach((v,k)=>ridge(k*90,ys[k],90,v))
 svg+=`<path fill="${color}" d="M0 700L${points.join(' ')} 900 ${ys.at(-1)}V700Z"/>`
 if(i>=4)for(const [x,y] of points){
 const h=Math.round((random()**3+.15)*(i-3)**2*5)
 svg+=`<path fill="${color}" d="M${x} ${y-h}l${Math.ceil(h*.19)} ${h+6}h-${2*Math.ceil(h*.19)}z"/>`
 }
}
svg+='<path filter="url(#grain)" opacity=".19" d="M0 0h900v700H0z"/>'
for(let x=0;x<=900;x+=7.5){
 const h=(3+Math.pow(Math.sin(x/285),4)*Math.pow(Math.cos(x/48),2)*105)*(.25+random())
 svg+=`<path stroke="white" opacity=".85" stroke-width="3" stroke-linecap="round" d="M${x} ${532-Math.round(h/2)}v${Math.round(h)}"/>`
}
writeFileSync('public/ridge.svg',svg+'</svg>')
