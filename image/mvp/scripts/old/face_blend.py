"""Light AI pass on the face only, at high resolution: hides seams and adds real skin, features stay.
usage: face_blend.py IMAGE OUT cx cy size [skip=6] [steps=8]"""
import sys, io, json, time, uuid
import numpy as np
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from full import graph, upload, call
T=('Photo retouch of the same close-up. Keep the exact face: identical features, eye color, gaze, expression, teeth, lips, eyebrows, makeup and face shape. '
'Fresh natural skin with fine pores and one even warm skin tone, soft natural light, seamless transition from jaw to neck and hair. Keep the faint natural smile folds, shallow and soft with warm gradual shading, as on a woman in her twenties.')
def run(src,out,cx,cy,size,skip=6,steps=8,seed=3):
    if Path(out).exists(): raise SystemExit(f'{out} exists')
    im=Image.open(src).convert('RGB'); r=int(size/2); b=(max(cx-r,0),max(cy-r,0)); b=(*b,min(b[0]+2*r,im.width),min(b[1]+2*r,im.height)); c=im.crop(b); W,H=(round(v*1152/max(c.size)/16)*16 for v in c.size)
    n=upload(c.resize((W,H),Image.LANCZOS),uuid.uuid4().hex[:8]+'_f.png')
    pid=json.loads(call('/prompt',json.dumps({'prompt':graph([n],W,H,T,seed,steps,'none',1,skip)}).encode(),{'Content-Type':'application/json'}))['prompt_id']; t=time.time()
    while True:
        x=json.loads(call('/history/'+pid)).get(pid)
        if x and x['status'].get('completed'): break
        if x and x['status'].get('status_str')=='error' or time.time()-t>200: raise SystemExit('failed '+str(x)[-800:])
        time.sleep(.5)
    i=x['outputs']['22']['images'][0]; g=Image.open(io.BytesIO(call(f"/view?filename={i['filename']}&subfolder={i['subfolder']}&type={i['type']}"))).convert('RGB').resize(c.size,Image.LANCZOS)
    m=Image.new('L',c.size); ImageDraw.Draw(m).ellipse([v*f for v,f in zip((*c.size,*c.size),(.12,.08,.88,.92))],fill=255); im.paste(g,b[:2],m.filter(ImageFilter.GaussianBlur(size*.04))); im.save(out); print(Path(out).name,f'{time.time()-t:.0f}s')
if __name__=='__main__': a=sys.argv; run(a[1],a[2],*map(int,a[3:]))
