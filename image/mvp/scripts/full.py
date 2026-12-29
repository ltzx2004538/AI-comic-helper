"""Whole-image realistic redraw of a game render through local ComfyUI, with the heroine LoRA.
usage: full.py --src A.png --out OUT.png --prompt-extra "scene text" [--lora NAME|none] [--strength 1] [--ref R.png] [--seed 1] [--mp 2.3] [--steps 4]"""
import argparse, io, json, time, uuid
from pathlib import Path
from PIL import Image
from swap import call, upload, fit
BASE=('Convert this game render of the w0nderh woman into the realistic costume version: same pose, camera, framing and background brightness. Her face is unchanged: identical facial features, slim face shape, cheekbones, nose, eye color, eye direction, eyebrows, lipstick and makeup, even skin tone without blush. '
'Realistic smooth skin, voluminous fine loose hair strands, gold tiara with a red star, polished metal, one consistent light. Replace the bodice with the one in the second image: red leather with the gold breastplate, fitted to her pose. ')
TIGHTS=' Her legs are fully covered by sheer brown-black tights from the briefs down to the boots, exactly as in the first image, in one continuous even color and sheerness along the whole leg. '
KEEP='Keep the waist, hips, belt, lasso and both bracers exactly as in the first image. '
# text per view; half = waist up, nothing below the belt is mentioned because unseen things get drawn in
VIEWS={'half':'',
'front':TIGHTS+KEEP+'The bracers have red stars. The dark blue briefs keep the same high-cut shape and exactly six white stars in the same places: five stars in a V-shaped row under the belt and one star below in the center. ',
'side':TIGHTS+KEEP+'Side view. ',
'back':'Convert this game render into the realistic costume version: same pose, camera, framing and background brightness. The woman is seen from behind, facing away from the camera; only the back of her head with long loose black hair is visible. Realistic smooth natural skin with an even neutral tone and the same back muscles, voluminous fine wavy hair strands, polished metal, one consistent light. The low back of the costume is red leather with a curved edge rising at both sides of the waist, above a gold belt. Everything else stays exactly as in the image. The dark blue briefs keep exactly seven white stars in the same places as in the image. '+TIGHTS}
def graph(imgs,w,h,prompt,seed,steps,lora,strength,skip=0):
    n=lambda t,**i:{'class_type':t,'inputs':i}
    g={'1':n('UNETLoader',unet_name='flux-2-klein-4b.safetensors',weight_dtype='default'),'2':n('CLIPLoader',clip_name='qwen_3_4b_fp4_flux2.safetensors',type='flux2',device='default'),
    '3':n('VAELoader',vae_name='flux2-vae.safetensors'),'9':n('CLIPTextEncode',clip=['2',0],text=prompt),'10':n('ConditioningZeroOut',conditioning=['9',0]),
    '15':n('EmptyFlux2LatentImage',width=w,height=h,batch_size=1),'17':n('RandomNoise',noise_seed=seed),'18':n('KSamplerSelect',sampler_name='euler'),'19':n('Flux2Scheduler',steps=steps,width=w,height=h)}
    pos,neg,model=['9',0],['10',0],['1',0]
    for k,i in enumerate(imgs):
        g[f'l{k}']=n('LoadImage',image=i); g[f'e{k}']=n('VAEEncode',pixels=[f'l{k}',0],vae=['3',0])
        g[f'p{k}']=n('ReferenceLatent',conditioning=pos,latent=[f'e{k}',0]); g[f'n{k}']=n('ReferenceLatent',conditioning=neg,latent=[f'e{k}',0]); pos,neg=[f'p{k}',0],[f'n{k}',0]
    # lora may be 'none', 'name' or 'name:0.6+name2:0.8'
    for k,x in enumerate(lora.split('+') if lora!='none' else []):
        nm,_,st=x.partition(':'); g[f'L{k}']=n('LoraLoaderModelOnly',model=model,lora_name=nm,strength_model=float(st or strength)); model=[f'L{k}',0]
    g['16']=n('CFGGuider',model=model,positive=pos,negative=neg,cfg=1.0)
    g['20']=n('SamplerCustomAdvanced',noise=['17',0],guider=['16',0],sampler=['18',0],sigmas=['19',0],latent_image=['15',0])
    if skip: # start from the draft itself, partly noised, so pose/framing/face stay put
        g['S']=n('SplitSigmas',sigmas=['19',0],step=skip); g['20']['inputs'].update(sigmas=['S',1],latent_image=['e0',0])
    g['21']=n('VAEDecode',samples=['20',0],vae=['3',0]); g['22']=n('PreviewImage',images=['21',0]); return g
def run(src,out,extra='',lora='none',strength=1.0,ref=None,seed=1,mp=2.3,steps=4,base=BASE,skip=0):
    out=Path(out)
    if out.exists(): raise SystemExit(f'{out} exists; choose another name')
    s=Image.open(src).convert('RGB'); w,h=fit(*s.size,mp*1e6); tag=uuid.uuid4().hex[:8]
    ims=[upload(s.resize((w,h),Image.LANCZOS),tag+'_s.png')]
    if ref: r=Image.open(ref).convert('RGB'); ims.append(upload(r.resize(fit(*r.size,1e6),Image.LANCZOS),tag+'_r.png'))
    t=time.time(); pid=json.loads(call('/prompt',json.dumps({'prompt':graph(ims,w,h,base+extra,seed,steps,lora,strength,skip)}).encode(),{'Content-Type':'application/json'}))['prompt_id']
    while True:
        x=json.loads(call('/history/'+pid)).get(pid)
        if x and x['status'].get('completed'): break
        if x and x['status'].get('status_str')=='error': raise SystemExit(json.dumps(x['status'],ensure_ascii=False)[-2500:])
        if time.time()-t>600: raise SystemExit('timed out')
        time.sleep(1)
    i=x['outputs']['22']['images'][0]
    im=Image.open(io.BytesIO(call(f"/view?filename={i['filename']}&subfolder={i['subfolder']}&type={i['type']}"))).convert('RGB').resize(s.size,Image.LANCZOS)
    out.parent.mkdir(parents=True,exist_ok=True); im.save(out); print(out.name,(w,h),f'{time.time()-t:.0f}s',flush=True); return im
if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('--src',required=True); p.add_argument('--out',required=True); p.add_argument('--prompt-extra',default=''); p.add_argument('--view',choices=list(VIEWS),default='half',help='half=waist up, front/side/back=hips or legs visible'); p.add_argument('--lora',default=None); p.add_argument('--strength',type=float,default=1.0)
    p.add_argument('--ref',default=str(Path(__file__).resolve().parents[1]/'assets/refs/bodice_front.png')); p.add_argument('--seed',type=int,default=3); p.add_argument('--mp',type=float,default=2.0); p.add_argument('--steps',type=int,default=4); p.add_argument('--skip',type=int,default=0,help='steps skipped from the start; higher = closer to the draft'); a=p.parse_args()
    w=(.7,.5) if a.view=='half' else (1,.2)
    a.lora=a.lora or 'heroine_pair_800_steps_00001_.safetensors:%s+heroine_v1c_1000_steps_00001_.safetensors:%s'%w
    back=a.view=='back'
    run(a.src,a.out,(VIEWS[a.view] if not back else '')+a.prompt_extra,a.lora,a.strength,None if back else a.ref,a.seed,a.mp,a.steps,base=VIEWS['back'] if back else BASE,skip=a.skip)
