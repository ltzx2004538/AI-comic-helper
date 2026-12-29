"""Face landmarks on the CPU. usage: python_embeded/python.exe -s landmarks.py OUT.json IMAGE...   (list of candidate faces per image, 478 points each)"""
import sys, json
from pathlib import Path
H=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(H/'ComfyUI_windows_portable/ComfyUI'))
from comfy.cli_args import args; args.cpu=True
import numpy as np, torch, comfy.utils
torch.set_grad_enabled(False)
from PIL import Image
from comfy_extras.nodes_mediapipe import FaceLandmarkerModel, _ordered_rings
def main(out,files):
    m=FaceLandmarkerModel(comfy.utils.load_torch_file(str(H/'models/detection/mediapipe_face_fp32.safetensors'),safe_load=True))
    res={'rings':{k:[[int(v) for v in r] for r in _ordered_rings(m.connection_sets[k])] for k in ('face_oval','left_eye','right_eye','lips','irises')},'faces':{}}
    for f in files:
        im=Image.open(f).convert('RGB'); W,Hh=im.size; c=[]
        # whole image, then its upper part, because small or dark faces get missed and armour can look like a face
        for box in ((0,0,W,Hh),(W//5,0,W*4//5,Hh*2//3)):
            a=np.asarray(im.crop(box))
            for v in ('short','full'):
                for r in m.detect_batch([a],num_faces=4,score_thresh=.25,variant=v)[0]:
                    p=np.asarray(r['landmarks_xy'])+box[:2]; c.append({'pts':p.round(2).tolist(),'score':float(r['score']),'presence':float(r['presence'])})
        res['faces'][f]=c
        print(Path(f).name,[(round(x['score'],2),round(x['presence'],2),np.array(x['pts']).min(0).astype(int).tolist(),np.array(x['pts']).max(0).astype(int).tolist()) for x in c])
    Path(out).write_text(json.dumps(res))
if __name__=='__main__': main(sys.argv[1],sys.argv[2:])
