"""Segmented LoRA training through ComfyUI's built-in nodes. Keeps Windows awake only while running.
usage: train.py --folder train_heroine --name heroine_v1 --total 1500 --segment 250 [--lr 1e-4] [--rank 16]"""
import argparse, ctypes, json, re, time, urllib.request, urllib.error
from pathlib import Path
API='http://127.0.0.1:8188'; L=Path(__file__).resolve().parents[2]/'output/loras'
def call(p,d=None):
    try: return json.load(urllib.request.urlopen(urllib.request.Request(API+p,json.dumps(d).encode() if d else None,{'Content-Type':'application/json'})))
    except urllib.error.HTTPError as e: raise SystemExit(e.read().decode()[:3000])
def latest(name):
    c=[(int(m[1]),f) for f in L.glob(name+'_*_steps_*.safetensors') if (m:=re.match(re.escape(name)+r'_(\d+)_steps_',f.name))]
    return max(c,default=(0,None),key=lambda t:t[0])
p=argparse.ArgumentParser(); p.add_argument('--folder',required=True); p.add_argument('--name',required=True)
p.add_argument('--total',type=int,required=True); p.add_argument('--segment',type=int,default=250); p.add_argument('--lr',type=float,default=1e-4); p.add_argument('--rank',type=int,default=16)
p.add_argument('--ref-folder',help='paired source images, same filenames'); a=p.parse_args(); ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
n=lambda t,**i:{'class_type':t,'inputs':i}
while True:
    done,f=latest(a.name)
    if done>=a.total: print('DONE',done,flush=True); break
    k=min(a.segment,a.total-done)
    g={'1':n('UNETLoader',unet_name='flux-2-klein-base-4b.safetensors',weight_dtype='default'),'2':n('CLIPLoader',clip_name='qwen_3_4b_fp4_flux2.safetensors',type='flux2',device='default'),
    '3':n('VAELoader',vae_name='flux2-vae.safetensors'),'4':n('LoadImageTextDataSetFromFolder',folder=a.folder),
    '5':n('MakeTrainingDataset',images=['4',0],vae=['3',0],clip=['2',0],texts=['4',1]),
    '6':n('TrainLoraNode',model=['1',0],latents=['5',0],positive=['5',1],batch_size=1,grad_accumulation_steps=1,steps=k,learning_rate=a.lr,rank=a.rank,optimizer='AdamW',loss_function='MSE',seed=1000+done,training_dtype='bf16',lora_dtype='bf16',quantized_backward=False,algorithm='LoRA',gradient_checkpointing=True,checkpoint_depth=2,offloading=False,existing_lora=f.name if f else '[None]',bucket_mode=False,bypass_mode=False),
    '7':n('SaveLoRA',lora=['6',0],prefix='loras/'+a.name,steps=['6',2])}
    if a.ref_folder:
        g['8']=n('LoadImageDataSetFromFolder',folder=a.ref_folder); g['9']=n('VAEEncode',pixels=['8',0],vae=['3',0]); g['10']=n('ReferenceLatent',conditioning=['5',1],latent=['9',0]); g['6']['inputs']['positive']=['10',0]
    t=time.time(); pid=call('/prompt',{'prompt':g})['prompt_id']
    while True:
        h=call('/history/'+pid).get(pid)
        if h: break
        time.sleep(2)
    if h['status']['status_str']!='success': raise SystemExit('\n'.join(str(m[1].get('exception_type'))+': '+str(m[1].get('exception_message'))[:800]+'\n'+''.join(m[1].get('traceback',[]))[-1800:] for m in h['status']['messages'] if m[0]=='execution_error'))
    new,_=latest(a.name); print(f'{done}->{new} steps, {time.time()-t:.0f}s',flush=True)
    if new<=done: raise SystemExit('checkpoint did not advance')
