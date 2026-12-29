"""Remove low-contrast ripple ("dirty texture") from skin/clothes; strong edges, hair and seams are kept.
usage: deripple.py IN OUT [keep=0.3]"""
import sys
from PIL import Image
import numpy as np
def ss(x,a,b): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def fblur(a,r):
    n=3*r; k=np.exp(-np.arange(-n,n+1)**2/(2*r*r)); k/=k.sum()
    p=np.pad(a,n,mode='reflect')
    p=sum(k[i]*p[i:i+a.shape[0]] for i in range(2*n+1)); return sum(k[i]*p[:,i:i+a.shape[1]] for i in range(2*n+1))
def clean(im,keep=0.3,lo=5,hi=11):
    y,cb,cr=im.convert('YCbCr').split(); a=np.asarray(y,float); low=fblur(a,3); r=a-low
    g=keep+(1-keep)*ss(np.sqrt(fblur(r*r,4)),lo,hi)
    return Image.merge('YCbCr',(Image.fromarray(np.clip(low+r*g,0,255).round().astype('uint8')),cb,cr)).convert('RGB')
if __name__=='__main__': clean(Image.open(sys.argv[1]).convert('RGB'),float(sys.argv[3]) if len(sys.argv)>3 else 0.3).save(sys.argv[2])
