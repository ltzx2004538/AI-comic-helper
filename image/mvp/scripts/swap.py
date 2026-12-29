"""Masked, reference-guided swap through local ComfyUI (FLUX.2 klein 4B).
Everything outside the mask is copied from the source; the run fails if any such pixel differs.
usage: swap.py --src A.png --ref B.jpg --mask M.png --out OUT.png --prompt "..." [--ref-box x0,y0,x1,y1] [--protect F.png] [--seed N]
Mask: white = may change. All images stay on this computer."""
import argparse, io, json, time, uuid, urllib.request
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
API='http://127.0.0.1:8188'
def call(path,data=None,headers={}):
    with urllib.request.urlopen(urllib.request.Request(API+path,data,headers)) as r: return r.read()
def upload(im,name):
    b=io.BytesIO(); im.save(b,'PNG'); bd=uuid.uuid4().hex
    body=(f'--{bd}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--{bd}\r\nContent-Disposition: form-data; name="image"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n').encode()+b.getvalue()+f'\r\n--{bd}--\r\n'.encode()
    return json.loads(call('/upload/image',body,{'Content-Type':f'multipart/form-data; boundary={bd}'}))['name']
def fit(w,h,px):
    s=(px/(w*h))**.5; return max(16,round(w*s/16)*16),max(16,round(h*s/16)*16)
def crop_box(m,W,H,pad):
    x0,y0,x1,y1=m.getbbox(); return max(0,x0-pad),max(0,y0-pad),min(W,x1+pad),min(H,y1+pad)
def graph(src,ref,mask,w,h,prompt,seed,steps):
    n=lambda t,**i:{'class_type':t,'inputs':i}
    return {'1':n('UNETLoader',unet_name='flux-2-klein-4b.safetensors',weight_dtype='default'),
    '2':n('CLIPLoader',clip_name='qwen_3_4b_fp4_flux2.safetensors',type='flux2',device='default'),
    '3':n('VAELoader',vae_name='flux2-vae.safetensors'),
    '4':n('LoadImage',image=src),'5':n('LoadImage',image=ref),'6':n('LoadImageMask',image=mask,channel='red'),
    '7':n('VAEEncode',pixels=['4',0],vae=['3',0]),'8':n('VAEEncode',pixels=['5',0],vae=['3',0]),
    '9':n('CLIPTextEncode',clip=['2',0],text=prompt),'10':n('ConditioningZeroOut',conditioning=['9',0]),
    '11':n('ReferenceLatent',conditioning=['9',0],latent=['7',0]),'12':n('ReferenceLatent',conditioning=['11',0],latent=['8',0]),
    '13':n('ReferenceLatent',conditioning=['10',0],latent=['7',0]),'14':n('ReferenceLatent',conditioning=['13',0],latent=['8',0]),
    '15':n('SetLatentNoiseMask',samples=['7',0],mask=['6',0]),
    '16':n('CFGGuider',model=['1',0],positive=['12',0],negative=['14',0],cfg=1.0),
    '17':n('RandomNoise',noise_seed=seed),'18':n('KSamplerSelect',sampler_name='euler'),
    '19':n('Flux2Scheduler',steps=steps,width=w,height=h),
    '20':n('SamplerCustomAdvanced',noise=['17',0],guider=['16',0],sampler=['18',0],sigmas=['19',0],latent_image=['15',0]),
    '21':n('VAEDecode',samples=['20',0],vae=['3',0]),'22':n('PreviewImage',images=['21',0])}
def tint(im,spec):
    # multiply by scene light colour, e.g. 0.6,0.6,1.0 = cool night light
    g=np.array([float(v) for v in spec.split(',')]); return Image.fromarray(np.clip(np.array(im)*g,0,255).round().astype('uint8'))
def main():
    p=argparse.ArgumentParser()
    for a in('src','ref','mask','out','prompt'): p.add_argument('--'+a,required=True)
    p.add_argument('--ref-box'); p.add_argument('--ref-tint'); p.add_argument('--grade'); p.add_argument('--protect'); p.add_argument('--seed',type=int,default=1); p.add_argument('--steps',type=int,default=4)
    p.add_argument('--pad',type=int,default=160); p.add_argument('--feather',type=int,default=10); a=p.parse_args()
    out=Path(a.out)
    if out.exists(): raise SystemExit(f'{out} exists; choose another name')
    src=Image.open(a.src); alpha=src.getchannel('A') if src.mode=='RGBA' else None; src=src.convert('RGB'); W,H=src.size
    m=Image.open(a.mask).convert('L').point(lambda v:255 if v>127 else 0)
    if m.size!=src.size: raise SystemExit('mask size differs from source')
    ma=np.array(m)>0
    if a.protect: ma&=~(np.array(Image.open(a.protect).convert('L'))>0); m=Image.fromarray((ma*255).astype('uint8'))
    if not ma.any(): raise SystemExit('mask is empty')
    ref=Image.open(a.ref).convert('RGB')
    if a.ref_box: ref=ref.crop(tuple(map(int,a.ref_box.split(','))))
    if a.ref_tint: ref=tint(ref,a.ref_tint)
    box=crop_box(m,W,H,a.pad); cw,ch=box[2]-box[0],box[3]-box[1]; w,h=fit(cw,ch,1.5e6); tag=uuid.uuid4().hex[:8]
    names=[upload(src.crop(box).resize((w,h),Image.LANCZOS),f'{tag}_src.png'),upload(ref.resize(fit(*ref.size,1e6),Image.LANCZOS),f'{tag}_ref.png'),
           upload(m.crop(box).filter(ImageFilter.MaxFilter(9)).resize((w,h)).convert('RGB'),f'{tag}_mask.png')]
    t=time.time(); pid=json.loads(call('/prompt',json.dumps({'prompt':graph(*names,w,h,a.prompt,a.seed,a.steps)}).encode(),{'Content-Type':'application/json'}))['prompt_id']
    while True:
        hist=json.loads(call('/history/'+pid)).get(pid)
        if hist and hist['status'].get('completed'): break
        if hist and hist['status'].get('status_str')=='error': raise SystemExit(json.dumps(hist['status'],ensure_ascii=False)[:3000])
        if time.time()-t>900: raise SystemExit('timed out')
        time.sleep(1)
    i=hist['outputs']['22']['images'][0]
    gen=Image.open(io.BytesIO(call(f"/view?filename={i['filename']}&subfolder={i['subfolder']}&type={i['type']}"))).convert('RGB').resize((cw,ch),Image.LANCZOS)
    if a.grade: gen=tint(gen,a.grade)
    # feather inward only, so the blend never leaves the mask
    k=a.feather; soft=m.filter(ImageFilter.MinFilter(2*k+1)).filter(ImageFilter.GaussianBlur(k/2)) if k else m
    al=(np.array(soft).astype(float)/255*ma)[...,None]
    s=np.array(src); layer=s.copy(); layer[box[1]:box[3],box[0]:box[2]]=np.array(gen)
    r=np.rint(s*(1-al)+layer*al).astype('uint8'); res=Image.fromarray(r)
    if alpha: res.putalpha(alpha)
    out.parent.mkdir(parents=True,exist_ok=True); res.save(out)
    chk=np.array(Image.open(out).convert('RGB')); d=(chk!=s).any(2)
    rep={'out':str(out),'size':res.size,'seconds':round(time.time()-t,1),'gen_size':[w,h],'seed':a.seed,'changed_px':int(d.sum()),'changed_outside_mask':int((d&~ma).sum())}
    if a.protect: rep['changed_in_protected']=int((d&(np.array(Image.open(a.protect).convert('L'))>0)).sum())
    print(json.dumps(rep,ensure_ascii=False))
    if rep['changed_outside_mask'] or rep.get('changed_in_protected'): raise SystemExit('FAILED: protected pixels changed')
if __name__=='__main__': main()
