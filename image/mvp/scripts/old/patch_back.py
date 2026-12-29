"""Put a repaired close-up back into the whole page with soft edges and the page's own colour.
usage: patch_back.py PAGE PATCH x0,y0,x1,y1 OUT.png    (box in 2560-wide picture pixels)"""
import sys,cv2,numpy as np
from PIL import Image
b=[int(v) for v in sys.argv[3].split(',')]; W,H=2560,1440
B=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((W,H),Image.LANCZOS),float); s=(slice(b[1],b[3]),slice(b[0],b[2])); h,w=b[3]-b[1],b[2]-b[0]
N=np.asarray(Image.open(sys.argv[2]).convert('RGB').resize((w,h),Image.LANCZOS),float); O=B[s]; F=36
Y,X=np.mgrid[0:h,0:w]; d=np.full((h,w),1e9)
for v,q in ((X,b[0]>0),(w-1-X,b[2]<W),(Y,b[1]>0),(h-1-Y,b[3]<H)):   # no fade where the box touches the picture border
    if q: d=np.minimum(d,v)
ring=(d<F*1.5); off=np.median((O-N)[ring],0); print('colour shift',off.round(1),'edge difference after it',np.abs(O-N-off)[ring].mean().round(1))
a=np.clip(d/F,0,1); a=(a*a*(3-2*a))[...,None]; B[s]=O*(1-a)+(N+off)*a
Image.fromarray(np.clip(B,0,255).round().astype('uint8')).save(sys.argv[4])
