"""Cuts the hair, tiara and bracer references of the heroine from the design sheets. Run in image/."""
import json,numpy as np,cv2
from PIL import Image,ImageDraw
R='costumes/heroine/ref/'; hd=Image.open('dataset/cloth/女侠头部.jpg').convert('RGB'); br=Image.open('dataset/cloth/女侠手环.jpg').convert('RGB'); print(hd.size,br.size)
def cut(i,b,polys=()):
    k=i.width/2560; c=i.crop(tuple(int(v*k) for v in b)); d=ImageDraw.Draw(c)
    for q in polys: d.polygon([((x-b[0])*k,(y-b[1])*k) for x,y in q],fill='white')
    return c
def nobody(i,hair):
    a=np.asarray(i).astype(int); mx,mn=a.max(2),a.min(2); g=((mx-mn)<30)&(mx>(105 if hair else 120))
    n,l,st,_=cv2.connectedComponentsWithStats(g.astype(np.uint8)); big=np.isin(l,[k for k in range(1,n) if st[k][4]>g.size*.004]); m=cv2.GaussianBlur(big.astype(np.uint8)*255,(0,0),1.5)[...,None]/255
    return Image.fromarray((a*(1-m)+255*m).astype(np.uint8))
def black(i):
    a=np.asarray(i).astype(float); y=a@[.299,.587,.114]; hue=cv2.cvtColor(np.asarray(i),cv2.COLOR_RGB2HSV); gold=((hue[...,1]>110)&(hue[...,2]>90)).astype(np.float32); gold=cv2.GaussianBlur(cv2.dilate(gold,np.ones((9,9))),(0,0),3)[...,None]
    dark=np.stack([y*.86,y*.87,y*.92],2); dark=np.where(y[...,None]>200,a,dark); return Image.fromarray((a*gold+dark*(1-gold)).clip(0,255).astype(np.uint8))
out={'hair_front':black(nobody(cut(hd,(130,245,850,1010)),True)),'hair_side':black(nobody(cut(hd,(960,245,1670,1300)),True)),'hair_back':black(nobody(cut(hd,(1735,245,2440,1310)),True)),
'tiara_front':nobody(cut(hd,(358,384,640,546)),False),'tiara_side':nobody(cut(hd,(992,390,1200,550)),False),
'bracer_front':cut(br,(382,366,698,990),[[(430,366),(650,366),(650,402),(590,388),(541,375),(490,386),(430,402)]]),
'bracer_side':cut(br,(1160,358,1462,990),[[(1228,358),(1462,358),(1462,484),(1452,492),(1340,425),(1243,380),(1222,366)]]),
'bracer_back':cut(br,(1872,405,2178,972),[[(1908,405),(2138,405),(2140,462),(2095,480),(2020,487),(1950,482),(1908,468)]])}
for n,i in out.items(): i.save(R+n+'.png')
