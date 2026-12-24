import { Camera, Mesh, Plane, Program, Renderer, Texture, Transform } from 'ogl';
import { useEffect, useRef } from 'react';
import './CircularGallery.css';

// React Bits CircularGallery (JS-CSS registry) adapted only to expose
// onActiveIndexChange so RageCore can keep the selected clothing asset in sync.
function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
function fontSize(font) { const m = String(font).match(/(\d+)px/); return m ? Number(m[1]) : 30; }

function textTexture(gl, text, font, color) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 36;
  const h = Math.ceil(fontSize(font) * 1.45) + 18;
  canvas.width = Math.max(2, w); canvas.height = Math.max(2, h);
  ctx.font = font; ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new Texture(gl, { generateMipmaps: false }); texture.image = canvas;
  return { texture, width: canvas.width, height: canvas.height };
}

class Media {
  constructor({ gl, geometry, scene, image, text, index, count, screen, viewport, bend, textColor, borderRadius, font }) {
    Object.assign(this, { gl, geometry, scene, image, text, index, count, screen, viewport, bend, textColor, borderRadius, font });
    this.extra = 0; this.create(); this.resize();
  }
  create() {
    const texture = new Texture(this.gl, { generateMipmaps: true });
    this.program = new Program(this.gl, {
      depthTest: false, depthWrite: false, transparent: true,
      vertex: `precision highp float; attribute vec3 position; attribute vec2 uv; uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix; uniform float uTime; uniform float uSpeed; varying vec2 vUv; void main(){vUv=uv; vec3 p=position; p.z=(sin(p.x*4.0+uTime)*1.5+cos(p.y*2.0+uTime)*1.5)*(0.035+abs(uSpeed)*0.18); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`,
      fragment: `precision highp float; uniform vec2 uImageSizes; uniform vec2 uPlaneSizes; uniform sampler2D tMap; uniform float uBorderRadius; varying vec2 vUv; float roundedBoxSDF(vec2 p, vec2 b, float r){vec2 d=abs(p)-b; return length(max(d,vec2(0.0)))+min(max(d.x,d.y),0.0)-r;} void main(){vec2 ratio=vec2(min((uPlaneSizes.x/uPlaneSizes.y)/(uImageSizes.x/uImageSizes.y),1.0),min((uPlaneSizes.y/uPlaneSizes.x)/(uImageSizes.y/uImageSizes.x),1.0)); vec2 tuv=vec2(vUv.x*ratio.x+(1.0-ratio.x)*0.5,vUv.y*ratio.y+(1.0-ratio.y)*0.5); vec4 c=texture2D(tMap,tuv); float d=roundedBoxSDF(vUv-0.5,vec2(0.5-uBorderRadius),uBorderRadius); float a=1.0-smoothstep(-0.002,0.002,d); gl_FragColor=vec4(c.rgb,c.a*a);}`,
      uniforms: { tMap:{value:texture}, uPlaneSizes:{value:[1,1]}, uImageSizes:{value:[1,1]}, uSpeed:{value:0}, uTime:{value:Math.random()*100}, uBorderRadius:{value:this.borderRadius} }
    });
    const img = new Image(); img.crossOrigin='anonymous'; img.decoding='async'; img.src=this.image;
    img.onload=()=>{ texture.image=img; this.program.uniforms.uImageSizes.value=[img.naturalWidth||1,img.naturalHeight||1]; };
    this.plane = new Mesh(this.gl,{ geometry:this.geometry, program:this.program }); this.plane.setParent(this.scene);
    const label = textTexture(this.gl,this.text,this.font,this.textColor);
    const labelProgram = new Program(this.gl,{ depthTest:false,depthWrite:false,transparent:true,
      vertex:`attribute vec3 position; attribute vec2 uv; uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix; varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragment:`precision highp float; uniform sampler2D tMap; varying vec2 vUv; void main(){vec4 c=texture2D(tMap,vUv); if(c.a<0.05) discard; gl_FragColor=c;}`,
      uniforms:{tMap:{value:label.texture}} });
    this.label = new Mesh(this.gl,{ geometry:new Plane(this.gl), program:labelProgram }); this.label.setParent(this.plane);
    this.labelAspect = label.width / Math.max(1,label.height);
  }
  resize({screen,viewport}={}) {
    if(screen) this.screen=screen; if(viewport) this.viewport=viewport;
    const scale = this.screen.height/900;
    this.plane.scale.y = clamp(this.viewport.height*(0.48+scale*0.12),3.2,6.6);
    this.plane.scale.x = this.plane.scale.y*0.78;
    this.program.uniforms.uPlaneSizes.value=[this.plane.scale.x,this.plane.scale.y];
    this.label.scale.y=this.plane.scale.y*0.12; this.label.scale.x=this.label.scale.y*this.labelAspect;
    this.label.position.y=-this.plane.scale.y*0.61;
    this.padding=this.plane.scale.x*0.18; this.width=this.plane.scale.x+this.padding; this.total=this.width*this.count; this.x=this.width*this.index;
  }
  update(scroll,direction) {
    this.plane.position.x=this.x-scroll.current-this.extra;
    const x=this.plane.position.x, half=this.viewport.width/2;
    if(this.bend===0){this.plane.position.y=0;this.plane.rotation.z=0;} else {
      const b=Math.abs(this.bend), r=(half*half+b*b)/(2*b), ex=Math.min(Math.abs(x),half), arc=r-Math.sqrt(Math.max(0,r*r-ex*ex));
      this.plane.position.y=this.bend>0?-arc:arc; this.plane.rotation.z=(this.bend>0?-1:1)*Math.sign(x)*Math.asin(Math.min(1,ex/r));
    }
    const speed=scroll.current-scroll.last; this.program.uniforms.uTime.value+=0.035; this.program.uniforms.uSpeed.value=speed;
    const po=this.plane.scale.x/2, vo=this.viewport.width/2;
    if(direction==='right' && this.plane.position.x+po < -vo) this.extra-=this.total;
    if(direction==='left' && this.plane.position.x-po > vo) this.extra+=this.total;
  }
}

class GalleryApp {
  constructor(container, options) {
    this.container=container; this.options=options; this.scroll={ease:options.scrollEase??0.02,current:0,target:0,last:0}; this.speed=options.scrollSpeed??2; this.down=false; this.lastIndex=-1;
    this.renderer=new Renderer({alpha:true,antialias:true,dpr:Math.min(window.devicePixelRatio||1,2)}); this.gl=this.renderer.gl; this.gl.clearColor(0,0,0,0); container.appendChild(this.gl.canvas);
    this.camera=new Camera(this.gl); this.camera.fov=45; this.camera.position.z=20; this.scene=new Transform(); this.geometry=new Plane(this.gl,{heightSegments:50,widthSegments:100});
    this.resize(); this.createMedias(); this.bind(); this.update();
  }
  createMedias(){
    const items=this.options.items?.length?this.options.items:[]; this.sourceCount=Math.max(1,items.length); const doubled=items.concat(items);
    this.medias=doubled.map((it,i)=>new Media({gl:this.gl,geometry:this.geometry,scene:this.scene,image:it.image,text:it.text,index:i,count:doubled.length,screen:this.screen,viewport:this.viewport,bend:this.options.bend??3,textColor:this.options.textColor??'#fff',borderRadius:this.options.borderRadius??0.05,font:this.options.font??'bold 30px sans-serif'}));
  }
  resize=()=>{this.screen={width:this.container.clientWidth||1,height:this.container.clientHeight||1};this.renderer.setSize(this.screen.width,this.screen.height);this.camera.perspective({aspect:this.screen.width/this.screen.height});const fov=this.camera.fov*Math.PI/180,h=2*Math.tan(fov/2)*this.camera.position.z;this.viewport={width:h*this.camera.aspect,height:h};this.medias?.forEach(m=>m.resize({screen:this.screen,viewport:this.viewport}));};
  active(){ if(!this.medias?.[0]) return; const w=this.medias[0].width; const idx=((Math.round(this.scroll.target/w)%this.sourceCount)+this.sourceCount)%this.sourceCount; if(idx!==this.lastIndex){this.lastIndex=idx;this.options.onActiveIndexChange?.(idx);} }
  snap=()=>{if(!this.medias?.[0])return;const w=this.medias[0].width;this.scroll.target=Math.round(this.scroll.target/w)*w;this.active();};
  wheel=(e)=>{e.preventDefault();this.scroll.target+=(e.deltaY||e.deltaX)>0?this.speed:-this.speed;clearTimeout(this.snapTimer);this.snapTimer=setTimeout(this.snap,120);};
  downFn=(e)=>{this.down=true;this.start=e.touches?e.touches[0].clientX:e.clientX;this.startTarget=this.scroll.target;};
  moveFn=(e)=>{if(!this.down)return;const x=e.touches?e.touches[0].clientX:e.clientX;this.scroll.target=this.startTarget+(this.start-x)*this.speed*0.03;};
  upFn=()=>{if(!this.down)return;this.down=false;this.snap();};
  keyFn=(e)=>{if(!this.medias?.[0])return;const w=this.medias[0].width;if(e.key==='ArrowRight'){e.preventDefault();this.scroll.target+=w;this.snap();}if(e.key==='ArrowLeft'){e.preventDefault();this.scroll.target-=w;this.snap();}if(e.key==='Home'){e.preventDefault();this.scroll.target=0;this.snap();}};
  bind(){window.addEventListener('resize',this.resize);this.container.addEventListener('wheel',this.wheel,{passive:false});this.container.addEventListener('mousedown',this.downFn);window.addEventListener('mousemove',this.moveFn);window.addEventListener('mouseup',this.upFn);this.container.addEventListener('touchstart',this.downFn,{passive:true});window.addEventListener('touchmove',this.moveFn,{passive:true});window.addEventListener('touchend',this.upFn);this.container.addEventListener('keydown',this.keyFn);this.active();}
  update=()=>{this.scroll.current=lerp(this.scroll.current,this.scroll.target,this.scroll.ease);const direction=this.scroll.current>this.scroll.last?'right':'left';this.medias?.forEach(m=>m.update(this.scroll,direction));this.renderer.render({scene:this.scene,camera:this.camera});this.scroll.last=this.scroll.current;this.raf=requestAnimationFrame(this.update);};
  destroy(){cancelAnimationFrame(this.raf);clearTimeout(this.snapTimer);window.removeEventListener('resize',this.resize);this.container.removeEventListener('wheel',this.wheel);this.container.removeEventListener('mousedown',this.downFn);window.removeEventListener('mousemove',this.moveFn);window.removeEventListener('mouseup',this.upFn);this.container.removeEventListener('touchstart',this.downFn);window.removeEventListener('touchmove',this.moveFn);window.removeEventListener('touchend',this.upFn);this.container.removeEventListener('keydown',this.keyFn);this.renderer?.gl?.canvas?.remove();}
}

export default function CircularGallery({items,bend=3,textColor='#ffffff',borderRadius=0.05,font='bold 30px sans-serif',fontUrl,scrollSpeed=2,scrollEase=0.02,onActiveIndexChange}){
  const ref=useRef(null);
  useEffect(()=>{if(!ref.current||!items?.length)return; let disposed=false,app; const start=()=>{if(disposed||!ref.current)return;app=new GalleryApp(ref.current,{items,bend,textColor,borderRadius,font,scrollSpeed,scrollEase,onActiveIndexChange});};
    if(fontUrl){const link=document.createElement('link');link.rel='stylesheet';link.href=fontUrl;link.onload=start;link.onerror=start;document.head.appendChild(link);} else start();
    return()=>{disposed=true;app?.destroy();};
  },[items,bend,textColor,borderRadius,font,fontUrl,scrollSpeed,scrollEase,onActiveIndexChange]);
  return <div className="circular-gallery" ref={ref} tabIndex={0} role="region" aria-label="Circular image gallery. Use left and right arrow keys to navigate."/>;
}
