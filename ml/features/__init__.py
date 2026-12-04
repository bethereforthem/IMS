"""Feature construction. One module per task, plus shared snapshot loading.

The invariant every module here maintains: a feature for bucket *t* may only be
computed from data observable at *t*. Every rolling/expanding statistic is
shifted, and the shift is asserted by ml/tests/test_no_leakage.py rather than
left to review.
"""
