"""Remove thin seams and stitching from smooth fabric without AI: follow each line, fill it from the cloth on both sides.
A diffusion repaint keeps such lines (or invents new stitches), because they are part of the shapes it is told to keep."""
import cv2,numpy as np
def cloth_mask(lab,lines):
    """The blue cloth the lines lie on, with the stars filled in; skin, tights and belt stay outside."""
    b=cv2.GaussianBlur(lab[...,2],(0,0),1.5); a=cv2.GaussianBlur(lab[...,1],(0,0),1.5); m=((b<-1.5)&(b<a+2)).astype(np.uint8); m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8))
    near=np.zeros_like(m); [cv2.polylines(near,[np.array(l,float).round().astype(np.int32)],False,1,25) for l in lines]
    n,c,st,_=cv2.connectedComponentsWithStats(m); hit=np.bincount(c[(near>0)&(m>0)],minlength=n); out=np.zeros_like(m)
    for i in range(1,n):
        if hit[i]>200:
            cs,_=cv2.findContours((c==i).astype(np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_NONE); cv2.drawContours(out,cs,-1,1,-1)
    return out
def snap(L,line,inside,reach=10):
    """Move a roughly drawn line onto the real one: the strongest thin dark/light line within `reach`, with small sideways steps."""
    p=np.array(line,float); d=np.r_[0,np.cumsum(np.hypot(*np.diff(p,axis=0).T))]; n=max(2,int(d[-1]/2)); s=np.linspace(0,d[-1],n)
    q=np.c_[np.interp(s,d,p[:,0]),np.interp(s,d,p[:,1])]; q[1:-1]=cv2.blur(q.astype(np.float32),(1,9),borderType=cv2.BORDER_REPLICATE)[1:-1]
    t=np.gradient(q,axis=0); t/=np.maximum(np.hypot(*t.T),1e-6)[:,None]; nrm=np.c_[-t[:,1],t[:,0]]; o=np.arange(-reach,reach+1)
    k=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(7,7)); r=np.maximum(cv2.morphologyEx(L,cv2.MORPH_BLACKHAT,k),cv2.morphologyEx(L,cv2.MORPH_TOPHAT,k)); r=np.where(inside,np.minimum(r,12),-6).astype(np.float32)
    x=q[:,:1]+nrm[:,:1]*o; y=q[:,1:]+nrm[:,1:]*o; c=cv2.remap(r,x.astype(np.float32),y.astype(np.float32),cv2.INTER_LINEAR); c=cv2.blur(c,(1,7))-.06*np.abs(o)   # dashes: average along the line
    best=c[0].copy(); back=[]
    for i in range(1,n):
        m=np.stack([np.r_[np.full(max(0,-j),-1e9),best[max(0,j):len(o)+min(0,j)],np.full(max(0,j),-1e9)]-.5*abs(j) for j in (-1,0,1)]); a=m.argmax(0); back.append(a-1); best=m.max(0)+c[i]
    j=int(best.argmax()); path=[j]
    for a in back[::-1]: j+=int(a[j]); path.append(j)
    return q+nrm*o[path[::-1]][:,None]
def erase(img,lines,width=9,reach=10,seed=1):
    """img: RGB float array; lines: lists of [x,y]. Returns the picture and the mask of changed pixels."""
    a=img.astype(np.float32); L=cv2.cvtColor(np.clip(a/255,0,1),cv2.COLOR_RGB2LAB); cloth=cloth_mask(L,lines); L=L[...,0]; inside=cv2.erode(cloth,np.ones((9,9),np.uint8))>0; free=cv2.erode(cloth,np.ones((5,5),np.uint8))>0; band=np.zeros(L.shape,np.uint8)
    for l in lines: cv2.polylines(band,[np.round(snap(L,l,inside,reach)*8).astype(np.int32)],False,255,width,cv2.LINE_8,3)
    band=(band>0)&free; light=cv2.morphologyEx(L,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8))>58   # white star or dark cloth: never mix them
    edge=cv2.morphologyEx(light.astype(np.uint8),cv2.MORPH_GRADIENT,np.ones((7,7),np.uint8))>0; fill=a.copy(); todo=band&~edge
    for c in (light,~light):
        src=(c&~band&~edge&free).astype(np.float32); num=0; den=0
        for s,g in ((4,1.),(9,.02),(20,.0005)): num=num+g*cv2.GaussianBlur(a*src[...,None],(0,0),s); den=den+g*cv2.GaussianBlur(src,(0,0),s)
        m=todo&c; fill[m]=(num/np.maximum(den,1e-9)[...,None])[m]
    hi=a-cv2.GaussianBlur(a,(0,0),2); ok=free&~cv2.dilate((band|edge).astype(np.uint8),np.ones((9,9),np.uint8)).astype(bool)   # carry the weave over from beside the line
    grain=np.zeros_like(a); left=todo.copy()
    for d in (14,-14,20,-20,28,-28):
        for ax in (1,0):
            v=np.roll(ok&(light==np.roll(light,-d,ax)),d,ax)&left&(np.roll(light,d,ax)==light); grain[v]=np.roll(hi,d,ax)[v]; left&=~v
    w=cv2.GaussianBlur(todo.astype(np.float32),(0,0),1.)*(~edge); w=np.clip(w*1.6,0,1)[...,None]; return a*(1-w)+(fill+grain*.8)*w,w[...,0]
