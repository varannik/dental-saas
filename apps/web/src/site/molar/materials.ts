// Illustrative tissue colours. Material coordinates are fixed in the solid
// so the texture stays registered when the camera moves.
export const materials = /* glsl */ `
struct Material { vec3 color; float gloss; float height; };
const vec3 pearl=vec3(.961,.965,.956);
const vec3 restoration=vec3(.33,.81,.89);

float trabeculae(vec2 p){
  vec2 cell=floor(p);
  float d=2.,nextD=2.;
  for(int j=-1;j<=1;j++)
    for(int i=-1;i<=1;i++){
      vec2 neighbor=cell+vec2(float(i),float(j));
      vec2 point=neighbor+.13+.74*vec2(hash(vec3(neighbor,3.)),hash(vec3(neighbor,7.)));
      float dist=length(p-point);
      nextD=min(nextD,max(d,dist));
      d=min(d,dist);
    }
  return min(nextD-d,1.22-d*1.88);
}

Material boneAndGum(vec3 p){
  float n=grain(p*2.);
  float border=p.y+1.96+.35*sin(p.x*.72)+.14*cos(p.z*1.31)+.19*(n-.5);
  float gap=(stage==7 && care>.33)?max(-p.y-11.7,length(p.xz)-2.):rootSolid(p);
  if(border>0.){
    float ridge=smoothstep(0.,2.7,border);
    vec3 c=mix(vec3(.73,.26,.34),vec3(1.,.64,.63),.28+.55*ridge);
    c+=vec3(.13,.24,.19)*(n-.5)+.031*sin(border*3.5);
    c*=.79+.21*smoothstep(0.,.53,gap);
    return Material(c,.31,noise3(p*18.)*.005+n*.021);
  }
  // A lighter cortical margin around a field of interconnected trabeculae.
  float inside=smoothstep(.0,.5,-border)*smoothstep(.1,.99,gap)
    *smoothstep(0.,1.,7.61-abs(p.x))*smoothstep(.05,.71,16.52+p.y)
    *smoothstep(-1.65,-1.15,p.z);
  vec2 q=p.xy*vec2(1.81,1.41);
  float pores=trabeculae(q+vec2(n,noise3(p*1.8))*.68)+.16*(n-.5);
  float depth=inside*smoothstep(.11,.52,pores)*(.61+.78*n);
  vec3 c=mix(vec3(.989,.851,.742),vec3(.73,.43,.329),depth*.61);
  c+=.139*(n-.47);
  c*=1.-.34*exp(-5.*abs(border));
  c=mix(c,vec3(.74,.32,.28),.8*(1.-smoothstep(.04,.31,gap)));
  return Material(c,.059,n*.022-.052*depth);
}

Material chamber(vec3 p,float d){
  bool endo=stage==5 || stage==6;
  float n=grain(p*4.);
  float center=smoothstep(.0,.53,-d);
  vec3 c=mix(vec3(.59,.075,.088),vec3(1.,.375,.315),.11+center*.84);
  float inflammation=advance(4.)*smoothstep(-5.,1.2,p.y);
  float necrosis=smoothstep(-2.6,.15,p.y+17.*smoothstep(5.,5.62,disease)-2.6)*smoothstep(5.,5.2,disease);
  c=mix(c,vec3(.65,.041,.052),inflammation);
  c=mix(c,vec3(.36,.105,.075),necrosis*.85);
  // The vessels follow the same centre lines as the canals.
  vec2 r=roots(p.y);
  float left=mix(-1.78,r.x,smoothstep(1.,4.84,-p.y));
  float right=mix(1.72,r.y,smoothstep(1.,5.,-p.y));
  float side=p.x<0.?-1.:1.;
  float axis=side<0.?left:right;
  float width=1.-.68*sat(-p.y/14.);
  float vein=p.x-axis+.09*width*sin(2.5*p.y+side)-.14*width*side;
  float nerve=p.x-axis-.08*width*cos(2.27*p.y+side)+.15*width*side;
  float branch=p.x-axis+side*1.15*(p.y+1.13)+.09*sin(p.y*5.);
  float fork=p.x-axis+side*.49*(p.y+.89)+.07*sin(p.y*5.);
  float veins=min(abs(vein),min(max(-p.y-1.12,abs(branch)),max(-p.y-.92,abs(fork))));
  float line=smoothstep(.035,.115,veins/width);
  float core=(1.-smoothstep(.02,.066,abs(nerve)/width));
  float fade=(1.-smoothstep(.87,2.51,p.y))*smoothstep(.01,.18,-d);
  c=mix(c,vec3(.60,.019,.054),fade*(1.-line));
  c=mix(c,vec3(1.,.79,.46),core*fade*.94);
  c+=(n-.5)*.21;
  float relief=n*.024+.065*fade*(core+1.-line);
  if(endo && care>0.){
    float cleaned=smoothstep(.17,.225,care+.014*p.y);
    float sealed=smoothstep(.50,.54,care-.012*p.y);
    vec3 gutta=mix(vec3(.95,.376,.15),vec3(1.,.67,.39),center);
    vec3 seal=mix(gutta,restoration,smoothstep(-1.35,-1.24,p.y));
    if(stage==6 && p.y>-6.56 && abs(p.x-right)<.22 && care>.52+.016*(p.y+6.56))
      seal=mix(vec3(.37,.56,.65),vec3(.91,.96,.99),1.-smoothstep(.02,.23,abs(p.x-right)));
    c=mix(c,vec3(.34,.17,.12)+.1*n,cleaned);
    c=mix(c,seal,sealed);
    relief=mix(relief,n*.017,cleaned);
  }
  return Material(c,.29,relief);
}


// A thin, darker bond line and an enamel-like exterior distinguish the
// restoration. Blue on the section is a teaching aid.
Material repair(vec3 p,float edge,float tint){
  float n=grain(p*3.);
  vec3 porcelain=mix(pearl,vec3(.69,.908,.98),.38);
  vec3 body=mix(porcelain,restoration,section && p.z>-.04?tint:.24*tint);
  body*=.73+.27*smoothstep(.0,.096,edge);
  float pass=mix(-8.,8.,smoothstep(.73,1.,care));
  body+=.16*exp(-sq((pass-p.x-.49*p.y)/.67));
  return Material(body+.047*(n-.5),.59,n*.009);
}

// Mineral loss scatters light at the margins. Warm translucent dentin
// gives way to an amber halo, dark softened walls and tiny rough pits.
Material decay(vec3 p,Material base,float border,float n){
  if(disease<.001 || p.y < -1.34) return base;
  float spot=chalk(p)+.29*(n-.5);
  float white=(1.-smoothstep(-.33,.15,spot))*advance(0.)*(1.-advance(2.));
  if(stage==1 && care>0.) white*=1.-smoothstep(.0,.47,care);
  if(white>0.){
    base.color=mix(base.color,vec3(1.,.982,.866)+.18*(n-.35),white);
    base.gloss=mix(base.gloss,.032,white);
    base.height+=.074*n*white;
  }
  if(disease<=1.) return base;
  float wall=lesion(p);
  float clean=stage==7?0.:stage<5?smoothstep(.035,.35,care):smoothstep(.05,.30,care);
  float exposed=(1.-clean)*smoothstep(.0,.68,advance(1.));
  if(wall>1.34 || exposed==0.) return base;
  float speck=grain(p*11.);
  float fiber=noise3(vec3(atan(p.y-.44,p.x)*64.,length(p.xy)*1.31,p.z*6.));
  float d=wall+.31*(n-.5)+.09*(speck-.5)+.16*(fiber-.5);
  float enamel=smoothstep(-.28,.08,border);
  float halo=(1.-smoothstep(.04,1.06-.57*enamel,d))*exposed;
  float rim=1.-smoothstep(.06,.47,d);
  float wet=1.-smoothstep(.012,.17,wall+.046*(n-.5));
  vec3 amber=mix(vec3(.95,.53,.14),vec3(.60,.49,.41),enamel);
  vec3 stain=mix(amber,vec3(.56,.252,.078),rim);
  // Broad bands follow the depth and orientation of the cavity. Fissures
  // and sheltered overhangs are darker than the exposed dentin floor.
  float fold=grain(p*vec3(1.48,2.24,1.32));
  float deep=smoothstep(.0,1.44,-p.z);
  float floorLight=1.-smoothstep(3.32,5.46,p.y);
  float tone=sat(.25+.37*floorLight+.90*(fold-.47)+.12*sin(3.24*p.x+p.z*2.)-.29*deep);
  vec3 umber=mix(vec3(.187,.072,.035),vec3(.89,.494,.178),tone);
  umber*=1.-.24*advance(4.);
  // Recently fractured cusps expose lighter chips along the dark margins.
  float chip=smoothstep(5.55,6.,disease)*(1.-advance(6.)*.75)*smoothstep(3.09,4.66,length(p.xz));
  umber=mix(umber,base.color,chip*smoothstep(.36,.61,fold)*.58);
  stain=mix(stain,umber,wet*.96);
  stain+=vec3(.21,.14,.089)*((speck-.5)+.69*(n-.5));
  base.color=mix(base.color,stain,halo);
  base.height=mix(base.height,.019*speck+.031*n+.042*fold,halo);
  base.gloss=mix(base.gloss,.064+.31*wet,halo);
  return base;
}

Material toothSurface(vec3 p){
  float n=grain(p*3.);
  vec3 enamel=pearl+vec3(.014,.032,.061)*(n-.58);
  float face=section? smoothstep(-.05,.029,p.z-cutDepth()) : 0.;
  float outer=crown(p);
  float root=rootSolid(p);
  float cej=p.y-.07-.28*sin(p.x*1.06+p.z*.7);
  float band=.035*noise3(p*7.)+.045*n;
  float shell=outer+1.11*smoothstep(.0,3.21,cej)+.42*smoothstep(3.94,5.7,p.y)+band;
  float rind=root+.18+.045*sin(1.9*p.y)+band;
  float border=mix(min(rind,outer+.16),shell,smoothstep(.11,.73,cej));
  float canal=pulp(p.xy);
  if(reveal<1.) canal+=3.2*(1.-exposePulp());
  if(care>0.){
    if(stage==1 && outer>-.29 && chalk(p)<-1.12+1.46*smoothstep(.18,.84,care))
      return repair(p,outer+.29,.89);
    if(stage>=2 && stage<=4 && care>.352 && p.y<=fillingLevel()+.03 && prep(p)<.018)
      return repair(p,.018-prep(p),.84);
    if((stage==5 || stage==6) && p.y>=.15 && care>.49 && p.y<-.04+4.84*smoothstep(.49,.74,care)) {
      float core=max(accessCut(p),-lesion(p));
      if(core>-.015) return repair(p,min(.02-margin(p),core+.015),.92);
    }
  }
  if(canal<0. && face>.25) return chamber(p,canal);
  if(border>0. || face<.05){
    float rim=smoothstep(-.03,.82,shell);
    float stria=sin(99.*atan(p.y-.37,p.x)+5.*n);
    enamel-=vec3(.082,.097,.098)*(1.-rim)*face;
    enamel+=stria*face*.015;
    enamel+=vec3(.014,.015,.027)*sin(.97*p.x+1.46*p.z);
    vec3 cement=mix(vec3(.84,.725,.55),vec3(.99,.886,.72),.19+.76*n);
    vec3 color=mix(cement,enamel,smoothstep(-.02,.13,cej));
    float glaze=1.-smoothstep(.25,.82,reveal);
    color=mix(color,pearl,glaze*.87);
    return decay(p,Material(color,.25+.27*smoothstep(-.5,1.,cej)+.33*glaze,n*.016+sin(37.*p.y+3.*n)*.001),border,n);
  }
  // Dentin has subtle, oriented tubules radiating out from the pulp.
  float fibers=noise3(vec3(atan(p.y-.27,p.x)*107.,length(p.xy)*1.64,0.));
  if(p.y<0.) fibers=noise3(vec3(p.y*34.,p.x*2.5,p.z*2.));
  float shade=.18+.66*smoothstep(.0,2.04,canal)+.07*exp(-sq((border+.15)*5.));
  vec3 ivory=mix(vec3(.92,.59,.31),vec3(1.,.873,.622),shade);
  ivory+=.078*(fibers-.5)+.059*(n-.5);
  ivory*=.91+.09*smoothstep(.0,.16,canal);
  return decay(p,Material(ivory,.123,fibers*.005+n*.021),border,n);
}
Material surface(vec3 p,float id){
  if(id<1.5) return toothSurface(p-vec3(0.,extraction(),0.));
  if(id<2.5) return boneAndGum(p);
  float n=grain(p*4.);
  if(id>5.5){
    vec3 q=burSpace(p);
    float angle=atan(q.z,q.x);
    float shine=.54+.33*cos(angle*3.7)+.12*cos(9.*angle);
    if(q.y<1.59){
      float grit=noise3(q*28.);
      return Material(vec3(.41,.46,.51)+.23*grit+.08*shine,.48,.025*grit);
    }
    vec3 steel=vec3(.46,.53,.58)+.32*shine+.027*sin(q.y*44.);
    if(q.y>2.34 && q.y<2.64) steel=vec3(.133,.488,.576);
    if(q.y>5.04 && q.y<5.18) steel*=.51;
    return Material(steel,1.05,.005*n);
  }
  if(id>4.5){
    p.y-=capLift();
    return repair(p,stage==7?p.y-.5:abs(margin(p)),.43);
  }
  if(id>3.5){
    float y=p.y-fixtureLift();
    if(section && p.z>.09 && abs(p.x)<.88)
      return Material(vec3(.34,.42,.52),1.36,n*.008);
    if(section && p.z>.0) return Material(vec3(.68,.76,.84)+.09*(n-.5),.34,n*.013);
    float brushed=.035*sin(y*39.)+.08*(n-.5);
    return Material(vec3(.47,.56,.64)+brushed,1.13,n*.008);
  }
  float r=abscess(p)+.19*(n-.5);
  vec3 ring=mix(vec3(1.,.342,.18),vec3(.59,.056,.065),smoothstep(-.8,-.1,r));
  vec3 pus=mix(vec3(1.,.64,.15),vec3(1.,.911,.51),n);
  return Material(mix(pus,ring,smoothstep(-.87,-.56,r)),.3,n*.095);
}
`;
