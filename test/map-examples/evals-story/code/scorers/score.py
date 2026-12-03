def score_item(item, metrics):
    return {m: METRICS[m](item) for m in metrics if m in METRICS}
