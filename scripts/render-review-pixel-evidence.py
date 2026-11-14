"""Raw screenshot differences are diagnostic evidence, never an acceptance score."""
from PIL import Image, ImageChops, ImageEnhance, ImageDraw
from pathlib import Path
import json,sys
out=Path(sys.argv[1]);data=json.loads((out/'comparison.json').read_text());evidence=out/'evidence';evidence.mkdir(exist_ok=True);result={}
for p in data['pairs']:
 key=f"{p['state']}-{p['device']}";a=Image.open(out/p['approved']).convert('RGB');b=Image.open(out/p['actual']).convert('RGB');assert a.size==b.size
 diff=ImageChops.difference(a,b);r,g,blue=diff.split();strength=ImageChops.lighter(ImageChops.lighter(r,g),blue);mask=strength.point(lambda n:255 if n>24 else 0);hist=mask.histogram();ratio=hist[255]/(a.width*a.height)
 heat=Image.blend(Image.new('RGB',a.size,'#f4f4ef'),a,.16);heat.paste(Image.new('RGB',a.size,'#ca354c'),mask=mask);heatfile=f'evidence/{key}-pixel-diff.png';heat.save(out/heatfile)
 crops={}
 for side,img in [('approved',a),('actual',b)]:
  snap=p['snapshots'][side];comp=next((c for c in snap['components'] if c['id']==p['focus'] and c.get('present')),None);fallback=False
  if not comp:
   fallback=True
   opposite=p['snapshots']['approved' if side=='actual' else 'actual']
   peer=next((c for c in opposite['components'] if c['id']==p['focus'] and c.get('present')),None)
   if peer and p['focus'] in ('offline','dialog'):
    comp={'name':'另一侧目标的同坐标区域（非对应元素）','geometry':peer['geometry']}
   elif p['focus']!='ended':
    comp=next((c for c in snap['components'] if c['id']=='content' and c.get('present')),None)
  bounds=comp['geometry']['clipped'] if comp else {'x':0,'y':0,'width':img.width,'height':img.height}
  if bounds['width']<4 or bounds['height']<4:bounds={'x':0,'y':0,'width':img.width,'height':img.height};fallback=True
  box=(max(0,int(bounds['x'])-12),max(0,int(bounds['y'])-12),min(img.width,int(bounds['x']+bounds['width'])+12),min(img.height,int(bounds['y']+bounds['height'])+12))
  cropped=img.crop(box);draw=ImageDraw.Draw(cropped);draw.rectangle((max(0,int(bounds['x'])-box[0]),max(0,int(bounds['y'])-box[1]),min(cropped.width-1,int(bounds['x']+bounds['width'])-box[0]),min(cropped.height-1,int(bounds['y']+bounds['height'])-box[1])),outline='#d34837',width=2)
  f=f'evidence/{key}-{side}-focus.png';cropped.save(out/f);crops[side]={'path':f,'fallback':fallback,'component':comp['name'] if comp else '全视口','box':box}
 result[f"{p['state']}:{p['device']}"]={'changedPixelRatio':ratio,'threshold':24,'heatmap':heatfile,'crops':crops}
(out/'pixel-evidence.json').write_text(json.dumps(result,ensure_ascii=False))
print(f'Generated {len(result)} difference maps and {len(result)*2} focus screenshots.')
