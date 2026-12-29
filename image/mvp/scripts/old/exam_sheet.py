"""Continuity sheet: one column per question, rows = draft / Banana / new AI, at normal viewing size.
usage: exam_sheet.py questions_DIR OUT.png q7_106=NEW_PICTURE [q8_107=NEW_PICTURE ...]   (leave NEW_PICTURE empty when there is none yet)"""
import sys
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
d=Path(sys.argv[1]); cols=[a.split('=',1) for a in sys.argv[3:]]; W,H,B=1280,720,50; F=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',30)
o=Image.new('RGB',(W*len(cols)+10*(len(cols)-1),(H+B)*3),(25,25,25)); t=ImageDraw.Draw(o)
for c,(page,new) in enumerate(cols):
    for r,(name,p) in enumerate((('底稿',d/'drafts'/f'{page}.png'),('Banana',d/'solutions'/f'{page}.png'),('新 AI',Path(new) if new else None))):
        x,y=c*(W+10),r*(H+B); t.text((x+10,y+4),f'{page}  {name}'+('' if p else '（还没出图）'),font=F,fill='white')
        if p: o.paste(Image.open(p).convert('RGB').resize((W,H),Image.LANCZOS),(x,y+B))
o.save(sys.argv[2]); print(o.size,sys.argv[2])
