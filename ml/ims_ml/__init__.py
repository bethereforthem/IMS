"""Shared core for the IMS ML pipeline.

Everything under ml/ (data, features, models, training, evaluation, serving,
tests) imports from here. The rule this package exists to enforce: the only
path from the database into ml/data goes through `deident.py`, so there is a
single place to audit what is allowed to leave.
"""

__all__ = ["config", "db", "deident", "paths"]
