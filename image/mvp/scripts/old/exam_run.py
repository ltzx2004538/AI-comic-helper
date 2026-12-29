"""Try Qwen-Image 2.1 on one draft: draft + front design sheet + finished front picture -> N versions.
usage: exam_run.py DRAFT OUT_DIR [seeds] [prev=PICTURE]   (prev: crop of the armour in this model's own picture of the page before)
  (never touches the web page workflow)"""
import io,json,subprocess,sys,time,urllib.request,uuid
from pathlib import Path
from PIL import Image
ROOT=Path(__file__).resolve().parents[2]; COMFY=ROOT/'ComfyUI_windows_portable'; PROJ=ROOT.parent; URL='http://127.0.0.1:8189'
draft,out,n=sys.argv[1],Path(sys.argv[2]),int(sys.argv[3]) if len(sys.argv)>3 else 4
out.mkdir(parents=True,exist_ok=True)
PREV=next((x[5:] for x in sys.argv if x.startswith('prev=')),None)   # finished previous page, made by this same model
KEEP=("Edit <image1>. The faces are finished: keep both faces exactly as in <image1> - same features, same open mouth and teeth, same bright red lips, same eye colour, same smooth skin and same bright warm skin tone; add no pores, wrinkles or freckles. "
"Keep the camera, composition, poses, the direction every body and chest is turned, hands, bracers with their gold panels and red stars, white shirt, necklace, background, brightness and colours exactly as in <image1>. Only make the hair finer, with natural strands in the same colour. ")
ARMOUR=("Replace only the chest armour of the black-haired woman with the armour of <image2>, seen from the camera angle of <image1>: "
"a polished gold breastplate directly on the skin without any red rim, engraved lines parallel to its upper edge, and bright red leather below. "
"Important shape: at the outer top corner of each side, left and right, the upper edge has one small step-shaped notch, exactly as in <image2>. "
"At the centre of the upper edge stands a small, plain, smooth gold eagle head with a flat top and a short beak pointing towards her right hand, without feathers or an eye. ")
SAME=("<image3> shows this same armour from the shot before: use the same gold, the same red and the same eagle head, turned to the camera angle of <image1>. Do not add any person from <image3>.")
PROMPT=KEEP+ARMOUR+(SAME if PREV else '')
OPT=dict(x.split('=',1) for x in sys.argv[4:] if '=' in x)   # ask=FILE: other prompt; px=N: other picture size in pixels
if 'ask' in OPT: PROMPT=Path(OPT['ask']).read_text(encoding='utf-8')
def call(p,data=None,h={}): return urllib.request.urlopen(urllib.request.Request(URL+p,data=data,headers=h),timeout=60).read()
def up():
    try: call('/system_stats'); return True
    except OSError: return False
def upload(im):
    b=io.BytesIO(); im.save(b,'PNG'); k=uuid.uuid4().hex; name='qwen21_'+k[:10]+'.png'
    body=(f'--{k}\r\nContent-Disposition: form-data; name="image"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n').encode()+b.getvalue()+f'\r\n--{k}--\r\n'.encode()
    r=json.loads(call('/upload/image',body,{'Content-Type':'multipart/form-data; boundary='+k})); return r['name']
def size(im,px):
    z=(px/(im.width*im.height))**.5; return im.convert('RGB').resize((round(im.width*z/32)*32,round(im.height*z/32)*32),Image.LANCZOS)
sheet=Image.open(PROJ/'dataset/cloth/服装三视图.png').crop((325,370,675,650))   # breastplate only, so the notches are large enough to see
PX=int(OPT.get('px',2048*1152))
ims=[size(Image.open(draft),PX),size(sheet,896*704)]+([size(Image.open(PREV),768*576)] if PREV else [])   # prev: a crop of the armour, not the whole page
eng=None; sent=[]
if up(): sys.exit('port 8189 is already used')
log=open(ROOT/'output/comfy_qwen21.log','wb')
eng=subprocess.Popen([str(COMFY/'python_embeded/python.exe'),'-s','ComfyUI/main.py','--windows-standalone-build','--disable-auto-launch','--listen','127.0.0.1','--port','8189','--disable-all-custom-nodes','--disable-api-nodes','--extra-model-paths-config','../models.yaml','--output-directory','../output'],cwd=COMFY,stdin=subprocess.DEVNULL,stdout=log,stderr=log)
try:
    for _ in range(180):
        if up(): break
        if eng.poll() is not None: sys.exit('ComfyUI did not start')
        time.sleep(1)
    sent=[upload(i) for i in ims]
    g={'1':{'class_type':'UNETLoader','inputs':{'unet_name':'qwen_image_2.1_int8_convrot.safetensors','weight_dtype':'default'}},
       '2':{'class_type':'CLIPLoader','inputs':{'clip_name':'qwen3vl_8b_int8_convrot.safetensors','type':'qwen_image','device':'default'}},
       '3':{'class_type':'VAELoader','inputs':{'vae_name':'qwen_image_2.1_vae_bf16.safetensors'}},
       '4':{'class_type':'QwenImage21Cache','inputs':{'model':['1',0],'device':'auto','dtype':'default'}},
       '5':{'class_type':'TextEncodeQwenImage21','inputs':{'clip':['2',0],'vae':['3',0],'prompt':PROMPT,'negative_prompt':'','resolution':0,**{f'images.image_{i+1}':[str(10+i),0] for i in range(len(ims))}}},
       '7':{'class_type':'VAEDecode','inputs':{'samples':['6',0],'vae':['3',0]}},'8':{'class_type':'SaveImage','inputs':{'images':['7',0],'filename_prefix':'qwen21/t'}}}
    for i,s in enumerate(sent): g[str(10+i)]={'class_type':'LoadImage','inputs':{'image':s}}
    for seed in range(1,n+1):
        if (out/f'v{seed}.png').exists(): print('seed',seed,'already done'); continue
        g['6']={'class_type':'KSampler','inputs':{'model':['4',0],'positive':['5',0],'negative':['5',1],'latent_image':['5',2],'seed':seed,'steps':25,'cfg':1.0,'sampler_name':'euler','scheduler':'simple','denoise':1.0}}
        t=time.time()
        try: pid=json.loads(call('/prompt',json.dumps({'prompt':g}).encode(),{'Content-Type':'application/json'}))['prompt_id']
        except urllib.error.HTTPError as e: sys.exit(e.read().decode()[:2000])
        while True:
            q=json.loads(call('/history/'+pid)).get(pid)
            if q and q['status'].get('status_str')=='error': sys.exit(json.dumps(q['status'])[-2000:])
            if q and q['status'].get('completed'): break
            if eng.poll() is not None: sys.exit('ComfyUI stopped')
            if time.time()-t>1500: sys.exit('timeout')
            time.sleep(1)
        i=q['outputs']['8']['images'][0]; f=ROOT/'output'/i['subfolder']/i['filename']; Image.open(f).save(out/f'v{seed}.png'); print('seed',seed,Image.open(f).size,round((d:=time.time()-t)),'s',flush=True)
        with open(out/'记录.jsonl','a',encoding='utf-8') as r: r.write(json.dumps(dict(file=f'v{seed}.png',seed=seed,seconds=round(d),steps=25,cfg=1.0,size=list(ims[0].size),model=g['1']['inputs']['unet_name'],draft=draft,prev=PREV,prompt=PROMPT,time=time.strftime('%Y-%m-%d %H:%M:%S')),ensure_ascii=False)+'\n')
finally:
    eng.terminate(); eng.wait(20)
    for s in sent: (COMFY/'ComfyUI/input'/s).unlink(missing_ok=True)
