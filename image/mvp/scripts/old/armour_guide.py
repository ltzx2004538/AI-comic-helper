"""Lay the breastplate of the design sheet onto a draft: thin-plate warp by hand-picked point pairs, inside the armour area only.
usage: armour_guide.py DRAFT POINTS.json OUT.png    (all points in 2560-wide picture pixels)
POINTS.json: pairs [[sheet x,y],[picture x,y]], outline = armour contour on the sheet, area = where armour may be seen in the draft (in front of nothing)"""
import json,sys
from pathlib import Path
import cv2,numpy as np
from PIL import Image
P=json.loads(Path(sys.argv[2]).read_text(encoding='utf-8')); D=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((2560,1440),Image.LANCZOS))
S=np.asarray(Image.open(Path(__file__).resolve().parents[3]/'dataset/cloth/服装三视图.png').convert('RGB'))
S=S.copy(); q=np.zeros(S.shape[:2],np.uint8); cv2.line(q,(622,423),(672,388),255,5); cv2.circle(q,(622,423),6,255,-1); S=cv2.inpaint(S,q,4,cv2.INPAINT_TELEA)   # pointer line of the sheet
s=np.array([p[0] for p in P['pairs']],float); t=np.array([p[1] for p in P['pairs']],float)
def U(r2): return r2*np.log(r2+1e-9)
n=len(t); K=U(((t[:,None]-t[None])**2).sum(2))+np.eye(n)*P.get('smooth',50); Q=np.c_[np.ones(n),t]; L=np.block([[K,Q],[Q.T,np.zeros((3,3))]]); w=np.linalg.solve(L,np.r_[s,np.zeros((3,2))])
x0,y0,x1,y1=P['box']; X,Y=np.meshgrid(np.arange(x0,x1),np.arange(y0,y1)); g=np.c_[X.ravel(),Y.ravel()].astype(float)
m=np.zeros(((y1-y0)*(x1-x0),2))
for k in range(0,len(g),50000): h=g[k:k+50000]; m[k:k+50000]=np.c_[U(((h[:,None]-t[None])**2).sum(2)),np.ones(len(h)),h]@w
m=m.reshape(y1-y0,x1-x0,2).astype(np.float32)
z=4; a=np.zeros((S.shape[0]*z,S.shape[1]*z),np.uint8)[:700*z,:1500*z]; cv2.fillPoly(a,[(np.array(P['outline'])*z).astype(np.int32)],255)
c=cv2.remap(S,m[...,0],m[...,1],cv2.INTER_CUBIC); al=cv2.remap(a,m[...,0]*z,m[...,1]*z,cv2.INTER_LINEAR)/255.
ar=np.zeros(D.shape[:2],np.uint8); cv2.fillPoly(ar,[np.array(P['area'],np.int32)],255); ar=cv2.GaussianBlur(ar,(0,0),1.2)[y0:y1,x0:x1]/255.
al=(al*ar)[...,None]
old=np.zeros(D.shape[:2],np.uint8); cv2.fillPoly(old,[np.array(P['old'],np.int32)],255)      # draft armour that sticks out above the new outline becomes skin
old[y0:y1,x0:x1][al[...,0]>.5]=0; B=D.copy()
if P.get('skin',True): B=cv2.inpaint(D,cv2.dilate(old,np.ones((P.get('grow',5),)*2,np.uint8)),9,cv2.INPAINT_TELEA)
for q,col in P.get('extra',[]): B=B.copy(); cv2.fillPoly(B,[np.array(q,np.int32)],col,cv2.LINE_AA)   # pieces the sheet does not show from this side
o=B.astype(float); o[y0:y1,x0:x1]=o[y0:y1,x0:x1]*(1-al)+c*al; Image.fromarray(o.round().astype(np.uint8)).save(sys.argv[3])
e=np.sqrt((((np.c_[K-np.eye(n)*P.get('smooth',50),Q]@w)-s)**2).sum(1)); print('largest point error on the sheet, px:',e.max().round(2))
