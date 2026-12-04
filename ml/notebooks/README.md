# notebooks/

Deliberately empty of notebooks.

Every number in `../RESULTS.md` is produced by a script under `../training/`,
seeded and config-driven, and reproducible with one command. Nothing is
computed in a notebook, because a notebook's output depends on the order its
cells happened to be run in — which is exactly the property a ship/no-ship
decision in a national security system must not have.

## What belongs here

Exploratory work whose conclusions are then *moved into a script* before being
cited anywhere. If an analysis in this directory changes a decision, it has
stopped being exploratory and belongs in `../evaluation/`.

## Doing exploration without a notebook

The pipeline is importable, so a REPL gives you the same thing with no hidden
state:

```python
import sys; sys.path.insert(0, "ml")
from ims_ml import config
from features import snapshot, spatiotemporal as st

cfg  = config.load_config()
snap = snapshot.load()                 # newest snapshot
panel, diag = st.build_panel(snap, cfg)

diag["panel"]                          # rows, positives, base rate
diag["window"]                         # which weeks, and the rule that chose them
diag["source_mix_by_month"]            # which sources contributed when
panel.groupby("bucket")["label"].sum() # the July-August reporting gap, plainly
```

If you add a notebook here, add its `.ipynb` to `../.gitignore` unless the
committed output is genuinely the deliverable — a notebook carrying a rendered
table of register-derived figures is a copy of restricted data in git history.
