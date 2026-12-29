"""Keep the whole game face; take only skin colour and overall light from the redraw.
usage: ComfyUI_windows_portable/python_embeded/python.exe -s face_keep.py DRAFT REDRAW OUT [amount=1] [light=0]
light=1 keeps the shadows of the draft (dark or one-sided light); 0 = v10, level taken from the redraw"""
import sys, json, tempfile, os
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import map_coordinates, gaussian_filter as gf
sys.path[:0]=[str(Path(__file__).resolve().parent),str(Path(__file__).resolve().parents[1])]; import landmarks
from face_fit import best, poly
BR=([70,63,105,66,107,55,65,52,53,46],[300,293,334,296,336,285,295,282,283,276])
lum=lambda z:z@np.array([.299,.587,.114])
def wmed(x,m): return np.array([np.median(x[...,c][m]) for c in range(3)])
def _fill(size,q):
    from PIL import ImageDraw
    m=Image.new('L',size); ImageDraw.Draw(m).polygon([tuple(p) for p in q],fill=255); return np.asarray(m,float)/255
def main(draft,redraw,out,amount=1.,light=0.):
    if Path(out).exists(): raise SystemExit(f'{out} exists')
    D,G=(Image.open(p).convert('RGB') for p in (draft,redraw)); D=D.resize(G.size,Image.LANCZOS) if D.size!=G.size else D
    td=tempfile.mkdtemp(); fs=[os.path.join(td,n) for n in ('d.png','g.png')]; D.save(fs[0]); G.save(fs[1]); js=os.path.join(td,'l.json'); landmarks.main(js,fs)
    J=json.loads(Path(js).read_text()); [os.remove(f) for f in fs+[js]]; os.rmdir(td)
    d,g=(best(J['faces'][f]) for f in fs); R=J['rings']
    if d is None or g is None or np.abs(d-g).mean()>.25*np.ptp(d,0).max(): raise SystemExit('no matching face')
    s=np.ptp(d,0).max(); x0,y0=np.maximum(d.min(0)-.5*s,0).astype(int); x1,y1=np.minimum(d.max(0)+.5*s,G.size).astype(int); off=np.array([x0,y0]); w,h=x1-x0,y1-y0
    a,b=(np.asarray(i.crop((x0,y0,x1,y1)),float)/255 for i in (D,G)); P=lambda r,gr,bl:poly((w,h),[d[i] for i in r],off,gr*s,bl*s)
    oval=R['face_oval'][0]; lips=max(R['lips'],key=lambda r:np.ptp(d[r],0).prod()); yy,xx=np.mgrid[0:h,0:w].astype(float)
    # redraw moved onto the draft's outline, so jaw and neck meet
    st=max(1,int(s/90)); gy,gx=np.mgrid[0:h:st,0:w:st]; f=RBFInterpolator(d-off,g-d,neighbors=40,smoothing=s*.02,kernel='linear')(np.stack([gx.ravel(),gy.ravel()],1)).reshape(*gx.shape,2)
    F=np.stack([map_coordinates(f[...,k],[yy/st,xx/st],order=1,mode='nearest') for k in (0,1)],2)*P(oval,.16,.06)[...,None]
    n=np.stack([map_coordinates(b[...,c],[yy+F[...,1],xx+F[...,0]],order=3,mode='nearest') for c in range(3)],2).clip(0,1)
    Ya,Yn=lum(a),lum(n); ca,cn=a/(Ya[...,None]+.01),n/(Yn[...,None]+.01)
    eyes=np.maximum(P(R['left_eye'][0],.035,.012),P(R['right_eye'][0],.035,.012)); br=np.maximum(P(BR[0],.012,.01),P(BR[1],.012,.01)); lp=P(lips,.004,.006)
    iris=np.max([P(r,.004,.006) for r in R['irises']],0); feat=np.maximum.reduce([eyes,br,lp])
    # area: inside the outline, under the brow tops, not where either image has hair or metal
    el,er=(d[R[e][0]].mean(0)-off for e in ('left_eye','right_eye')); u=er-el; v=np.array([-u[1],u[0]])/np.linalg.norm(u); v*=np.sign((d[1]-off-el)@v)
    H=(xx-el[0])*v[0]+(yy-el[1])*v[1]; top=min((d[i]-off-el)@v for r in BR for i in r)
    hair=np.maximum(gf((Yn<.13).astype(float),.006*s),gf((Ya<.10).astype(float),.006*s))*(1-np.maximum.reduce([P(R['left_eye'][0],.06,.012),P(R['right_eye'][0],.06,.012),P(BR[0],.02,.01),P(BR[1],.02,.01),P(lips,.02,.01)]))
    big=np.maximum(gf((Yn<.13).astype(float),.025*s),gf((Ya<.10).astype(float),.025*s)); hair=np.maximum(hair,np.clip((big-.6)/.2,0,1)*(1-np.maximum.reduce([P(R['left_eye'][0],.03,.012),P(R['right_eye'][0],.03,.012),P(lips,.02,.01)])))
    hair=np.maximum(hair,gf(((cn[...,2]<.55)&(H<-.09*s)).astype(float),.008*s))   # tiara
    c0=d[oval].mean(0); inner=gf(_fill((w,h),[(c0+(d[i]-c0)*.955)-off for i in oval]),.018*s)
    along=np.abs(((xx-(el+er)[0]/2)*u[0]+(yy-(el+er)[1]/2)*u[1])/np.linalg.norm(u)); hc=min((d[i]-off-el)@v for i in (107,336))   # tiara tip hangs between the brows
    hair=np.maximum(hair,np.clip((.13*s-along)/(.03*s),0,1)*np.clip((hc+.045*s-H)/(.02*s),0,1)*(1-np.clip(1.5*np.maximum(P(BR[0],.03,.008),P(BR[1],.03,.008)),0,1)))
    M=inner*np.clip((H-top)/(.03*s)+.6,0,1)*(1-np.clip(hair*1.6,0,1))
    sk=(P(oval,0,.004)>.9)&(feat<.05)&(H>.02*s)&(Yn>.2)&(Ya>.15); T=wmed(cn,sk); A=wmed(ca,sk)
    wt=(sk).astype(float); lo=lambda z,k:gf(z*wt,k*s)/(gf(wt,k*s)+1e-3)
    # brightness: the draft's own modelling, matched in level and range to the redraw, with a little of its light direction
    ma,mn=np.median(Ya[sk]),np.median(Yn[sk]); sa,sn=Ya[sk].std(),Yn[sk].std(); Y=np.clip((Ya/ma)**np.clip(sn/mn/(sa/ma),.8,1.35)*mn,0,1)
    r=(lo(Yn,.14)/(lo(Y,.14)+1e-3)).clip(.6,1.5)**.35; Y=Y*r+.35*(Yn-gf(Yn,.008*s))*(1-feat)*(Yn>.2)
    if light:   # draft shading as it is, exposure matched on the neck and shoulders below the jaw
        nk=(P(oval,.02,.004)<.05)&(H>.5*s)&(Yn>.12)&(Ya>.12)&(np.abs(cn[...,0]-T[0])<.25)&(np.abs(ca[...,0]-A[0])<.25)
        g0=float(np.clip(np.median(Yn[nk]/Ya[nk]),.75,1.3)) if nk.sum()>500 else 1.; print('neck exposure',round(g0,2),int(nk.sum()))
        Y=Y*(1-light)+light*np.clip(Ya*g0+.35*(Yn-gf(Yn,.008*s))*(1-feat)*(Yn>.2),0,1)
    # colour: slow colour casts of the game light removed, one skin tone from the redraw
    gain=T/A; k=np.clip((np.abs(gain-1).max()-.08)/.2,0,1)   # neutral draft light: keep its own colours
    flat=T*np.stack([(ca[...,c]/(lo(ca[...,c],.02)+1e-3)).clip(.93,1.07) for c in range(3)],2); sc=ca*gain*(1-k)+flat*k; C=sc*(1-feat[...,None])
    ec=ca*(gain*(1-iris[...,None])+gain**.35*iris[...,None])
    ec=ec*(1-(k*.8*(1-iris))[...,None])+(.55*T+.45)*(k*.8*(1-iris))[...,None]   # coloured game light around the eyes becomes neutral-warm shadow
    lm=lp>.8; red=lm&(ca[...,0]>1.35); lc=ca*gain
    rn=lm&(cn[...,0]>1.35)
    if red.sum()>50 and rn.sum()>50: q=(wmed(cn,rn)/wmed(ca,red))*np.array([1,1,1]); t=np.clip((ca[...,0]-1.1)/.25,0,1)[...,None]; lc=ca*(gain*(1-t*k)+q*t*k)
    e=np.maximum(eyes,br)*(1-lp); C=C+(ec*e[...,None]+lc*lp[...,None])*(feat/(e+lp+1e-6))[...,None]
    C/=lum(C)[...,None]+1e-6
    C=1+(C-1)*(1-.14*(1-feat)*(1-k))[...,None]; new=np.clip(C*Y[...,None],0,1)
    shut=1-np.clip((max(np.linalg.norm(p[13]-p[14]) for p in (d,g))/s-.020)/.012,0,1); M=M*(1-P(lips,.012,.008)*shut*k)   # shut lips under coloured light: the redraw's lips, already on the draft's shape
    M=(M*amount)[...,None]; res=n*(1-M)+new*M
    G.paste(Image.fromarray((res*255).round().astype('uint8')),(int(x0),int(y0))); G.save(out); print(Path(out).name,'draft skin',A.round(2),'new skin',T.round(2),'contrast',round(sa/ma,2),round(sn/mn,2))
if __name__=='__main__': main(*sys.argv[1:4],*map(float,sys.argv[4:]))
