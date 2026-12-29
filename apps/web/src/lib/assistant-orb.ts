/**
 * The assistant (ADR 0014): a glass sphere with two folded cones and one long band, drawn by a
 * single fragment shader. No library, no file to download, no eval.
 */

export type OrbState = 'ready' | 'listening' | 'thinking' | 'done' | 'attention';

interface Motion {
  /** Turns per second, in radians. */
  turn: number;
  /** How fast the inside folds. */
  fold: number;
  /** How far the cones open; below zero they close. */
  open: number;
  /** How much the bands follow the voice. */
  ripple: number;
  /** 1 turns the sphere coral. */
  warm: number;
}

const MOTION: Record<OrbState, Motion> = {
  ready: { turn: 0.1, fold: 0.7, open: 0, ripple: 0, warm: 0 },
  listening: { turn: 0.22, fold: 1.5, open: 0.7, ripple: 1, warm: 0 },
  thinking: { turn: 1.25, fold: 2.4, open: -0.6, ripple: 0.2, warm: 0 },
  done: { turn: 0.16, fold: 1, open: 1, ripple: 0, warm: 0 },
  attention: { turn: 0.04, fold: 0.35, open: -0.3, ripple: 0, warm: 1 },
};

const VERTEX = 'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}';
const FRAGMENT = `precision highp float;
uniform vec2 uRes; uniform float uT,uSpin,uLevel,uVoice,uOpen,uWarm,uZoom;
const vec3 NAVY=vec3(.025,.085,.17), TEAL=vec3(.10,.50,.57), AQUA=vec3(.52,.87,.92),
 BABY=vec3(.537,.812,.941), VIOLET=vec3(.44,.47,.93), LILAC=vec3(.80,.72,.97), PINK=vec3(.96,.74,.90);
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float line(float d,float w,float px){return 1.-smoothstep(w-px,w+px,abs(d));}
vec3 film(float t){return mix(vec3(.97,.99,1.),.62+.38*cos(6.2832*(t+vec3(.02,.36,.60))),.55);}
void main(){
 vec2 p=(gl_FragCoord.xy*2.-uRes)/min(uRes.x,uRes.y)*uZoom;
 float r=length(p), px=2.2*uZoom/min(uRes.x,uRes.y);
 /* around the sphere: the glow and the ring that follow the voice */
 float at=atan(p.y,p.x), out1=max(r-1.,0.);
 float glow=uLevel*.72*exp(-out1*(10.-6.5*uVoice));
 float wave=1.05+.15*uVoice+uVoice*(.030*sin(at*5.+uT*3.2)+.022*sin(at*9.-uT*4.6));
 float ring=line(r-wave,.008+.012*uVoice,px*2.)*smoothstep(.02,.25,uVoice)*.85;
 float halo=clamp(glow+ring,0.,1.)*(1.-smoothstep(uZoom-.16,uZoom-.01,r));
 vec3 hc=mix(vec3(.18,.56,.77),VIOLET,.5+.5*sin(at+uT*.6));
 if(r>1.+px*2.){gl_FragColor=vec4(hc*halo,halo);return;}
 /* the sphere bends what is inside it */
 vec2 q=p*(.90+.10*r*r);
 float tw=uSpin+.13*sin(uT*.55)*(r-.35);
 float a=.985+tw; vec2 ax=vec2(cos(a),sin(a));
 vec2 c=vec2(dot(q,vec2(ax.y,-ax.x)),dot(q,ax));
 /* band: a long S through the centre */
 float s=c.y+.026*sin(c.x*3.6)+uVoice*.050*sin(c.x*10.-uT*5.)*smoothstep(1.,.3,abs(c.x));
 float side=sign(s); vec2 h=c*side; float sh=abs(s);
 float ph=atan(h.x,max(h.y,-.4)), rr=length(h);
 float lo=-.40-.09*sin(uT*.7)-.10*uOpen, hi=.53+.10*sin(uT*.7+1.1)+.16*uOpen;
 float e=.012/max(rr,.06)+px;
 float cone=smoothstep(lo-e,lo+e,ph)*(1.-smoothstep(hi-e,hi+e,ph));
 float u=clamp((ph-lo)/(hi-lo),0.,1.);
 /* open wedge: clear glass */
 vec3 col=mix(vec3(1.),vec3(.95,.985,1.),rr);
 /* petals: thin film in long loops */
 float d=length(vec2(h.x,h.y*2.1-.10))+.02*sin(uT*.8);
 float pet=smoothstep(hi-.05,hi+.10,ph);
 vec3 pc=vec3(.95,.985,1.);
 pc=mix(pc,AQUA,(1.-smoothstep(.40,.47,d))*smoothstep(.05,.22,d));
 pc=mix(pc,vec3(.36,.80,.86),(1.-smoothstep(.24,.33,d))*.7);
 pc=mix(pc,AQUA,smoothstep(.55,.66,d)*(1.-smoothstep(.69,.75,d))*.85);
 pc=mix(pc,PINK,line(d-.77,.035,.03)*.85);
 pc=mix(pc,PINK,line(d-.50,.018,.02)*.45);
 pc=mix(pc,film(d*1.3+uT*.04),smoothstep(.8,1.,d)*.6);
 col=mix(col,pc,pet);
 col=mix(col,vec3(.86,.95,.99),(1.-pet)*(1.-cone)*smoothstep(.55,.0,sh)*.35);
 /* cone: folded dark glass */
 float k=h.y+.10*h.x+.16*h.x*h.x;
 float g=noise(vec2(u*5.+uT*.15,k*9.));
 vec3 cc=mix(NAVY*.55,NAVY,smoothstep(.05,.30,k));
 cc=mix(cc,TEAL,smoothstep(.27,.55,k+.08*(g-.5))*(.55+.45*smoothstep(.0,.45,u)));
 cc=mix(cc,vec3(.30,.70,.76),smoothstep(.45,.70,k)*smoothstep(.15,.75,u)*.7);
 cc=mix(cc,film(k*1.7+u*.35),smoothstep(.66,.90,k)*.88);
 cc*=1.-.30*smoothstep(.80,1.,u)*smoothstep(.9,.4,k);
 cc+=vec3(.55,.75,.8)*pow(max(0.,1.-abs(u-.62)*3.4),2.)*.22*smoothstep(.2,.7,k);
 float f=uT*.10;
 for(int i=0;i<4;i++){float o=fract(float(i)*.25+f);float at=.30+.72*o;
  float fade=smoothstep(.0,.15,o)*smoothstep(1.,.9,o);
  cc=mix(cc,NAVY*.6,line(k-at,.006+.013*o+.006*uLevel,px*1.6)*fade);
  cc+=vec3(.5,.8,.85)*line(k-at-.030,.006,px*3.)*fade*.22;}
 /* rolled lip: the film turns over at the open end */
 float roll=.105*smoothstep(.30,1.,u), ed=.885;
 float in1=smoothstep(ed-px,ed+px,k)*(1.-smoothstep(ed+roll-px,ed+roll+px,k));
 cc=mix(cc,mix(mix(vec3(.60,.93,1.),TEAL,smoothstep(.0,.75,(k-ed)/max(roll,.01))),NAVY,smoothstep(.80,.97,u)),in1*.95);
 cc=mix(cc,NAVY*.6,line(k-ed,.015,px*1.6)); cc=mix(cc,NAVY*.7,line(k-ed-roll,.009,px*1.6)*smoothstep(.25,.6,u));
 col=mix(col,cc,cone);
 /* shadow the knot throws, and the knot */
 col=mix(col,mix(NAVY,vec3(.24,.55,.64),.35),(1.-smoothstep(.04,.27,rr+.05*g))*.75);
 float sp=noise(q*30.+uT*.3)*noise(q.yx*47.-uT*.2);
 col+=vec3(.30,.62,.80)*smoothstep(.30,.75,sp)*(1.-smoothstep(.02,.20,rr))*.55;
 /* the long band */
 float w=.031+.010*sin(c.x*4.)+.008*uLevel*sin(c.x*22.-uT*9.)+.016*uVoice;
 col=mix(col,vec3(.70,.90,.96),line(s-.05,.022,.02)*.35);
 col=mix(col,NAVY*.8,line(s,w,px*1.8));
 col+=vec3(.20,.42,.52)*line(s-.010,.005,px*2.)*.5;
 /* shell: iridescent rim that stays still while the inside turns */
 float an=atan(p.y,p.x), fr=smoothstep(.55,1.,r), rim=smoothstep(.86,1.,r);
 vec3 rc=mix(BABY,VIOLET,smoothstep(-.1,.9,dot(p,vec2(-.55,.83))));
 rc=mix(rc,PINK,smoothstep(.45,.95,dot(p,vec2(-.90,-.42)))*.85);
 rc=mix(rc,LILAC,smoothstep(.55,.98,dot(p,vec2(.86,.50)))*.8);
 rc=mix(rc,AQUA,smoothstep(.5,1.,dot(p,vec2(.55,-.83)))*.6);
 float dark=1.-dot(col,vec3(.33));
 col=mix(col,rc,fr*fr*.72*(1.-.55*dark)); col=mix(col,rc*.93,rim*.55);
 col+=.10*film(an*.5+r*2.+uT*.05)*fr-.05*fr;
 /* light */
 col+=vec3(1.)*exp(-24.*dot(p-vec2(-.42,.60),p-vec2(-.42,.60)))*.30;
 col+=vec3(1.)*line(r-.955,.010,.02)*smoothstep(.3,1.,dot(p/r,vec2(-.6,.8)))*.5;
 col+=BABY*(uLevel*.10+uVoice*.22)*fr;
 float lum=dot(col,vec3(.3,.59,.11)); col=mix(col,mix(mix(NAVY,vec3(.96,.50,.45),smoothstep(.05,.62,lum)),vec3(1.,.97,.96),smoothstep(.55,.97,lum)),uWarm*.80);
 float al=1.-smoothstep(1.-px*1.5,1.+px,r);
 gl_FragColor=vec4(clamp(col,0.,1.)*al+hc*halo*(1.-al),al+halo*(1.-al));
}`;

export interface Orb {
  setState(state: OrbState): void;
  stop(): void;
}

// Kept across page changes, so the sphere carries on instead of starting again.
const phase = { time: 0.6, spin: 0 };

/** The canvas is this much wider than the sphere at rest: room to grow and glow with the voice. */
export const ORB_ROOM = 1.7;
const GROWTH = 0.28;

/**
 * Draws the sphere into the canvas until stopped; null when WebGL is not available. The voice is
 * read on every frame, 0 to 1, so the sphere moves with each word.
 */
export function startOrb(
  canvas: HTMLCanvasElement,
  first: OrbState,
  readVoice: () => number = () => 0
): Orb | null {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'a');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    size: at('uRes'),
    time: at('uT'),
    spin: at('uSpin'),
    level: at('uLevel'),
    voice: at('uVoice'),
    zoom: at('uZoom'),
    open: at('uOpen'),
    warm: at('uWarm'),
  };

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const now = { ...MOTION[first] };
  let goal = MOTION[first];
  let voice = 0;
  let last = 0;
  let request = 0;
  let visible = true;

  function draw() {
    const size = Math.max(
      2,
      Math.round(canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 2))
    );
    if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
    gl!.viewport(0, 0, size, size);
    gl!.uniform2f(uniforms.size, size, size);
    gl!.uniform1f(uniforms.time, phase.time);
    gl!.uniform1f(uniforms.spin, phase.spin);
    const loud = now.ripple * voice;
    gl!.uniform1f(uniforms.level, now.ripple * (0.35 + 0.65 * voice));
    gl!.uniform1f(uniforms.voice, loud);
    gl!.uniform1f(uniforms.zoom, ORB_ROOM / (1 + GROWTH * loud));
    gl!.uniform1f(uniforms.open, now.open + 0.6 * loud);
    gl!.uniform1f(uniforms.warm, now.warm);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  function frame(ms: number) {
    const seconds = Math.min(0.05, (ms - last) / 1000 || 0);
    last = ms;
    for (const key of Object.keys(now) as (keyof Motion)[]) {
      now[key] += (goal[key] - now[key]) * Math.min(1, seconds * 4);
    }
    // Up at once with a syllable, down gently after it.
    const heard = readVoice();
    voice += (heard - voice) * Math.min(1, seconds * (heard > voice ? 22 : 7));
    phase.spin -= now.turn * (1 + voice) * seconds;
    phase.time += now.fold * (1 + 1.4 * voice) * seconds;
    draw();
    request = requestAnimationFrame(frame);
  }

  /** Moves while it can be seen; with reduced motion it only shows each state, still. */
  function run() {
    cancelAnimationFrame(request);
    if (calm.matches) {
      Object.assign(now, goal);
      draw();
    } else if (visible) {
      request = requestAnimationFrame(frame);
    }
  }

  const seen = new IntersectionObserver((entries) => {
    visible = entries.at(-1)?.isIntersecting ?? true;
    run();
  });
  seen.observe(canvas);
  const resized = new ResizeObserver(draw);
  resized.observe(canvas);
  calm.addEventListener('change', run);
  run();

  return {
    setState(state) {
      goal = MOTION[state];
      if (calm.matches) run();
    },
    stop() {
      cancelAnimationFrame(request);
      seen.disconnect();
      resized.disconnect();
      calm.removeEventListener('change', run);
      // Browsers allow few drawing contexts, so give this one back at once.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
