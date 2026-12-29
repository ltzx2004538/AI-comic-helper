"""Blend the game face back into a redraw, relit to the new light. Features come from the draft, light and colour from the redraw.
usage: face_back.py DRAFT REDRAW FACE_MASK OUT [amount=0.85]"""
import sys; sys.path[:0]=[str(__import__('pathlib').Path(__file__).resolve().parent),str(__import__('pathlib').Path(__file__).resolve().parents[1])]
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
from deripple import fblur
def main(d,r,m,o,amt=0.85):
    if Path(o).exists(): raise SystemExit(o+' exists')
    D,G=(Image.open(p).convert('RGB') for p in (d,r)); M=Image.open(m).convert('L').point(lambda v:255 if v>127 else 0)
    x0,y0,x1,y1=M.getbbox(); p=60; b=(x0-p,y0-p,x1+p,y1+p)
    a,g=(np.asarray(i.crop(b),float)/255 for i in (D,G)); k=np.asarray(M.crop(b),float)/255
    # best small shift of the draft face onto the redraw (edges only)
    e=lambda z:(lambda y:y-fblur(y,6))(z.mean(2)); ea,eg=e(a),e(g); best=max(((np.roll(ea,(dy,dx),(0,1))*eg*k).sum(),dy,dx) for dy in range(-16,17,2) for dx in range(-16,17,2)); _,dy,dx=best
    a=np.roll(a,(dy,dx),(0,1)); k=np.roll(k,(dy,dx),(0,1)); R=22
    w=fblur(k,R)+1e-3; la=np.stack([fblur(a[...,c]*k,R)/w for c in range(3)],2); lg=np.stack([fblur(g[...,c]*k,R)/w for c in range(3)],2)
    new=np.clip(a*np.clip(lg/(la+.02),.3,3),0,1)
    s=np.asarray(Image.fromarray((k*255).astype('uint8')).filter(ImageFilter.MinFilter(25)).filter(ImageFilter.GaussianBlur(10)),float)[...,None]/255*amt
    G.paste(Image.fromarray(((g*(1-s)+new*s)*255).round().astype('uint8')),b[:2]); G.save(o); print('shift',dy,dx,o)
if __name__=='__main__': main(*sys.argv[1:5],*(map(float,sys.argv[5:6])))
