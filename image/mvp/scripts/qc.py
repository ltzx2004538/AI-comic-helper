"""交图前必跑：python scripts/qc.py 配置.json 输出.png
配置：{"draft":..,"question":..,"answer":..,"parts":{"头环":[x0,y0,x1,y1] 或 "看不到", ...}}（坐标按 2560x1440）
每个部件都必须写坐标或"看不到"，漏一项就报错，不出图。"""
import json,sys
import numpy as np
from PIL import Image,ImageDraw,ImageFont
NEED=['脸和刘海','头环','胸甲','鹰头','后背','腰带','短裤星星','丝袜','左手环','右手环','靴子']
def main(cfg,out):
    c=json.load(open(cfg,encoding='utf-8')); P=c['parts']; miss=[n for n in NEED if n not in P]
    if miss: sys.exit('检查没做完，缺：'+'、'.join(miss))
    for n,b in P.items():
        if b!='看不到' and not(isinstance(b,list) and len(b)==4 and b[0]<b[2] and b[1]<b[3]): sys.exit(f'{n} 的坐标不对')
    I=[Image.open(c[k]).convert('RGB').resize((2560,1440),Image.LANCZOS) for k in ('draft','question','answer')]
    rows=[]
    for n,b in P.items():
        if b=='看不到': continue
        rows.append((n,b,1)); 
        if n=='丝袜': rows.append((n+'（调亮）',b,.5))
    f=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',24); W=620; hs=[min(560,int(W*(b[3]-b[1])/(b[2]-b[0]))) for _,b,_ in rows]; s=Image.new('RGB',(W*3+20,sum(hs)+6*len(hs))); d=ImageDraw.Draw(s); y=0
    for (n,b,g),h in zip(rows,hs):
        for j,(m,t) in enumerate(zip(I,('底稿','题目','答案'))):
            q=m.crop(b); z=min(W/q.width,h/q.height); q=q.resize((max(1,int(q.width*z)),max(1,int(q.height*z))),Image.LANCZOS)
            if g!=1: q=Image.fromarray((255*(np.asarray(q)/255.)**g).astype('uint8'))
            s.paste(q,(j*(W+10),y)); d.text((j*(W+10)+5,y+2),f'{t} {n}',font=f,fill='yellow',stroke_width=3,stroke_fill='black')
        y+=h+6
    s.save(out); print('已检查',len(rows),'项；看不到：',[n for n,b in P.items() if b=='看不到'])
main(*sys.argv[1:3])
