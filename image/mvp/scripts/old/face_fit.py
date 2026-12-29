"""Give a redraw the game face: move its face onto the draft's landmarks, then take the eyes from the draft. Skin and light stay from the redraw.
usage: ComfyUI_windows_portable/python_embeded/python.exe -s face_fit.py DRAFT REDRAW OUT [eyes=0.9] [shape=1.0] [blush=0.7] [blush=0.7] [mouth=1] [brows=0.85]"""
import sys, json, tempfile, os
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import map_coordinates, gaussian_filter
sys.path[:0]=[str(Path(__file__).resolve().parent),str(Path(__file__).resolve().parents[1])]; import landmarks
def best(c):
    c=[x for x in c if x['presence']>2.5]           # real faces score above 3, armour below 0
    if not c: return None
    c.sort(key=lambda x:-x['presence']); t=np.array(c[0]['pts']); s=np.ptp(t,0).max()
    return np.mean([p for p in (np.array(x['pts']) for x in c) if np.abs(p-t).mean()<.06*s],0)
def poly(size,ring,off,grow,blur):
    m=Image.new('L',size); q=[tuple(p-off) for p in ring]; d=ImageDraw.Draw(m); d.polygon(q,fill=255)
    if grow: d.line(q+[q[0]],fill=255,width=int(2*grow)); [d.ellipse((x-grow,y-grow,x+grow,y+grow),fill=255) for x,y in q]
    return gaussian_filter(np.asarray(m,float)/255,blur)
def below(a,n):  # skin only, so hair or metal next to a feature does not set its light
    y=lambda z:z@np.array([.299,.587,.114]); return ((y(a)>.18)&(y(n)>.18)&(n[...,0]>n[...,2])&(n[...,2]>.35*n[...,0])).astype(float)+1e-4
def main(draft,redraw,out,eyes=.9,shape=1.,blush=.7,mouth=1.,brows=.85):
    if Path(out).exists(): raise SystemExit(f'{out} exists')
    D,G=(Image.open(p).convert('RGB') for p in (draft,redraw)); D=D.resize(G.size,Image.LANCZOS) if D.size!=G.size else D
    td=tempfile.mkdtemp(); fs=[os.path.join(td,n) for n in ('d.png','g.png')]; D.save(fs[0]); G.save(fs[1]); js=os.path.join(td,'l.json'); landmarks.main(js,fs)
    J=json.loads(Path(js).read_text()); [os.remove(f) for f in fs+[js]]; os.rmdir(td)
    d,g=(best(J['faces'][f]) for f in fs)
    if d is None or g is None: raise SystemExit('no face found in '+('draft' if d is None else 'redraw'))
    s=np.ptp(d,0).max(); gap=np.abs(d-g).mean()/s
    if gap>.25: raise SystemExit('faces are in different places')
    x0,y0=np.maximum(d.min(0)-.5*s,0).astype(int); x1,y1=np.minimum(d.max(0)+.5*s,G.size).astype(int); off=np.array([x0,y0]); w,h=x1-x0,y1-y0
    a,b=(np.asarray(i.crop((x0,y0,x1,y1)),float)/255 for i in (D,G)); R=J['rings']
    # 1 shape: backward displacement known at the landmarks, smooth between them, fading to zero outside the face
    oval=[d[i] for i in R['face_oval'][0]]
    step=max(1,int(s/90)); gy,gx=np.mgrid[0:h:step,0:w:step]; q=np.stack([gx.ravel(),gy.ravel()],1)
    f=RBFInterpolator(d-off,(g-d)*shape,neighbors=40,smoothing=s*.02,kernel='linear')(q).reshape(*gx.shape,2)
    yy,xx=np.mgrid[0:h,0:w].astype(float); fade=poly((w,h),oval,off,.06*s,.07*s)[...,None]
    F=np.stack([map_coordinates(f[...,k],[yy/step,xx/step],order=1,mode='nearest') for k in (0,1)],2)*fade
    n=np.stack([map_coordinates(b[...,c],[yy+F[...,1],xx+F[...,0]],order=3,mode='nearest') for c in range(3)],2).clip(0,1)
    lum=lambda z:z@np.array([.299,.587,.114])
    # 2 even out blush: pull slow colour changes of the skin toward the face's middle colour, brightness untouched
    skin=poly((w,h),oval,off,0,.03*s)
    for e,k in (('left_eye',.06),('right_eye',.06),('lips',.03)): skin=skin*(1-poly((w,h),[d[i] for i in max(R[e],key=lambda r:np.ptp(d[r],0).prod())],off,k*s,.02*s))
    # only below the eyes, so the tiara and star keep their colours
    el,er=(np.mean([d[i] for i in R[e][0]],0)-off for e in ('left_eye','right_eye')); nose=d[1]-off; u=er-el; nv=np.array([-u[1],u[0]])/np.linalg.norm(u); nv*=np.sign((nose-el)@nv)
    skin=skin*np.clip(((xx-el[0])*nv[0]+(yy-el[1])*nv[1])/(.05*s),0,1)
    Y=lum(n)[...,None]; ch=n/(Y+.02); ok=skin*((Y[...,0]>.2)&(ch[...,0]>ch[...,2])); mid=np.array([np.median(ch[...,c][ok>.6]) for c in range(3)])
    bl=lambda z:gaussian_filter(z*ok,.05*s)/(gaussian_filter(ok,.05*s)+1e-3); lo=np.stack([bl(ch[...,c]) for c in range(3)],2)
    red=np.clip((lo[...,0]-lo[...,1])-(mid[0]-mid[1]),0,1)>0; k=(gaussian_filter(red.astype(float),.02*s)*ok*blush)[...,None]
    n=np.clip(n*(1-k)+n*k*(mid/(lo+1e-3)).clip(.7,1.4),0,1)
    # 3 eyes from the draft; brightness follows the redraw; skin takes the new light's colour, the iris keeps most of its own
    iris=np.zeros((h,w))
    for r in R['irises']: iris=np.maximum(iris,poly((w,h),[d[i] for i in r],off,.004*s,.006*s))
    iris=iris[...,None]
    for e in ('left_eye','right_eye'):
        r=[d[i] for i in R[e][0]]; m=poly((w,h),r,off,.035*s,.012*s)*eyes; ring=poly((w,h),r,off,.09*s,.01*s)*(1-poly((w,h),r,off,.04*s,.01*s))
        ca,cn=((z*ring[...,None]).sum((0,1))/ring.sum() for z in (a,n)); L=np.clip(lum(cn)/lum(ca),.5,1.6); C=(cn/lum(cn))/(ca/lum(ca)+1e-3)
        t=np.clip(a*L*(C**.95*(1-iris)+C**.35*iris),0,1); n=n*(1-m[...,None])+t*m[...,None]
    # 4 mouth and eyebrows from the draft: teeth cannot be made by moving a closed mouth
    gapd,gapg=(np.linalg.norm(p[13]-p[14])/s for p in (d,g)); use=mouth*float(np.clip((max(gapd,gapg)-.020)/.012,0,1))  # closed in both: keep the redraw's lips
    print(f'mouth opening draft {gapd:.3f} redraw {gapg:.3f} -> draft mouth {use:.2f}')
    out_lip=max(R['lips'],key=lambda r:np.ptp(d[r],0).prod())
    BR=([70,63,105,66,107,55,65,52,53,46],[300,293,334,296,336,285,295,282,283,276])
    for r,grow,blur,amt,cc in ((out_lip,.022,.010,use,.8),(BR[0],.012,.012,brows,.95),(BR[1],.012,.012,brows,.95)):
        r=[d[i] for i in r]; m=poly((w,h),r,off,grow*s,blur*s)*amt; ring=poly((w,h),r,off,(grow+.05)*s,.01*s)*(1-poly((w,h),r,off,(grow+.012)*s,.008*s))*below(a,n)
        ca,cn=((z*ring[...,None]).sum((0,1))/(ring.sum()+1e-6) for z in (a,n)); L=np.clip(lum(cn)/lum(ca),.5,1.6); C=(cn/lum(cn))/(ca/lum(ca)+1e-3)
        n=n*(1-m[...,None])+np.clip(a*L*C**cc,0,1)*m[...,None]
    G.paste(Image.fromarray((n*255).round().astype('uint8')),(int(x0),int(y0))); G.save(out)
    print(f'{Path(out).name}: moved mean {np.abs(g-d).mean()/s*100:.1f}% max {np.linalg.norm(g-d,axis=1).max()/s*100:.1f}% of face size')
if __name__=='__main__': main(*sys.argv[1:4],*map(float,sys.argv[4:]))
