import { model } from './model';
import { materials } from './materials';

export const homeView = { yaw: 0.395, pitch: 0.32, zoom: 1 };
export const exteriorView = { ...homeView, pitch: 0.57 };
export type Camera = typeof homeView;
export type Pose = { stage: number; severity: number; care: number };
export type Transition = { pose: Pose; from: Pose; wipe: number };
export type View = Camera & {
  stage: number;
  treated: boolean;
  section: boolean;
  support?: boolean;
  transition?: Transition;
  center?: number;
  lens?: number;
  reveal?: number;
  roll?: number;
};

const vertex = `#version 300 es
void main(){
  vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(p*2.-1.,0.,1.);
}`;

const fragment = `#version 300 es
precision highp float;
precision highp int;
out vec4 color;
uniform vec2 viewport;
uniform vec3 camera;
uniform float centerY;
uniform float roll;
uniform bool fast;
${model}
${materials}

// Trace an orthographic camera through the implicit surfaces. All materials,
// lighting, ambient occlusion and shadows are evaluated in three dimensions.
vec3 normalAt(vec3 p) {
  vec3 gradient=vec3(0.);
  for(int i=0;i<4;i++){
    vec3 k=vec3(ivec3((i>>1)^i,i>>1,i)&1)*2.-1.;
    gradient+=k*field(p+.014*k).x;
  }
  return normalize(gradient);
}
float occlusion(vec3 p,vec3 normal) {
  float result=0.;
  for(int i=0;i<5;i++){
    float radius=.09*exp2(1.34*float(i));
    result+=sat(1.-field(p+normal*radius).x/radius);
  }
  return 1.-.122*result;
}
float shadow(vec3 p,vec3 light) {
  float t=.13,vis=1.;
  for(int i=0;i<11;i++){
    float h=field(p+light*t).x;
    vis=min(vis,2.44*h/t);
    if(h<.012 || t>7.) break;
    t+=clamp(h,.055,1.6);
  }
  return sat(vis);
}
void main(){
  float boundary=gl_FragCoord.x/viewport.x+.035*(gl_FragCoord.y/viewport.y-.5)-mix(-.03,1.03,wipe);
  vec3 frame=boundary>0.?fromPose:pose;
  stage=int(frame.x);
  disease=frame.y;
  care=frame.z;
  float yaw=camera.x,pitch=camera.y;
  vec3 right=vec3(cos(yaw),0.,-sin(yaw));
  vec3 eye=vec3(sin(yaw)*cos(pitch),sin(pitch),cos(yaw)*cos(pitch));
  vec3 up=cross(eye,right);
  right=cos(roll)*right+sin(roll)*up;
  up=cross(eye,right);
  vec2 xy=(gl_FragCoord.xy-.5*viewport)*28./(min(viewport.x,viewport.y)*camera.z);
  vec3 o=vec3(0.,-4.06+centerY,-.60)+eye*23.+xy.x*right+xy.y*up;
  vec3 divisor=mix(eye,vec3(.000001),lessThan(abs(eye),vec3(.000001)));
  float top=stage>=2 && care>0. && care<1.?18.:7.99;
  vec3 close=(o-vec3(8.31,top,6.44))/divisor;
  vec3 far=(o+vec3(8.31,17.,6.44))/divisor;
  vec3 start=min(close,far), finish=max(close,far);
  float t=max(max(start.x,start.y),start.z);
  float end=min(min(finish.x,finish.y),finish.z);
  float eps=fast?.028:.006;
  vec3 p=vec3(0.);
  vec2 h=vec2(99.);
  for(int i=0;i<104;i++){
    if(t>end) break;
    p=o-eye*t;
    h=field(p);
    if(h.x<eps) break;
    t+=h.x*.8;
  }
  if(h.x>=eps || t>end){ color=vec4(0.);return; }
  vec3 n=normalAt(p);
  Material m=surface(p,h.y);
  vec3 u=dFdx(p),v=dFdy(p);
  vec3 s=cross(v,n),r=cross(n,u);
  float area=dot(u,s);
  vec3 gradient=(s*dFdx(m.height)+r*dFdy(m.height))*sign(area);
  vec3 normal=normalize(n-clamp(gradient/max(abs(area),.000001),vec3(-.38),vec3(.38)));
  vec3 key=normalize(up*.88-right*.69+eye*.76);
  vec3 fill=normalize(up*.39+right*.98-eye*.29);
  float ao=fast?1.:occlusion(p,n);
  float sh=fast?1.:shadow(p+n*.039,key);
  float diffuse=sat(.55*dot(normal,key)+.45);
  float backlight=sat(dot(normal,fill));
  vec3 light=vec3(.532,.561,.641)+vec3(.543,.504,.396)*diffuse*(.35+.65*sh)
                  +vec3(.188,.204,.192)*backlight;
  vec3 base=m.color*light*mix(vec3(.92,1.09,1.14)*(ao-.56)+.56,vec3(ao),.31);
  if((h.y<1.5 || h.y>4.5) && p.y>-.1 && m.gloss>.22){
    base*=.928+.062*dot(normal,right)-.034*dot(normal,up);
  }
  float fresnel=pow(1.-sat(dot(n,eye)),3.6);
  vec3 ray=reflect(-eye,normal);
  float lobe=sat(dot(ray,key));
  float side=sat(dot(ray,fill));
  float glint=pow(lobe,14.)*.32+pow(lobe,95.)*.86;
  glint+=pow(side,29.)*.54+pow(side,7.)*.18;
  glint+=.12*pow(sat(dot(ray,up)),5.);
  vec3 col=base+vec3(.94,.975,1.)*ao*(m.gloss*glint*(.26+.74*sh)+fresnel*.178);
  if(wipe>0. && wipe<1.) col+=vec3(.39,.71,.83)*exp(-abs(boundary)*143.);
  col=mix(col,.915+.085*(1.-exp(-max(col-.915,0.)*11.765)),step(.915,col));
  // Fade just the exiting instrument or extracted tooth at the canvas edge.
  float alpha=(h.y>5.5 || (stage==7 && h.y<1.5 && care>0.))
    ?smoothstep(0.,.066,1.-gl_FragCoord.y/viewport.y):1.;
  color=vec4(alpha*(col+.009*(hash(vec3(gl_FragCoord.xy,0.))-.5)),alpha);
}`;

// Nothing runs between interactions. Dragging uses a cheaper lighting pass.
export function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) return null;
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const error = gl.getProgramInfoLog(program);
    const details = gl.getAttachedShaders(program)?.map((s) => gl.getShaderInfoLog(s));
    gl.deleteProgram(program);
    throw new Error([error, ...(details ?? [])].join(' '));
  }
  gl.useProgram(program);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const viewport = uniform('viewport'),
    camera = uniform('camera'),
    centerY = uniform('centerY'),
    reveal = uniform('reveal'),
    roll = uniform('roll'),
    pose = uniform('pose'),
    fromPose = uniform('fromPose'),
    wipe = uniform('wipe'),
    section = uniform('section'),
    support = uniform('support'),
    fast = uniform('fast');
  return {
    draw(view: View, size: number, dragging = false) {
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = size;
        canvas.height = size;
      }
      gl.viewport(0, 0, size, size);
      gl.uniform2f(viewport, size, size);
      gl.uniform3f(camera, view.yaw, view.pitch, view.zoom);
      gl.uniform1f(centerY, view.center ?? 0);
      gl.uniform1f(reveal, view.reveal ?? 1);
      gl.uniform1f(roll, view.roll ?? 0);
      const current = view.transition?.pose ?? {
        stage: Math.round(view.stage),
        severity: view.stage,
        care: +view.treated,
      };
      const from = view.transition?.from ?? current;
      gl.uniform3f(pose, current.stage, current.severity, current.care);
      gl.uniform3f(fromPose, from.stage, from.severity, from.care);
      gl.uniform1f(wipe, view.transition?.wipe ?? 1);
      gl.uniform1i(section, +view.section);
      gl.uniform1i(support, +(view.support !== false));
      gl.uniform1i(fast, +dragging);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteProgram(program);
    },
  };
}
