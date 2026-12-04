"""Batch serving. Never in the request path.

The web app reads `ai_prediction_runs` / `ai_predictions` / `ai_insight_cache`
and knows nothing about Python. This package writes those rows on a schedule and
gets out of the way, so a slow or broken model can never stall an officer's
page load.
"""
