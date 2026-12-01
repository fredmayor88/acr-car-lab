"""extract.py OUTDIR REGEX... : pull every matching asset out of the game paks."""
import sys, os, re, json, subprocess, tempfile
sys.path.insert(0, 'C:/Users/fred/w/acr-setup-engineer/tools/torque-curves')
from iostore import Toc
PAKS = "C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks"
HERE = os.path.dirname(os.path.abspath(__file__))
ix = json.load(open(os.path.join(HERE, 'index.json')))
out, pats = sys.argv[1], sys.argv[2:]
os.makedirs(out, exist_ok=True)
tocs, jobs = {}, []
for p, (utoc, i) in ix.items():
    if any(re.search(x, p, re.I) for x in pats):
        t = tocs.get(utoc) or tocs.setdefault(utoc, Toc(os.path.join(PAKS, utoc)))
        job = t.plan(i, os.path.join(PAKS, utoc[:-5] + '.ucas'))
        job['out'] = os.path.join(out, os.path.basename(p))
        jobs.append(job)
jf = os.path.join(out, '_jobs.json'); json.dump(jobs, open(jf, 'w'))
subprocess.run(['node', 'C:/Users/fred/w/acr-setup-engineer/tools/torque-curves/ooz_unpack.mjs', jf], check=True)
for j in jobs: print(os.path.getsize(j['out']), os.path.basename(j['out']))
