// A solid model in millimetres. The cervical line is near y = 0, mesial is
// negative x, and the buccal half faces +z. A section removes that half.
// The cut follows representative canals, projected into a common plane.
export const model = /* glsl */ `
uniform vec3 pose, fromPose;
uniform float wipe;
int stage;
uniform bool section, support;
// The landing camera cuts through the crown from the buccal side.
// At reveal = 1 the surface is identical to the interactive guide.
uniform float reveal;
float cutDepth(){return 5.35*(1.-smoothstep(.20,.89,reveal));}
float exposePulp(){return 1.-smoothstep(.1,1.65,cutDepth());}
float disease, care;
const float PI = 3.14159265;

float sat(float v){ return clamp(v,0.,1.); }
float sq(float x){ return x*x; }
float gauss(vec2 p){ return exp(-dot(p,p)); }
float smoothMin(float a,float b,float k){
  float h = max(k-abs(a-b),0.)/k;
  return min(a,b)-h*h*k*.25;
}
float smoothMax(float a,float b,float k){ return -smoothMin(-a,-b,k); }
float oval(vec2 p,vec2 r){ return (length(p/r)-1.)*min(r.x,r.y); }
float rounded(vec2 p,vec2 r,float k){
  vec2 q=abs(p)-r+k;
  return length(max(q,0.))+min(max(q.x,q.y),0.)-k;
}
float hash(vec3 p){
  p=fract(p*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yxz+33.33);
  return fract((p.x+p.y)*p.z);
}
float noise3(vec3 p){
  vec3 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),
                 mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),
                 mix(hash(i+vec3(0,1,1)),hash(i+vec3(1)),f.x),f.y),f.z);
}
float grain(vec3 p){
  return noise3(p)*.54+noise3(2.17*p)*.28+noise3(4.69*p)*.13+noise3(9.5*p)*.05;
}

// Five asymmetrical cusps, marginal ridges, central fossa and branching fissures.
float occlusal(vec2 p) {
  float x=p.x,z=p.y;
  float ridges=1.87*gauss((p-vec2(-2.78,-2.67))/vec2(2.13,2.23))
              +1.57*gauss((p-vec2(2.07,-2.44))/vec2(2.14,2.23))
              +1.52*gauss((p-vec2(-2.82,2.34))/vec2(2.17,2.14))
              +1.30*gauss((p-vec2(1.27,2.38))/vec2(1.68,2.05))
              +1.00*gauss((p-vec2(3.94,1.26))/vec2(1.35,1.68));
  float groove=abs(z-.18*sin(1.8*x)+.17);
  float side=abs(x+.62+.30*sin(z*1.3)+.11*z);
  float distal=abs(x-2.85+.26*sin(z*2.3)-.14*z);
  float fissure=min(groove,min(side,max(distal,-z)));
  float pits=.35*exp(-6.*fissure)*sat(1.9-length(p)*.39)
    +.38*gauss((p-vec2(-.41,-.11))/vec2(1.14,.86));
  return 5.78+ridges+.43*exp(-sq((abs(x)-4.32)/.9))-pits;
}
float crown(vec3 p){
  float y=p.y;
  vec2 q=p.xz;
  float h=smoothstep(-.7,3.34,y);
  q.x+=.16*h;
  q.y+=.42*h;
  float taper=smoothstep(3.63,8.1,y);
  vec2 radii=vec2(4.55,4.34)+vec2(1.22,.86)*h
    -vec2(.64,.84)*taper;
  radii.y-=.40*smoothstep(1.,5.4,q.x);
  radii.x-=.22*(1.-smoothstep(-5.,-2.,q.y));
  float contour=rounded(q,radii,3.14);
  contour+=h*(.09*sin(q.x*1.36+q.y*.6)+.065*sin(q.y*1.4));
  if(y>2.5){
    contour+=smoothstep(2.5,5.,y)*(.21*exp(-sq((q.x+.57)/.4))+.16*exp(-sq((q.x-2.77)/.36)));
    contour=smoothMax(contour,y-occlusal(q),1.39);
  }
  return max(contour,-y-1.3);
}
vec2 roots(float y){
  float a=sat((-y-1.)/13.);
  return vec2(-2.40-1.53*sin(a*2.52)+.5*a*a,
               2.36+1.82*sin(a*1.46)+.12*sin(a*4.1));
}
float rootSolid(vec3 p) {
  float a=sat((-p.y-1.9)/12.25);
  vec2 c=roots(p.y);
  float left=oval(p.xz-vec2(c.x,-.2*a),vec2(2.13-1.51*a,3.84-2.68*a));
  float right=oval(p.xz-vec2(c.y,.15*a),vec2(2.06-1.42*a,3.44-2.52*a));
  left=smoothMax(left,-p.y-14.,1.23);
  right=smoothMax(right,-p.y-13.35,1.1);
  float trunk=smoothMax(rounded(p.xz,vec2(4.51,4.31),3.35),-p.y-2.86,1.26);
  return max(smoothMin(trunk,min(left,right),1.58), p.y-.36);
}
// Radius measured from the pulp space. The horns lie beneath the cusps.
// Deliberately widen the lumens, vessels and cementum for screen legibility.
float pulp(vec2 p){
  vec2 c=roots(p.y);
  float a=sat(-p.y/13.8);
  float r=.47-.32*a;
  float lx=mix(-1.78,c.x,smoothstep(1.,4.84,-p.y));
  float rx=mix(1.72,c.y,smoothstep(1.,5.,-p.y));
  float canals=min(max(abs(p.x-lx)-r,-p.y-13.96),
                   max(abs(p.x-rx)-r*.94,-p.y-13.31));
  float chamber=rounded(p-vec2(-.12,.29),vec2(2.14,1.52),.81);
  float horn=abs(p.x+.16)-1.78;
  chamber=smoothMin(chamber,oval(vec2(horn,p.y-1.59),vec2(.54,1.12-.12*p.x)),.46);
  chamber=smoothMin(chamber,oval(p-vec2(.03,1.61),vec2(.42,.63)),.4);
  return smoothMin(chamber,max(canals,p.y-.02),1.42);
}

// Continuous disease severity keeps the same pit and dentin front registered
// during progression. The narrow fissure opens into a wider undermined area.
// The cavity is actual missing volume. The surrounding tissue is shaded
// separately, including demineralization beyond the visible opening.
float advance(float n) { return sat(disease-n); }
float lesion(vec3 p){
  float a=advance(1.), b=advance(2.), c=advance(3.), e=advance(4.);
  float y=p.y;
  float kink=.08*sin(4.9*y+2.7*p.z)+.09*sin(2.1*y-p.z);
  float spread=b+.68*c+.67*e;
  float opening=.40+.43*b+.64*c+.66*e;
  float under=exp(-sq((y-4.47)/(.47+.50*spread)));
  float width=opening+(.58*b+.16*c)*under;
  float center=-.61+.33*b+.41*c+.24*e+.12*under;
  float x=p.x-center+.12*sin(2.3*p.z)+kink;
  float z=p.z+.28-.18*sin(1.8*p.x);
  float rim=length(vec2(x,z*.90))-width;
  // Branches erode along the occlusal grooves at different rates.
  float groove=max(abs(z)-.105-.11*spread,abs(x+.11)-opening-.41-.32*spread);
  float fissure=max(abs(x+.24)-.115-.04*spread,abs(z)-opening-.52);
  rim=smoothMin(rim,max(min(groove,fissure),5.34-y),.17);
  float floorY=6.14-1.14*a-1.08*b-.55*c-1.64*e;
  float floorDist=floorY-y+.49*sq(x/max(width,.49))+.06*z*z-.14*sin(2.7*x+.72*z);
  float d=smoothMax(rim,floorDist,.23+.27*spread);
  // A second surface lesion in the advanced examples.
  if(disease>3. && disease<6.7) {
    vec3 q=p-vec3(-6.36+1.13*c+.16*e-2.8*smoothstep(6.,6.7,disease),3.52,-.23);
    d=smoothMin(d,length(q*vec3(1.,1.14,.72))-.72*c-.46*e,.36);
  }
  if(disease>5.){
    float height=9.91-7.04*smoothstep(5.49,5.96,disease)-2.17*advance(6.)-.17*advance(7.);
    float split=.28*sin(p.x*2.38+p.z)+.09*cos(3.7*p.z)+.15*sin(1.37*p.x);
    split+=.64*(noise3(vec3(p.xz*1.33,1.36))-.5);
    split-=.43*sat((abs(p.x)-3.82)*1.06);
    split+= (1.-advance(6.))*(.33*p.x-.52*cos(p.x*.94));
    d=smoothMin(d,height-y-split,.67);
  }
  if(abs(d)<.68){
    float grit=.126*(noise3(p*2.86)-.5)+.038*(noise3(p*7.5)-.5);
    d+=(grit+.046*sin(p.x*4.58+p.z*3.6)*sin(4.2*y))*(1.-smoothstep(.34,.67,abs(d)));
  }
  return d;
}
float chalk(vec3 p){
  vec3 q=p-vec3(-.58,5.64,-.26);
  return length(q*vec3(.92,1.32,.71))+.056*sin(p.x*9.+p.z*4.)-.99*min(1.,disease);
}
float abscess(vec3 p){
  float healing=stage==7?smoothstep(.01,.18,care):smoothstep(.03,.38,care);
  float size=(1.58*smoothstep(5.44,6.,disease)+.51*advance(6.)+.69*advance(7.))*(1.-healing);
  vec3 q=p-vec3(-2.98,-13.96,-.51);
  float boundary=length(q*vec3(.89,1.05,.87));
  return boundary-size+.11*sin(p.x*3.4)*cos(p.y*3.3)+.094*sin(q.x*1.9+q.y*2.7);
}

// The bur sweeps the damaged groove, then withdraws before filling.
float prepFloor(){return stage==2?4.47:stage==3?3.58:2.94;}
float prepAxis(){return stage==2?-.60:stage==3?-.12:.32;}
float cuttingLevel(){
  return mix(10.8,5.98,smoothstep(.012,.108,care))
     -(5.98-prepFloor())*smoothstep(.108,.268,care);
}
vec3 burSpace(vec3 p){
  float sweep=sin(41.*(care-.12))*smoothstep(.04,.16,care)*(1.-smoothstep(.24,.34,care));
  float x=prepAxis()+(stage==2?.29:stage==3?.96:1.34)*sweep;
  float travel=6.*(1.-smoothstep(.0,.072,care))+13.*smoothstep(.282,.382,care);
  p-=vec3(x,cuttingLevel()+travel,-.26);
  p.x-=p.y*(.074+.079*sweep);
  return p;
}
float bur(vec3 p){
  vec3 q=burSpace(p);
  float r=length(q.xz);
  float head=stage==2?.39:.54;
  float bit=length(vec3(q.x,q.y-clamp(q.y,head,1.22),q.z))-head;
  float shaft=max(r-.237-.096*smoothstep(1.85,2.22,q.y),1.19-q.y);
  float chuck=max(r-.54-.27*smoothstep(4.4,5.1,q.y),4.28-q.y);
  return smoothMin(bit,smoothMin(shaft,chuck,.16),.11);
}

// The prepared space has a wider entrance and a smoother base. Fill is
// built up from the floor in layers. An onlay or a crown seats separately.
float prep(vec3 p){
  float width=stage==2?.91:stage==3?1.88:2.72;
  vec2 q=p.xz-vec2(prepAxis(),-.25);
  float wall=length(q*vec2(1.,.9))-width-.065*(p.y-4.35);
  float d=smoothMax(wall,prepFloor()-p.y+.18*sq(q.x/width),.63);
  if(stage==4) d=min(d, length((p-vec3(-5.15,3.52,-.23))*vec3(1.,1.14,.72))-.99);
  return d;
}
float margin(vec3 p){
  if(stage==4) return p.y-(4.42+.21*sin(p.x*1.03)+.09*cos(2.*p.z));
  float seat=length(p.xz*vec2(.98,1.02))-(3.86-.23*max(.0,p.y-.55));
  return max(min(seat,p.y-.51),p.y-4.72+.09*sq(p.x));
}
float extraction(){return stage==7?32.*smoothstep(.032,.31,care):0.;}
float capLift(){return stage==4?5.7*(1.-smoothstep(.60,.92,care)):6.4*(1.-smoothstep(.71,.97,care));}
float fillingLevel(){
  float step1=smoothstep(.352,.554,care),step2=smoothstep(.52,.81,care);
  return mix(mix(prepFloor()-.12,stage==4?3.68:5.12,step1),7.65,step2);
}

// Keep a peripheral collar of sound dentin when preparing the crown.
// The central access opens the chamber without cutting across both roots.
float accessCut(vec3 p){
  float access=2.23+.17*p.y-length(p.xz-vec2(-.12,0.));
  float shoulder=p.y-(stage==5?2.24:1.41)+.068*p.x;
  return max(margin(p),max(shoulder,min(access,p.y-.17)));
}
float tooth(vec3 p){
  float d=rootSolid(p);
  if(p.y>-.77) d=mix(d,crown(p),smoothstep(-.77,.31,p.y));
  if(p.y> -1.6 && disease>1. && d<1.5){
    float cavity=lesion(p);
    if(care>0. && stage<5) {
      float prepared=prep(p);
      float drill=cuttingLevel()-.54*smoothstep(.245,.319,care);
      cavity=min(cavity,max(prepared,drill-p.y));
      // Replace material only inside the prepared region, with a rounded meniscus.
      if(care>.352) cavity=max(cavity,fillingLevel()-p.y+.026*sin(p.x*2.7+p.z));
    }
    d=smoothMax(d,-cavity,.053);
  }
  if(care>0. && stage>=4 && stage<=6){
    if(stage==4) d=max(d,min(margin(p),p.y-8.2+4.48*smoothstep(.02,.31,care)));
    else {
      float cut=8.4-8.23*smoothstep(.01,.29,care);
      d=max(d,min(accessCut(p),p.y-cut));
      // Grow the core from the cleaned chamber before seating the cap.
      if(care>.49 && p.y>-.95){
        float rise=-.06+4.84*smoothstep(.49,.74,care);
        float core=max(max(margin(p),crown(p)),max(-p.y,p.y-rise));
        d=min(d,core);
      }
    }
  }
  if(section){
    float relief=.083+.24*smoothstep(-.98,-.02,d);
    float canal=pulp(p.xy);
    float bulge=.30*(1.-smoothstep(-.35,.095,canal))-.069*exp(-sq((canal-.045)*8.));
    if(stage==5 || stage==6){
      float cleaned=smoothstep(.17,.225,care+.014*p.y);
      float sealed=smoothstep(.50,.54,care-.012*p.y);
      bulge=mix(bulge,-.22*(1.-smoothstep(-.27,.02,canal)),cleaned);
      bulge=mix(bulge,.21*(1.-smoothstep(-.27,.02,canal)),sealed);
    }
    d=smoothMax(d,p.z-cutDepth()-relief-bulge*exposePulp(),.14);
  }
  return d;
}

// Drive the thread down its helix, place the abutment and then seat a
// separate replacement crown. The cut exposes the axial retaining screw.
float fixtureLift(){return 13.2*(1.-smoothstep(.34,.73,care));}
float implant(vec3 p){
  float lift=fixtureLift();
  float y=p.y-lift;
  float shaft=length(p.xz);
  float taper=smoothstep(7.,12.,-y);
  float turn=lift*1.15;
  float thread=.29*abs(fract(-y*1.15+atan(p.z,p.x)/(2.*PI)-turn)-.5)*2.;
  float pin=smoothMax(shaft-1.9+.75*taper-thread*smoothstep(2.,3.,-y),-y-12.,.83);
  float phase=3.*(atan(p.z,p.x)-2.*PI*turn)+.53*y;
  float flute=.34*smoothstep(.69,.98,cos(phase))*smoothstep(6.,9.,-y);
  float body=max(max(pin+flute,y+1.44),y+12.12-11.*smoothstep(.28,.39,care));
  if(care>.62){
    float h=p.y-6.9*(1.-smoothstep(.62,.80,care));
    float neck=max(shaft-(h>.0?2.26-.27*h:1.54),max(-h-1.52,h-3.8));
    neck=max(neck,h+1.52-5.34*smoothstep(.62,.69,care));
    body=min(body,neck);
    if(section){
      float screwRadius=h>-.88?.81:.49+.10*sin(15.*h);
      float screw=max(shaft-screwRadius,max(-5.32-h,h-1.73));
      return min(smoothMax(body,p.z-.08,.12),max(screw,h+5.32-7.06*smoothstep(.65,.73,care)));
    }
  }
  return section?smoothMax(body,p.z-.08,.12):body;
}
float cap(vec3 p){
  float d=crown(p);
  if(stage==7) {
    d=smoothMax(d,.50-p.y,2.15);
    d=max(d,min(2.26-.27*p.y-length(p.xz),3.8-p.y));
  }
  else d=smoothMax(d,-margin(p),.11);
  if(section) d=smoothMax(d,p.z-.17,.11);
  return d;
}

float gumLine(vec3 p) {
  return .41+.79*exp(-sq((abs(p.x)-5.43)*.87))+.21*sin(.94*p.z+.45*p.x)+.10*cos(1.42*p.x);
}
float jaw(vec3 p){
  float width=7.83-.67*smoothstep(2.,16.,-p.y);
  float outline=rounded(p.xz,vec2(width,6.02),3.24);
  float edge=-1.18+.19*cos(p.x*.68)+.44*smoothstep(-2.4,-1.4,p.y);
  float slab=smoothMax(outline,p.z-edge,1.22);
  float collar=gumLine(p);
  float bone=smoothMax(slab,-16.81-p.y,2.26);
  bone=smoothMax(bone,p.y-collar,.82);
  if(reveal<1.) bone=smoothMax(bone,p.y+17.4-19.5*smoothstep(.43,1.,reveal),.7);
  // Socket follows the root profile, leaving the broken dentin visible
  // above the gum even when the entire occlusal surface has been lost.
  if((disease>5. || (stage==5 && care>0.)) && (stage!=7 || care<.44)){
    float socket=stage==7?1.-smoothstep(.22,.44,care):1.;
    float cavity=-rootSolid(vec3(p.x,min(-.04,p.y),p.z));
    float exposed=max(smoothstep(5.,5.72,disease),smoothstep(.0,.21,care));
    bone=max(bone,cavity-3.*(1.-socket*exposed));
  }
  if(stage==7 && care>0.) {
    bone=smoothMax(bone,min(p.y+11.05,1.72-length(p.xz))-3.*(1.-smoothstep(.33,.64,care)),.34);
  }
  return bone;
}

vec2 field(vec3 p) {
  vec2 hit=vec2(support?jaw(p):100.,2.);
  if(stage!=7 || care<.31){
    float natural=tooth(p-vec3(0.,extraction(),0.));
    if(natural<hit.x) hit=vec2(natural,1.);
  }
  if(stage==7 && care>.28){
    float fixture=implant(p);
    if(fixture<hit.x) hit=vec2(fixture,4.);
  }
  if(stage>=4 && care>(stage==4?.54:.67)){
    float lift=capLift();
    float shell=cap(p-vec3(0.,lift,0.));
    float reveal=stage==4?smoothstep(.54,.64,care):smoothstep(.67,.77,care);
    shell=max(shell,p.y-lift+1.-9.*reveal);
    if(shell<hit.x) hit=vec2(shell,5.);
  }
  if(disease>5. && p.y< -8. && p.z<3.4 && care<.38){
    float sack=smoothMax(abscess(p),p.z-.10,.38);
    if(sack<hit.x) hit=vec2(sack,3.);
  }
  if(stage>=2 && stage<=4 && care>.0 && care<.382){
    float tool=bur(p);
    if(tool<hit.x) hit=vec2(tool,6.);
  }
  return hit;
}
`;
