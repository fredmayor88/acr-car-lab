import sys, glob, os, re, json
sys.path.insert(0, 'C:/Users/fred/w/acr-setup-engineer/tools/torque-curves')
from iostore import Toc
PAKS = "C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks"
index = {}
for utoc in sorted(glob.glob(PAKS + "/*.utoc")):
    try:
        t = Toc(utoc)
        for p, i in t.files().items():
            index[p] = (os.path.basename(utoc), i)
    except Exception as e:
        print("skip", utoc, e, file=sys.stderr)
json.dump(index, open(sys.argv[1], 'w'))
print(len(index), "assets")
